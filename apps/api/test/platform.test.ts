import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { createClub } from "../src/clubs.js";
import { addInvite, addLogin, as, setup, keepData } from "./helpers.js";
import { parseBundle } from "./miniYaml.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(() => s.close());
const body = { slug: "turnen-b", name: "Turnen B", adminEmail: "Bea@Getu.Test", adminName: "Bea Muster" };

describe("platform clubs", () => {
  it("only a platform admin lists and creates clubs", async () => {
    const marco = await as(s.app, "marco");
    expect((await marco("GET", "/platform/clubs")).statusCode).toBe(403);
    expect((await marco("POST", "/platform/clubs", body)).statusCode).toBe(403);
    const lea = await as(s.app, "lea");
    expect((await lea("POST", "/platform/clubs", { ...body, slug: "X" })).statusCode).toBe(400);
  });

  it("creates club B, its admin redeems the invite and sees only B", async () => {
    const lea = await as(s.app, "lea");
    const r = await lea("POST", "/platform/clubs", body);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ slug: "turnen-b", name: "Turnen B", hasLogo: false });
    expect((await lea("POST", "/platform/clubs", body)).json()).toMatchObject({ code: "slug_taken" });
    const clubs = (await lea("GET", "/platform/clubs")).json();
    expect(clubs.find((c: any) => c.slug === "turnen-b")).toMatchObject({ memberCount: 1 });
    expect(clubs).toHaveLength(2);

    const token = r.json().inviteUrl.split("/einladung/")[1];
    const redeem = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${token}`, payload: { password: "bea-secret-123" } });
    expect(redeem.statusCode).toBe(200);
    expect(redeem.json()).toMatchObject({ name: "Bea", club: { slug: "turnen-b" }, roles: expect.arrayContaining(["club_admin"]) });
    const cookie = { getu_session: redeem.cookies.find((c) => c.name === "getu_session")!.value };
    const people = await s.app.inject({ method: "GET", url: "/api/v1/people", cookies: cookie });
    expect(people.json().map((p: any) => p.name)).toEqual(["Bea"]);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/platform/clubs", cookies: cookie })).statusCode).toBe(403);
    // invisible from club A
    expect((await (await as(s.app, "marco"))("GET", "/people")).json().map((p: any) => p.name)).not.toContain("Bea");
  });

  it("an existing account with a password gets the membership without an invite", async () => {
    const r = await createClub(s.appDb, { slug: "turnen-c", name: "Turnen C", adminEmail: "lea@getu.test", adminName: "Lea" }, "http://x", "test");
    expect(r.inviteUrl).toBeNull();
    const lea = await as(s.app, "lea");
    expect((await lea("GET", "/me/clubs")).json()).toHaveLength(2);
  });
});

describe("inviteDays and webmasterEmail are platform settings", () => {
  it("a club admin cannot change them, the platform admin can, and a new club's invite uses the platform value", async () => {
    const lea = await as(s.app, "lea");
    await s.db.query("UPDATE person SET roles = '{coach,club_admin}' WHERE account_id = (SELECT id FROM account WHERE username = 'marco')");
    const marco = await as(s.app, "marco");
    for (const w of [lea, marco]) await w("PUT", "/me/club", { clubId: s.clubId }); // earlier tests may have added memberships
    for (const patch of [{ inviteDays: 3 }, { webmasterEmail: "w@example.org" }]) expect((await marco("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", ...patch })).statusCode, JSON.stringify(patch)).toBe(403);
    const pr = await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", inviteDays: 3, webmasterEmail: "w@example.org" });
    expect(pr.json(), pr.body).toMatchObject({ inviteDays: 3, webmasterEmail: "w@example.org" });
    const r = await lea("POST", "/platform/clubs", { slug: "d-club", name: "D Club", adminEmail: "dee@getu.test", adminName: "Dee" });
    const days = (await s.db.query("SELECT round(extract(epoch FROM expires_at - now()) / 86400) AS d FROM invite WHERE club_id = (SELECT id FROM club WHERE slug = 'd-club')")).rows[0].d;
    expect(Number(days)).toBe(3);
    expect(r.statusCode).toBe(201);
  });
});

describe("platform feedback", () => {
  const client = { version: "t", userAgent: "t", viewportWidth: 800 };
  it("a platform admin reads the feedback of every club with the club name; nobody else", async () => {
    const lea = await as(s.app, "lea");
    const b = (await lea("POST", "/platform/clubs", { slug: "turnen-f", name: "Turnen F", adminEmail: "fia@getu.test", adminName: "Fia Muster" })).json();
    const redeem = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${b.inviteUrl.split("/einladung/")[1]}`, payload: { password: "fia-secret-1234" } });
    const cookies = { getu_session: redeem.cookies.find((c) => c.name === "getu_session")!.value };
    expect((await s.app.inject({ method: "POST", url: "/api/v1/feedback", cookies, payload: { kind: "idea", text: "Aus Verein F", client } })).statusCode).toBe(201);
    expect((await (await as(s.app, "marco"))("POST", "/feedback", { kind: "bug", text: "Aus Verein A", client })).statusCode).toBe(201);

    expect((await (await as(s.app, "marco"))("GET", "/platform/feedback")).statusCode).toBe(403);
    const all = (await lea("GET", "/platform/feedback")).json();
    expect(all.map((f: any) => [f.text, f.clubName])).toEqual(expect.arrayContaining([["Aus Verein F", "Turnen F"], ["Aus Verein A", "TV Musterdorf"]]));
    expect(all.map((f: any) => f.at)).toEqual([...all.map((f: any) => f.at)].sort().reverse());
    expect((await lea("GET", `/platform/feedback?clubId=${b.id}`)).json().map((f: any) => f.text)).toEqual(["Aus Verein F"]);
    expect((await lea("GET", "/platform/feedback?status=done")).json().every((f: any) => f.status === "done")).toBe(true);
    expect((await lea("GET", "/platform/feedback?clubId=nope")).statusCode).toBe(400);
  });
});

