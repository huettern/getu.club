import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { createKey, listKeys, revokeKey } from "../src/feedback-key-cli.js";
import { as, login, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let token: string;
let clubK: string;
const client = { version: "t", userAgent: "t", viewportWidth: 800 };
// A second club, one entry of each club and a key.
beforeAll(async () => {
  s = await setup();
  const lea = await as(s.app, "lea");
  const b = (await lea("POST", "/platform/clubs", { slug: "turnen-k", name: "Turnen K", adminEmail: "kai@getu.test", adminName: "Kai Muster" })).json();
  const redeem = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${b.inviteUrl.split("/einladung/")[1]}`, payload: { password: "kai-secret-1234" } });
  const cookies = { getu_session: redeem.cookies.find((c) => c.name === "getu_session")!.value };
  expect((await s.app.inject({ method: "POST", url: "/api/v1/feedback", cookies, payload: { kind: "idea", text: "Aus Verein K", client } })).statusCode).toBe(201);
  expect((await (await as(s.app, "marco"))("POST", "/feedback", { kind: "bug", text: "Aus Verein A", client })).statusCode).toBe(201);

  clubK = b.id;
  token = await createKey(s.db, "poll");
});
beforeEach(keepData(() => s.db));
afterAll(async () => s.close());

const get = (url: string, authorization?: string, cookies?: Record<string, string>) => s.app.inject({ method: "GET", url: `/api/v1${url}`, headers: authorization ? { authorization } : {}, cookies });
const lastUsed = async () => (await s.db.query("SELECT last_used_at FROM feedback_api_key WHERE name = 'poll'")).rows[0].last_used_at;

describe("feedback export with an API key", () => {
  it("returns the feedback of every club, filtered by status and club", async () => {
    expect(token).toMatch(/^gtfk_[A-Za-z0-9_-]{43}$/);
    expect(await lastUsed()).toBeNull();
    const all = await get("/feedback-export", `Bearer ${token}`);
    expect(all.statusCode).toBe(200);
    expect(all.json().map((f: any) => [f.text, f.clubName])).toEqual(expect.arrayContaining([["Aus Verein K", "Turnen K"], ["Aus Verein A", "TV Musterdorf"]]));
    expect(await lastUsed()).not.toBeNull();
    expect((await get(`/feedback-export?clubId=${clubK}`, `Bearer ${token}`)).json().map((f: any) => f.text)).toEqual(["Aus Verein K"]);
    expect((await get("/feedback-export?status=done", `Bearer ${token}`)).json()).toEqual([]);
    expect((await get("/feedback-export?status=x", `Bearer ${token}`)).statusCode).toBe(400);
  });

  it("answers 401 without a header, with garbage or an unknown key", async () => {
    for (const h of [undefined, "Bearer", "Bearer nope", `Bearer gtfk_${"A".repeat(43)}`, `Basic ${token}`, token]) {
      const r = await get("/feedback-export", h);
      expect(r.statusCode, String(h)).toBe(401);
      expect(r.json().code).toBe("unauthenticated");
    }
  });

  it("a platform admin's session without the key is refused", async () => {
    const { cookie } = await login(s.app, "lea");
    expect((await get("/feedback-export", undefined, cookie)).statusCode).toBe(401);
  });

  it("serves a screenshot with the key, per club", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("x")]);
    const post = await (await as(s.app, "marco"))("POST", "/feedback", { kind: "bug", text: "Mit Bild", client, screenshot: { type: "image/png", data: png.toString("base64") } });
    expect(post.statusCode).toBe(201);
    const item = (await get("/feedback-export", `Bearer ${token}`)).json().find((f: any) => f.text === "Mit Bild");
    expect(item.hasScreenshot).toBe(true);
    const r = await get(`/feedback-export/${item.id}/screenshot?clubId=${item.clubId}`, `Bearer ${token}`);
    expect([r.statusCode, r.headers["content-type"], r.rawPayload.equals(png)]).toEqual([200, "image/png", true]);
    const other = (await get("/feedback-export", `Bearer ${token}`)).json().find((f: any) => f.clubName === "Turnen K").clubId;
    expect((await get(`/feedback-export/${item.id}/screenshot?clubId=${other}`, `Bearer ${token}`)).statusCode).toBe(404);
    expect((await get(`/feedback-export/${item.id}/screenshot`, `Bearer ${token}`)).statusCode).toBe(400);
    expect((await get(`/feedback-export/${item.id}/screenshot?clubId=${item.clubId}`)).statusCode).toBe(401);
  });

  it("the key opens no other route", async () => {
    for (const url of ["/platform/clubs", "/platform/feedback", "/me", "/feedback", "/people"]) expect((await get(url, `Bearer ${token}`)).statusCode, url).toBe(401);
  });

  it("the API role can neither create nor delete keys", async () => {
    await expect(s.appDb.query("INSERT INTO feedback_api_key (name, token_hash) VALUES ('x', 'y')")).rejects.toThrow();
    await expect(s.appDb.query("DELETE FROM feedback_api_key")).rejects.toThrow();
  });

  it("list shows the key; a revoked key is refused", async () => {
    expect((await listKeys(s.db)).map((k) => [k.name, k.revokedAt])).toEqual([["poll", null]]);
    expect(await revokeKey(s.db, "poll")).toBe(true);
    expect(await revokeKey(s.db, "poll")).toBe(false);
    expect((await get("/feedback-export", `Bearer ${token}`)).statusCode).toBe(401);
    expect((await listKeys(s.db))[0].revokedAt).toBeInstanceOf(Date);
  });
});
