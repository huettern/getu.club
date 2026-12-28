import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { withClub } from "../src/db.js";
import { addLogin, appUrl, as, login, setup, keepData } from "./helpers.js";

// Two clubs in one database: A is the seeded club, B is created here. The app runs as getu_app, bound by row-level security.
let s: Awaited<ReturnType<typeof setup>>;
let B: string;
let bea: string;
let bHall: string;
const search = (db: pg.Pool) => (db as any).options.options as string;

beforeAll(async () => {
  s = await setup();
  B = (await s.db.query("INSERT INTO club (slug, name) VALUES ('b-club', 'B Club') RETURNING id")).rows[0].id;
  // explicit club_id: the owner connection has club A preset
  bea = (await s.db.query("INSERT INTO person (club_id, name, roles, section) VALUES ($1, 'Bea Bé', '{coach,club_admin}', 'Tu') RETURNING id", [B])).rows[0].id;
  bHall = (await s.db.query("INSERT INTO facility (club_id, name) VALUES ($1, 'Halle B') RETURNING id", [B])).rows[0].id;
  await s.db.query("INSERT INTO audit_log (club_id, actor, area, action, text) VALUES ($1, 'x', 'system', 'only.b', 'nur B')", [B]);
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("row-level security as getu_app", () => {
  it("is not a superuser and does not bypass RLS", async () => {
    const r = (await s.appDb.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows[0];
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("SELECT * FROM person inside withClub(A) returns only A rows, without withClub none", async () => {
    const all = Number((await s.db.query("SELECT count(*) FROM person")).rows[0].count);
    const inA = Number((await s.db.query("SELECT count(*) FROM person WHERE club_id = $1", [s.clubId])).rows[0].count);
    expect(all).toBe(inA + 1);
    const a = await withClub(s.appDb, s.clubId, (c) => c.query("SELECT * FROM person"));
    expect(a.rows).toHaveLength(inA);
    expect(a.rows.every((r) => r.club_id === s.clubId)).toBe(true);
    const b = await withClub(s.appDb, B, (c) => c.query("SELECT name FROM person"));
    expect(b.rows).toEqual([{ name: "Bea Bé" }]);
    // a single connection that has just served a club: the setting died with the transaction
    const one = new pg.Pool({ connectionString: appUrl(), options: search(s.appDb), max: 1 });
    try {
      await withClub(one, s.clubId, (c) => c.query("SELECT 1 FROM person"));
      for (const t of ["person", "facility", "session", "setting", "audit_log", "packet_getu_element"]) expect((await one.query(`SELECT * FROM ${t}`)).rows, t).toHaveLength(0);
    } finally {
      await one.end();
    }
  });

  it("cannot change or delete the logs, only append and read them", async () => {
    for (const t of ["audit_log", "attendance_log"]) {
      await expect(s.appDb.query(`UPDATE ${t} SET text = 'x'`), t).rejects.toMatchObject({ code: "42501" });
      await expect(s.appDb.query(`DELETE FROM ${t}`), t).rejects.toMatchObject({ code: "42501" });
    }
    await withClub(s.appDb, s.clubId, async (c) => {
      await c.query("INSERT INTO audit_log (actor, area, action, text) VALUES ('x', 'system', 'append.only', 'ok')");
      expect((await c.query("SELECT 1 FROM audit_log WHERE action = 'append.only'")).rowCount).toBe(1);
    });
  });

  it("deleting a person as getu_app still nulls audit_log.person_id, though the log is append-only", async () => {
    await withClub(s.appDb, s.clubId, async (c) => {
      const p = (await c.query("INSERT INTO person (name, roles, section) VALUES ('Weg Person', '{coach}', 'Tu') RETURNING id")).rows[0].id;
      await c.query("INSERT INTO audit_log (person_id, actor, area, action, text) VALUES ($1, 'x', 'system', 'person.gone', 'ok')", [p]);
      await c.query("DELETE FROM person WHERE id = $1", [p]);
      expect((await c.query("SELECT person_id FROM audit_log WHERE action = 'person.gone'")).rows).toEqual([{ person_id: null }]);
    });
  });

  it("refuses a training of another packet", async () => {
    await expect(s.db.query("INSERT INTO training (club_id, name, pos, packet) VALUES ($1, 'T', 0, 'other')", [s.clubId])).rejects.toMatchObject({ constraint: "training_packet_v1" });
  });

  it("refuses to write another club's rows, and a row without a club", async () => {
    await expect(withClub(s.appDb, s.clubId, (c) => c.query("INSERT INTO facility (club_id, name) VALUES ($1, 'Fremd')", [B]))).rejects.toThrow(/row-level security/);
    await expect(s.appDb.query("INSERT INTO facility (name) VALUES ('Ohne')")).rejects.toThrow(/row-level security|club_id/);
    expect((await withClub(s.appDb, s.clubId, (c) => c.query("UPDATE facility SET name = 'x' WHERE id = $1", [bHall]))).rowCount).toBe(0);
    expect((await withClub(s.appDb, s.clubId, (c) => c.query("DELETE FROM facility WHERE id = $1", [bHall]))).rowCount).toBe(0);
  });
});

describe("the API as a user of club A", () => {
  it("never lists, changes or deletes a row of club B", async () => {
    const lea = await as(s.app, "lea");
    expect((await lea("GET", "/people")).json().some((p: any) => p.name === "Bea Bé")).toBe(false);
    expect((await lea("PATCH", `/people/${bea}`, { name: "Gehackt" })).statusCode).toBe(404);
    expect((await lea("DELETE", `/people/${bea}`)).statusCode).toBe(404);
    expect((await lea("POST", `/people/${bea}/invite`)).statusCode).toBe(404);
    expect((await lea("GET", "/halls")).json().some((h: any) => h.name === "Halle B")).toBe(false);
    expect((await lea("PATCH", `/halls/${bHall}`, { name: "Gehackt" })).statusCode).toBe(404);
    expect((await lea("GET", "/audit")).json().items.some((e: any) => e.action === "only.b")).toBe(false);
    // the same name in A and B is two halls: names are unique per club
    expect((await lea("POST", "/halls", { name: "Halle B" })).statusCode).toBe(201);
    expect((await s.db.query("SELECT name FROM person WHERE id = $1", [bea])).rows[0].name).toBe("Bea Bé");
    expect((await s.db.query("SELECT name FROM facility WHERE id = $1", [bHall])).rows[0].name).toBe("Halle B");
  });

  it("a user of B sees only B", async () => {
    const acc = (await s.db.query("INSERT INTO account (email, email_verified_at, password_hash) SELECT 'bea@b.test', now(), password_hash FROM account WHERE username = 'marco' RETURNING id")).rows[0].id;
    await s.db.query("UPDATE person SET account_id = $2 WHERE id = $1", [bea, acc]);
    const r = await login(s.app, "bea@b.test");
    expect(r.res.json()).toMatchObject({ name: "Bea Bé", roles: ["coach", "club_admin"], platformAdmin: false, club: { slug: "b-club", name: "B Club", hasLogo: false } });
    const bea_ = await as(s.app, "bea@b.test");
    expect((await bea_("GET", "/people")).json().map((p: any) => p.name)).toEqual(["Bea Bé"]);
    expect((await bea_("GET", "/halls")).json().map((h: any) => h.name)).toEqual(["Halle B"]);
    expect((await bea_("GET", "/settings")).json().clubName).toBe("B Club");
    expect((await bea_("GET", "/backups")).statusCode).toBe(403); // a club admin is no platform admin
    expect((await bea_("PATCH", "/settings", { usernameLoginUntil: "2099-01-01" })).statusCode).toBe(403); // a platform key
  });
});

describe("club selection", () => {
  it("an account in two clubs picks one; until then club routes answer 409 club_required", async () => {
    const two = await addLogin(s.db, { name: "Zwei A", email: "zwei@getu.test", verified: true, roles: "{coach,head_coach}" });
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Zwei B', $2, '{coach}', 'Tu')", [B, two.accountId]);
    const { res, cookie } = await login(s.app, "zwei@getu.test");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ roles: [], club: null, name: expect.any(String) });
    const get = (url: string) => s.app.inject({ method: "GET", url: `/api/v1${url}`, cookies: cookie });
    for (const url of ["/people", "/halls", "/plan?from=2026-11-13&to=2026-11-13"]) {
      const r = await get(url);
      expect([r.statusCode, r.json().code], url).toEqual([409, "club_required"]);
    }
    expect((await get("/me")).json()).toMatchObject({ roles: [], club: null });
    const clubs = (await get("/me/clubs")).json();
    expect(clubs.map((m: any) => [m.club.name, m.roles, m.lastOpened]).sort()).toEqual([["B Club", ["coach"], false], ["TV Musterdorf", ["coach", "head_coach"], false]]);

    const put = (clubId: string) => s.app.inject({ method: "PUT", url: "/api/v1/me/club", cookies: cookie, payload: { clubId } });
    expect((await put("00000000-0000-0000-0000-000000000000")).statusCode).toBe(404);
    const chosen = await put(B);
    expect(chosen.json()).toMatchObject({ name: "Zwei B", roles: ["coach"], club: { slug: "b-club" } });
    expect((await get("/halls")).json().map((h: any) => h.name)).toEqual(["Halle B"]);
    expect((await get("/me/clubs")).json().find((m: any) => m.lastOpened).club.name).toBe("B Club");
    // switching: the other club's data, same session
    expect((await put(s.clubId)).statusCode).toBe(200);
    await s.db.query("INSERT INTO facility (name) VALUES ('Halle B')"); // A may have a hall of the same name
    expect((await get("/halls")).json().some((h: any) => h.name === "Halle B")).toBe(true); // A's own hall
    expect((await get("/people")).json().some((p: any) => p.name === "Bea Bé")).toBe(false);
  });

  it("an account with exactly one club gets it at login", async () => {
    expect((await login(s.app, "marco")).res.json()).toMatchObject({ roles: ["coach"], club: { name: "TV Musterdorf" } });
  });
});

describe("Elemente per club", () => {
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`pic${n}`)]);
  const webp = (n: number) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from(`t${n}`)]);
  // same STV ids in both files: each club imports its own copy
  const file = (title: string) => {
    const h = sha(png(1));
    return { schemaVersion: 3, elements: [{ id: 1, title, apparatus: "Bo", difficulty: "SW4", levels: ["K1-P"], groups: ["G"], criteria: ["c"], pictogram: h }], pictograms: { [h]: png(1).toString("base64") }, thumbnails: { [h]: webp(1).toString("base64") } };
  };
  const importAs = async (who: Awaited<ReturnType<typeof as>>, f: unknown) => {
    const p = (await who("POST", "/elements/import/preview", f)).json();
    return who("POST", `/elements/import?token=${p.token}`, f);
  };

  it("a new club starts empty, imports its own file, and club A's catalogue stays unchanged and invisible to B", async () => {
    await s.db.query("TRUNCATE packet_getu_element_pictogram, packet_getu_element_import CASCADE"); // start without a catalogue or import history (the seed may hold the real catalogue)
    const lea = await as(s.app, "lea");
    expect((await importAs(lea, file("Element A"))).statusCode).toBe(200);

    const acc = (await s.db.query("INSERT INTO account (email, email_verified_at, password_hash) SELECT 'cy@b.test', now(), password_hash FROM account WHERE username = 'marco' RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Cy', $2, '{coach,club_admin}', 'Tu')", [B, acc]);
    const cy = await as(s.app, "cy@b.test");
    expect((await cy("GET", "/elements")).json()).toEqual([]);
    expect((await cy("GET", "/elements/1")).statusCode).toBe(404);
    expect((await cy("GET", "/element-imports")).json()).toEqual([]);
    expect((await cy("GET", `/elements/pictograms/${sha(png(1))}`)).statusCode).toBe(404);

    expect((await importAs(cy, file("Element B"))).statusCode).toBe(200);
    expect((await cy("GET", "/elements/1")).json().element.title).toBe("Element B");
    expect((await lea("GET", "/elements/1")).json().element.title).toBe("Element A");
    expect((await cy("GET", `/elements/pictograms/${sha(png(1))}`)).statusCode).toBe(200);
    expect((await cy("GET", "/element-imports")).json()).toHaveLength(1);
    expect((await lea("GET", "/element-imports")).json()).toHaveLength(1);
    const n = async (t: string, club: string) => Number((await s.db.query(`SELECT count(*) FROM ${t} WHERE club_id = $1`, [club])).rows[0].count);
    expect([await n("packet_getu_element", s.clubId), await n("packet_getu_element", B), await n("packet_getu_element_pictogram", s.clubId), await n("packet_getu_element_pictogram", B)]).toEqual([1, 1, 1, 1]);
  });
});