describe("platform feedback screenshot (v2)", () => {
  it("serves a sealed box as octet-stream, per club, to a platform admin only", async () => {
    await createClub(s.appDb, { slug: "s-club", name: "S Club", adminEmail: "sam@getu.test", adminName: "Sam" }, "http://x", "test"); // a second club for the 404
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("x")]);
    const marco = await as(s.app, "marco", "v2");
    const lea = await as(s.app, "lea", "v2");
    const post = await (await as(s.app, "marco"))("POST", "/feedback", { kind: "bug", text: "Mit Bild", client: { version: "t", userAgent: "t", viewportWidth: 800 }, screenshot: { type: "image/png", data: png.toString("base64") } });
    expect(post.statusCode).toBe(201);
    const item = (await lea("GET", "/platform/feedback")).json().find((f: any) => f.text === "Mit Bild");
    const url = `/platform/feedback/${item.id}/screenshot`;
    const plain = await lea("GET", `${url}?clubId=${item.clubId}`);
    expect([plain.statusCode, plain.headers["content-type"], plain.rawPayload.equals(png)]).toEqual([200, "image/png", true]);
    const box = Buffer.from([1, 2, 3]);
    await s.db.query("UPDATE feedback SET screenshot = NULL, screenshot_sealed = $2 WHERE id = $1", [item.id, box]);
    const sealed = await lea("GET", `${url}?clubId=${item.clubId}`);
    expect([sealed.statusCode, sealed.headers["content-type"], sealed.rawPayload.equals(box)]).toEqual([200, "application/octet-stream", true]);
    expect((await marco("GET", `${url}?clubId=${item.clubId}`)).statusCode).toBe(403);
    const other = (await lea("GET", "/platform/clubs")).json().find((c: any) => c.id !== item.clubId).id;
    expect((await lea("GET", `${url}?clubId=${other}`)).statusCode).toBe(404);
    expect((await lea("GET", url)).statusCode).toBe(400);
  });
});

