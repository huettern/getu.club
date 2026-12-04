import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClub } from "../src/clubs.js";
import { setup, as } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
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
    expect(redeem.json()).toMatchObject({ name: "Bea Muster", club: { slug: "turnen-b" }, roles: expect.arrayContaining(["club_admin"]) });
    const cookie = { getu_session: redeem.cookies.find((c) => c.name === "getu_session")!.value };
    const people = await s.app.inject({ method: "GET", url: "/api/v1/people", cookies: cookie });
    expect(people.json().map((p: any) => p.name)).toEqual(["Bea Muster"]);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/platform/clubs", cookies: cookie })).statusCode).toBe(403);
    // invisible from club A
    expect((await (await as(s.app, "marco"))("GET", "/people")).json().map((p: any) => p.name)).not.toContain("Bea Muster");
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
