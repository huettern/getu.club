import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { DEFAULT_ABBREVIATIONS } from "../src/abbreviations.js";
import { setTransport } from "../src/mail.js";
import { as, login, setup, keepData } from "./helpers.js";

// The platform admin's API (clubs, members, features, status, admins, settings, sessions, log). Club A is the seeded club (lea: platform admin and club admin there).
let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
let pia: Awaited<ReturnType<typeof as>>; // platform admin without any membership
beforeAll(async () => {
  s = await setup();
  await s.db.query("INSERT INTO account (email, email_verified_at, password_hash, platform_admin) SELECT 'pia@getu.test', now(), password_hash, true FROM account WHERE username = 'marco'");
  lea = await as(s.app, "lea");
  pia = await as(s.app, "pia@getu.test");
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());
const ALL = ["trainingsplan", "attendance", "elements", "lists"];
const logoPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

/** The second club, with Jasmin as its invited admin; returns its id. */
const turnenM = async () => (await lea("POST", "/platform/clubs", { slug: "turnen-m", name: "Turnen M", adminEmail: "jasmin@getu.test", adminName: "Jasmin Muster" })).json().id as string;

describe("clubs", () => {
  it("creates a club with all features and the default abbreviations, no elements; features are checked", async () => {
    const r = await lea("POST", "/platform/clubs", { slug: "turnen-m", name: "Turnen M", adminEmail: "jasmin@getu.test", adminName: "Jasmin Muster" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ slug: "turnen-m", features: ALL, status: "active", memberCount: 1, admins: [{ name: "Jasmin", pending: true }], openInvites: 1, lastLoginAt: null, statusReason: null, inviteUrl: expect.stringContaining("/einladung/") });
    const id = r.json().id;
    const abbrOf = async (club: string) => (await s.db.query("SELECT abbr, expansion FROM packet_getu_element_abbreviation WHERE club_id = $1", [club])).rows.map((x) => [x.abbr, x.expansion]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const abbr = await abbrOf(id);
    expect(abbr).toEqual([...DEFAULT_ABBREVIATIONS].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    // the first club got the same set from migration 012
    expect(await abbrOf(s.clubId)).toEqual(abbr);
    expect((await s.db.query("SELECT count(*)::int AS n FROM packet_getu_element WHERE club_id = $1", [id])).rows[0].n).toBe(0);

    const two = await lea("POST", "/platform/clubs", { slug: "turnen-n", name: "Turnen N", adminEmail: "lea@getu.test", features: ["trainingsplan", "attendance"] });
    expect(two.statusCode).toBe(201); // adminName is not needed for an existing account
    expect(two.json()).toMatchObject({ features: ["trainingsplan", "attendance"], inviteUrl: null, admins: [{ name: "Lea", pending: false }] });
    expect((await lea("POST", "/platform/clubs", { slug: "turnen-o", name: "O", adminEmail: "new@getu.test" })).json().code).toBe("validation"); // a new address needs a name
    expect((await lea("POST", "/platform/clubs", { slug: "turnen-o", name: "O", adminEmail: "lea@getu.test", features: ["attendance"] })).json().code).toBe("feature_dependency");
    expect((await lea("POST", "/platform/clubs", { slug: "turnen-o", name: "O", adminEmail: "lea@getu.test", features: ["lists", "trainingsplan"] })).json().code).toBe("feature_dependency");
  });

  it("an existing account gets a notice mail, a new one an invite mail", async () => {
    const sent: { to: string; subject: string }[] = [];
    setTransport({ sendMail: async (m) => void sent.push(m) });
    try {
      await lea("POST", "/platform/clubs", { slug: "turnen-p", name: "Turnen P", adminEmail: "lea@getu.test" });
      await lea("POST", "/platform/clubs", { slug: "turnen-q", name: "Turnen Q", adminEmail: "quinn@getu.test", adminName: "Quinn" });
      const kinds = (await s.db.query("SELECT kind, to_addr FROM mail_outbox WHERE kind IN ('member_added', 'invite') ORDER BY id DESC LIMIT 2", [])).rows;
      expect(kinds).toEqual([{ kind: "invite", to_addr: "quinn@getu.test" }, { kind: "member_added", to_addr: "lea@getu.test" }]);
    } finally {
      setTransport(null);
    }
  });

  it("lists, reads, renames, and refuses a feature without its prerequisite", async () => {
    await turnenM();
    const all = (await lea("GET", "/platform/clubs")).json();
    expect(all.map((c: any) => c.name)).toEqual([...all.map((c: any) => c.name)].sort((a, b) => a.localeCompare(b, "de")));
    const m = all.find((c: any) => c.slug === "turnen-m");
    expect((await lea("GET", `/platform/clubs/${m.id}`)).json()).toMatchObject({ slug: "turnen-m" });
    expect((await lea("GET", "/platform/clubs/00000000-0000-0000-0000-000000000000")).statusCode).toBe(404);
    expect((await lea("PATCH", `/platform/clubs/${m.id}`, { name: "Turnen Muster" })).json()).toMatchObject({ name: "Turnen Muster", slug: "turnen-m" });
    expect((await lea("PATCH", `/platform/clubs/${m.id}`, { features: ["lists"] })).json().code).toBe("feature_dependency");
    expect((await lea("PATCH", `/platform/clubs/${m.id}`, { features: ["elements", "lists"] })).json().features).toEqual(["elements", "lists"]);
    await lea("PATCH", `/platform/clubs/${m.id}`, { features: ALL });
    const log = (await lea("GET", `/platform/audit?clubId=${m.id}`)).json().items.map((e: any) => e.action);
    expect(log).toEqual(expect.arrayContaining(["club.rename", "club.features", "club.create"]));
  });

  it("the logo is set and removed by a platform admin only", async () => {
    const id = await turnenM();
    const { cookie } = await login(s.app, "lea");
    const put = (c: object, body: Buffer = logoPng, type = "image/png") => s.app.inject({ method: "PUT", url: `/api/v1/platform/clubs/${id}/logo`, cookies: c as any, headers: { "content-type": type }, payload: body });
    expect((await put({})).statusCode).toBe(401);
    expect((await put((await login(s.app, "marco")).cookie)).statusCode).toBe(403);
    expect((await put(cookie, Buffer.from("nope"))).statusCode).toBe(400);
    expect((await put(cookie)).statusCode).toBe(204);
    expect((await lea("GET", `/platform/clubs/${id}`)).json().hasLogo).toBe(true);
    expect((await lea("DELETE", `/platform/clubs/${id}/logo`)).statusCode).toBe(204);
    expect((await lea("GET", `/platform/clubs/${id}`)).json().hasLogo).toBe(false);
  });
});

describe("members", () => {
  let id: string;
  let list: () => Promise<any[]>;
  const find = async (name: string) => (await list()).find((m) => m.name === name);
  beforeEach(async () => {
    id = await turnenM();
    list = async () => (await lea("GET", `/platform/clubs/${id}/members`)).json();
  });
  const club = (p = "") => `/platform/clubs/${id}/members${p}`;
  const patch = (m: any, b: object) => lea("PATCH", club(`/${m.personId}`), b);
  /** Adds Tom (new login, coach) and Lea (existing login, head coach) beside Jasmin. */
  const addBoth = async () => {
    expect((await lea("POST", club(), { email: "tom@getu.test", name: "Tom Neu", role: "coach", send: false })).statusCode).toBe(201);
    expect((await lea("POST", club(), { email: "lea@getu.test", role: "head_coach", send: false })).statusCode).toBe(201);
  };
  /** Makes Tom the club admin in Jasmin's place. */
  const handOver = async () => {
    expect((await patch(await find("Tom"), { role: "club_admin" })).statusCode).toBe(200);
    expect((await patch(await find("Jasmin"), { role: "coach" })).statusCode).toBe(200);
  };

  it("adds a new address (invite link), refuses a second add, and links an existing account", async () => {
    expect(await list()).toMatchObject([{ name: "Jasmin", role: "club_admin", login: "invited", otherClubs: 0, lastLoginAt: null }]);
    const add = await lea("POST", club(), { email: "Tom@Getu.Test", name: "Tom Neu", role: "coach", send: false });
    expect(add.statusCode).toBe(201);
    expect(add.json()).toMatchObject({ member: { name: "Tom", email: "tom@getu.test", role: "coach", login: "invited" }, url: expect.stringContaining("/einladung/") });
    expect((await lea("POST", club(), { email: "tom@getu.test", role: "coach", send: false })).json().code).toBe("already_member");
    expect((await lea("POST", club(), { email: "who@getu.test", role: "coach", send: false })).json().code).toBe("validation");
    expect((await lea("POST", club(), { email: "who@getu.test", name: "Who", role: "gymnast", send: false })).statusCode).toBe(400);
    expect((await lea("POST", "/platform/clubs/00000000-0000-0000-0000-000000000000/members", { email: "x@getu.test", name: "X", role: "coach", send: false })).statusCode).toBe(404);
    // an existing account with a password: no link, name taken from its person in the club it opened last
    const old = await lea("POST", club(), { email: "lea@getu.test", role: "head_coach", send: true });
    expect(old.statusCode).toBe(201);
    expect(old.json()).toEqual({ member: expect.objectContaining({ name: "Lea", role: "head_coach", login: "active", otherClubs: expect.any(Number) }) });
    expect(old.json().member.otherClubs).toBeGreaterThan(0);
    expect((await list()).map((m) => m.name)).toEqual(["Jasmin", "Lea", "Tom"]);
  });

  it("changes roles, keeps one club admin, locks and unlocks, and never lets a platform admin lock themselves", async () => {
    await addBoth();
    const tom = await find("Tom");
    const jasmin = await find("Jasmin");
    expect((await patch(tom, { role: "club_admin" })).json().role).toBe("club_admin");
    expect((await patch(jasmin, { role: "coach" })).json().role).toBe("coach");
    // tom is the last unlocked club admin now
    for (const b of [{ role: "head_coach" }, { loginLocked: true }]) expect((await patch(tom, b)).json().code, JSON.stringify(b)).toBe("last_admin");
    expect((await lea("DELETE", club(`/${tom.personId}`))).json().code).toBe("last_admin");
    expect((await patch(jasmin, { loginLocked: true })).json().login).toBe("locked");
    expect((await patch(jasmin, { loginLocked: false })).json().login).toBe("invited");
    expect((await patch(await find("Lea"), { loginLocked: true })).json().code).toBe("cannot_lock_self");
    expect((await patch(jasmin, { role: "gymnast" })).statusCode).toBe(400);
    expect((await lea("PATCH", club("/00000000-0000-0000-0000-000000000000"), { role: "coach" })).statusCode).toBe(404);
  });

  it("makes a new one-time link and removes members", async () => {
    await addBoth();
    await handOver();
    const jasmin = await find("Jasmin");
    const inv = await lea("POST", club(`/${jasmin.personId}/invite`), { send: false });
    expect(inv.json()).toMatchObject({ url: expect.stringContaining("/einladung/"), expiresAt: expect.any(String), mailQueued: false });
    expect((await lea("DELETE", club(`/${jasmin.personId}`))).statusCode).toBe(204);
    expect((await list()).map((m) => m.name)).toEqual(["Lea", "Tom"]);
    // her account is gone with her only membership
    expect((await s.db.query("SELECT 1 FROM account WHERE lower(email) = 'jasmin@getu.test'")).rowCount).toBe(0);
    // lea's account stays (platform admin, other clubs)
    expect((await lea("DELETE", club(`/${(await find("Lea")).personId}`))).statusCode).toBe(204);
    expect((await s.db.query("SELECT 1 FROM account WHERE lower(email) = 'lea@getu.test'")).rowCount).toBe(1);
    expect((await lea("DELETE", club(`/${jasmin.personId}`))).statusCode).toBe(404);
  });

  it("refuses to remove a regular coach, and lists club A's members", async () => {
    await addBoth(); // gives Lea a second club
    const a = (await lea("GET", `/platform/clubs/${s.clubId}/members`)).json();
    const marco = a.find((m: any) => m.name === "Marco");
    expect(marco).toMatchObject({ role: "coach", login: "active" });
    expect((await lea("DELETE", `/platform/clubs/${s.clubId}/members/${marco.personId}`)).json().code).toBe("person_in_use");
    expect(a.find((m: any) => m.name === "Lea").otherClubs).toBeGreaterThan(0);
  });

  it("member changes are in the club's log as the platform admin, and in the platform log", async () => {
    expect((await lea("PATCH", `/platform/clubs/${id}`, { name: "Turnen Muster" })).statusCode).toBe(200);
    await addBoth();
    await handOver();
    const jasmin = await find("Jasmin");
    expect((await lea("POST", club(`/${jasmin.personId}/invite`), { send: false })).statusCode).toBe(200);
    expect((await lea("DELETE", club(`/${jasmin.personId}`))).statusCode).toBe(204);
    const own = (await s.db.query("SELECT person_id, area, detail FROM audit_log WHERE club_id = $1 AND area = 'people'", [id])).rows;
    expect(own.length).toBeGreaterThan(4);
    expect(own.every((r) => r.person_id === null && r.detail.by === "platform")).toBe(true);
    expect(own.some((r) => r.detail.roles?.includes("club_admin"))).toBe(true);
    const items = (await lea("GET", `/platform/audit?clubId=${id}&area=members`)).json().items;
    expect(items.map((e: any) => e.action)).toEqual(expect.arrayContaining(["member.add", "member.update", "member.invite", "member.remove"]));
    expect(items[0]).toMatchObject({ actor: "lea@getu.test", clubName: "Turnen Muster", area: "members" });
    const texts = items.map((e: any) => e.text).join("\n");
    for (const t of ["(neues Login, Leitung)", "(bestehendes Login, Hauptleitung)", "Rolle zu Leitung"]) expect(texts).toContain(t);
  });
});

describe("features and status", () => {
  const off = async (features: string[]) => (await lea("PATCH", `/platform/clubs/${s.clubId}`, { features })).statusCode;
  const code = async (url: string) => { const r = await lea("GET", url); return [r.statusCode, r.json().code]; };

  it("a feature that is off answers 403 feature_off, hides in Me.club, keeps its data and comes back", async () => {
    expect((await lea("GET", "/element-lists")).statusCode).toBe(200);
    expect(await off(["trainingsplan", "attendance", "elements"])).toBe(200);
    expect(await code("/element-lists")).toEqual([403, "feature_off"]);
    expect((await lea("GET", "/me")).json().club.features).toEqual(["trainingsplan", "attendance", "elements"]);
    expect((await lea("GET", "/elements")).statusCode).toBe(200);
    expect(await off(["trainingsplan", "attendance"])).toBe(200);
    expect(await code("/elements")).toEqual([403, "feature_off"]);
    expect(await code("/element-abbreviations")).toEqual([403, "feature_off"]);
    expect(await off(["trainingsplan"])).toBe(200);
    expect(await code("/attendance")).toEqual([403, "feature_off"]);
    expect((await lea("GET", "/coach-slots?state=open")).statusCode).toBe(200);
    expect(await off([])).toBe(200);
    expect(await code("/coach-slots")).toEqual([403, "feature_off"]);
    expect(await code("/calendar")).toEqual([403, "feature_off"]);
    expect((await lea("PUT", "/me/absences/2026-12-01", { kind: "A" })).json().code).toBe("feature_off");
    // the structure stays usable
    for (const u of ["/people", "/groups", "/halls", "/trainings", "/gymnasts", "/settings", "/audit"]) expect((await lea("GET", u)).statusCode, u).toBe(200);
    expect(await off(ALL)).toBe(200);
    expect((await lea("GET", "/element-lists")).statusCode).toBe(200);
    expect((await lea("GET", "/me")).json().club.features).toEqual(ALL);
  });

  it("a club without the getu packet answers 403 feature_off on elements, and PATCH cannot switch elements on for it", async () => {
    // the CHECKs of 032 forbid such a club while v1 is served, so they are lifted for this case
    await s.db.query("ALTER TABLE club DROP CONSTRAINT club_packets_v1, DROP CONSTRAINT club_packets_features");
    try {
      await s.db.query("UPDATE club SET packets = '{}' WHERE id = $1", [s.clubId]);
      expect(await code("/elements")).toEqual([403, "feature_off"]);
      expect(await code("/element-lists")).toEqual([403, "feature_off"]);
      expect((await lea("GET", "/people")).statusCode).toBe(200);
      const r = await lea("PATCH", `/platform/clubs/${s.clubId}`, { features: ALL });
      expect([r.statusCode, r.json().code]).toEqual([400, "feature_dependency"]);
      expect(await off(["trainingsplan", "attendance"])).toBe(200);
    } finally {
      await s.db.query("UPDATE club SET packets = '{getu}', features = $2 WHERE id = $1", [s.clubId, ALL]);
      await s.db.query("ALTER TABLE club ADD CONSTRAINT club_packets_v1 CHECK (packets <@ ARRAY['getu']::text[]), ADD CONSTRAINT club_packets_features CHECK ('elements' <> ALL (features) OR 'getu' = ANY (packets))");
    }
  });

  it("a suspended club closes for its members, not for the platform", async () => {
    await turnenM();
    const marco = await as(s.app, "marco");
    expect((await marco("GET", "/people")).statusCode).toBe(200);
    const r = await lea("PATCH", `/platform/clubs/${s.clubId}`, { status: "suspended", statusReason: "Rechnung offen" });
    expect(r.json()).toMatchObject({ status: "suspended", statusReason: "Rechnung offen" });
    expect(await code("/people")).toEqual([409, "club_suspended"]);
    expect((await marco("GET", "/people")).json().code).toBe("club_suspended");
    expect((await marco("GET", "/me")).json().code).toBe("club_suspended");
    const clubs = (await marco("GET", "/me/clubs")).json();
    expect(clubs[0].club).toMatchObject({ id: s.clubId, status: "suspended" });
    expect((await marco("PUT", "/me/club", { clubId: s.clubId })).json().code).toBe("club_suspended");
    // a new login does not open it either
    expect((await login(s.app, "marco")).res.json().club).toBeNull();
    // the platform side still works with the session of that club
    expect((await lea("GET", "/platform/clubs")).statusCode).toBe(200);
    expect((await lea("GET", "/admin/status")).statusCode).toBe(200);
    expect((await lea("PATCH", `/platform/clubs/${s.clubId}`, { status: "active" })).json()).toMatchObject({ status: "active", statusReason: null });
    expect((await marco("GET", "/people")).statusCode).toBe(200);
    // a suspended club's mails wait
    expect((await s.db.query("SELECT count(*)::int AS n FROM club WHERE status = 'active'")).rows[0].n).toBeGreaterThan(1);
  });

  it("a platform admin who is not a member reaches no club route", async () => {
    for (const u of ["/people", "/plan?from=2026-12-01&to=2026-12-02", "/halls", "/element-lists", "/attendance", "/audit", "/settings"]) {
      const r = await pia("GET", u);
      expect([r.statusCode, r.json().code], u).toEqual([409, "club_required"]);
    }
    expect((await pia("PUT", "/me/club", { clubId: s.clubId })).statusCode).toBe(404);
    expect((await pia("GET", "/me")).json()).toMatchObject({ platformAdmin: true, club: null, roles: [] });
    expect((await pia("GET", "/me/clubs")).json()).toEqual([]);
    expect((await pia("GET", "/platform/clubs")).statusCode).toBe(200);
    expect((await pia("GET", "/system/mail")).statusCode).toBe(200); // mail transport is platform-wide: no club needed
    expect((await (await as(s.app, "marco"))("GET", "/platform/clubs")).statusCode).toBe(403);
  });
});

describe("platform admins, settings, sessions, log", () => {
  it("looks up an account by address", async () => {
    expect((await lea("GET", "/platform/accounts?email=LEA@getu.test")).json()).toMatchObject({ exists: true, name: "Lea", clubs: expect.arrayContaining(["TV Musterdorf"]) });
    expect((await lea("GET", "/platform/accounts?email=nobody@getu.test")).json()).toEqual({ exists: false, name: null, clubs: [] });
    expect((await lea("GET", "/platform/accounts")).statusCode).toBe(400);
  });

  it("lists, adds and removes platform admins and keeps at least one", async () => {
    expect((await lea("GET", "/platform/admins")).json().map((a: any) => a.email).sort()).toEqual(["lea@getu.test", "pia@getu.test"]);
    expect((await lea("POST", "/platform/admins", { email: "nobody@getu.test" })).statusCode).toBe(404);
    const add = await lea("POST", "/platform/admins", { email: "marco@getu.test" });
    expect(add.statusCode).toBe(201);
    expect(add.json()).toMatchObject({ name: "marco@getu.test", clubs: ["TV Musterdorf"] });
    const admins = (await lea("GET", "/platform/admins")).json();
    const ids = { pia: admins.find((a: any) => a.email === "pia@getu.test").accountId, marco: admins.find((a: any) => a.email === "marco@getu.test").accountId };
    expect((await lea("DELETE", `/platform/admins/${ids.marco}`)).statusCode).toBe(204);
    expect((await (await as(s.app, "marco"))("GET", "/platform/clubs")).statusCode).toBe(403);
    expect((await lea("DELETE", `/platform/admins/${ids.marco}`)).statusCode).toBe(404);
    // two left: removing yourself is fine, the last one is not
    expect((await pia("DELETE", `/platform/admins/${ids.pia}`)).statusCode).toBe(204);
    const leaId = (await s.db.query("SELECT id FROM account WHERE email = 'lea@getu.test'")).rows[0].id;
    expect((await lea("DELETE", `/platform/admins/${leaId}`)).json().code).toBe("last_platform_admin");
    await s.db.query("UPDATE account SET platform_admin = true WHERE email = 'pia@getu.test'");
  });

  it("reads and changes the platform settings, validated, and logs it", async () => {
    const get = (await lea("GET", "/platform/settings")).json();
    expect(Object.keys(get).sort()).toEqual(["backupEnabled", "backupKeepDays", "backupTime", "inviteDays", "lockMinutes", "maxFailedLogins", "passwordMinLength", "passwordResetEnabled", "privacyUrl", "resetMinutes", "sessionDays", "usernameLoginUntil", "webmasterEmail"]);
    for (const bad of [{ sessionDays: 0 }, { backupTime: "25:00" }, { privacyUrl: "javascript:alert(1)" }, { clubName: "x" }, { inviteDays: "7" }])
      expect((await lea("PATCH", "/platform/settings", bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect((await (await as(s.app, "marco"))("PATCH", "/platform/settings", { sessionDays: 3 })).statusCode).toBe(403);
    const ok = await lea("PATCH", "/platform/settings", { sessionDays: 12, inviteDays: 3, webmasterEmail: "w@example.org" });
    expect(ok.json()).toMatchObject({ sessionDays: 12, inviteDays: 3, webmasterEmail: "w@example.org", lockMinutes: get.lockMinutes });
    expect((await lea("GET", "/settings")).json()).toMatchObject({ sessionDays: 12, inviteDays: 3 }); // the club's endpoint still shows the platform keys
    await lea("PATCH", "/platform/settings", { sessionDays: get.sessionDays, inviteDays: get.inviteDays, webmasterEmail: "" });
    expect((await lea("GET", "/platform/audit?area=system")).json().items.map((e: any) => e.action)).toContain("settings.update");
  });

  it("works without a club: status and backups for a platform admin with no membership", async () => {
    expect((await pia("GET", "/admin/status")).json()).toMatchObject({ env: "test", database: { reachable: true } });
    const b = await pia("POST", "/backups");
    expect(b.statusCode).toBe(201);
    expect(b.json()).toMatchObject({ trigger: "manual", person: "pia@getu.test" });
    expect((await pia("GET", "/backups")).json().map((x: any) => x.name)).toContain(b.json().name);
    expect((await pia("GET", `/backups/${b.json().name}`)).statusCode).toBe(200);
    expect((await (await as(s.app, "marco"))("GET", "/backups")).statusCode).toBe(403);
  });

  it("logs everybody out except the caller, in every club", async () => {
    const marco = await as(s.app, "marco");
    expect((await marco("GET", "/people")).statusCode).toBe(200);
    const r = await lea("POST", "/platform/sessions/revoke");
    expect(r.json().removed).toBeGreaterThan(0);
    expect((await marco("GET", "/people")).statusCode).toBe(401);
    expect((await lea("GET", "/platform/clubs")).statusCode).toBe(200);
    expect((await (await as(s.app, "marco"))("POST", "/platform/sessions/revoke")).statusCode).toBe(403);
  });

  it("the platform log filters, pages and exports as CSV; entries cannot be changed by the API role", async () => {
    await turnenM();
    await s.db.query("INSERT INTO platform_audit (actor, area, action, text) SELECT 'x', 'system', 'filler', 'x' FROM generate_series(1, 55)");
    const page = (await lea("GET", "/platform/audit")).json();
    expect(page.items.length).toBe(50);
    expect(page.nextCursor).toBe(page.items[49].id);
    expect((await lea("GET", `/platform/audit?cursor=${page.nextCursor}`)).json().items[0].id * 1).toBeLessThan(Number(page.items[49].id));
    expect((await lea("GET", "/platform/audit?area=nope")).statusCode).toBe(400);
    expect((await lea("GET", "/platform/audit?from=2000-01-01&to=2000-01-02")).json().items).toEqual([]);
    const csv = await lea("GET", "/platform/audit.csv?area=clubs");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\r\n")[0]).toBe('"Zeit","Person","Verein","Bereich","Aktion","Was"');
    expect(csv.body).toContain("club.create");
    await expect(s.appDb.query("UPDATE platform_audit SET text = 'x'")).rejects.toThrow(/permission denied/);
    await expect(s.appDb.query("DELETE FROM platform_audit")).rejects.toThrow(/permission denied/);
    expect((await (await as(s.app, "marco"))("GET", "/platform/audit")).statusCode).toBe(403);
  });
});