describe("platform users (v2)", () => {
  const contract = parseBundle(readFileSync(new URL("../../../api/v2/openapi.yaml", import.meta.url), "utf8")).components.schemas.PlatformUser;
  const logLines = async () => Number((await s.db.query("SELECT count(*) FROM platform_audit WHERE action = 'users.list'")).rows[0].count);

  it("lists every account across clubs by e-mail, with coach-role persons only, and writes one log line per call", async () => {
    const lea = await as(s.app, "lea", "v2");
    await createClub(s.appDb, { slug: "u-club", name: "Aaa Club", adminEmail: "zed@getu.test", adminName: "Zed Zorn" }, "http://x", "test");
    const mia = await addLogin(s.db, { name: "Mia", email: "mia@getu.test", pw: false, roles: "{coach}" }); // no password
    await addInvite(s.db, "tok-mia-verify", mia.id, "verify_email", "mia@getu.test");
    const noa = await addLogin(s.db, { name: "Noa", email: "noa@getu.test", pw: false, roles: "{head_coach}" });
    await addInvite(s.db, "tok-noa-invite", noa.id, "invite", "noa@getu.test");
    await addLogin(s.db, { name: "Kid", email: "kid@getu.test", roles: "{participant}" }); // participant only
    await s.db.query("INSERT INTO account (email) VALUES ('orphan@getu.test')");
    const before = await logLines();

    const r = await lea("GET", "/platform/users");
    expect(r.statusCode).toBe(200);
    const users = r.json();
    const emails = users.map((u: any) => u.email).filter(Boolean); // accounts without an address come last
    expect(emails).toEqual([...emails].sort());
    expect(users.at(-1).email).toBeNull();
    const by = (e: string) => users.find((u: any) => u.email === e);
    expect(by("mia@getu.test")).toMatchObject({ login: "never", clubs: [{ clubName: "TV Musterdorf", role: "coach" }] });
    expect(by("noa@getu.test")).toMatchObject({ login: "invited", clubs: [{ role: "head_coach" }] });
    expect(by("kid@getu.test").clubs).toEqual([]);
    expect(by("orphan@getu.test")).toMatchObject({ login: "never", clubs: [], platformAdmin: false });
    expect(by("zed@getu.test")).toMatchObject({ login: "invited", clubs: [{ clubName: "Aaa Club", role: "club_admin" }] });
    const l = by("lea@getu.test");
    expect(l.platformAdmin).toBe(true);
    expect(l.clubs.map((c: any) => c.clubName)).toEqual([...l.clubs.map((c: any) => c.clubName)].sort((a: string, b: string) => a.localeCompare(b, "de")));
    // no column leaks: the keys are the contract's
    for (const u of users) expect(Object.keys(u).sort()).toEqual(Object.keys(contract.properties).sort());
    for (const c of l.clubs) expect(Object.keys(c).sort()).toEqual(Object.keys(contract.properties.clubs.items.properties).sort());
    expect(await logLines()).toBe(before + 1);
    expect((await s.db.query("SELECT actor, text, target_club_id, detail FROM platform_audit WHERE action = 'users.list' ORDER BY id DESC LIMIT 1")).rows[0]).toMatchObject({ actor: "lea@getu.test", text: "Benutzerliste geöffnet", target_club_id: null, detail: {} });
    await lea("GET", "/platform/users");
    expect(await logLines()).toBe(before + 2);
  });

  it("is closed to everybody but a platform admin, and does not exist on v1", async () => {
    expect((await (await as(s.app, "marco", "v2"))("GET", "/platform/users")).statusCode).toBe(403);
    expect((await (await as(s.app, "lea", "v1"))("GET", "/platform/users")).statusCode).toBe(404);
  });
});
