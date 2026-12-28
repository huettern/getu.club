import sodium from "libsodium-wrappers-sumo";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { createKey } from "../src/feedback-key-cli.js";
import { sealStoredFeedback } from "../src/feedback.js";
import { processOutbox, setTransport } from "../src/mail.js";
import { addLogin, as, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
const sent: any[] = [];
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(async () => {
  setTransport(null);
  await s.close();
});
// The mail transport lives outside the database.
beforeEach(() => setTransport(null));

const client = { version: "abc1234", userAgent: "Mozilla/5.0 (iPhone)", viewportWidth: 390 };
const ok = { kind: "bug", text: "Die Anwesenheit speichert nicht.", page: { path: "/anwesenheit?date=2026-11-16", title: "Anwesenheit" }, client };
const outbox = async () => (await s.db.query("SELECT * FROM mail_outbox WHERE kind = 'feedback' ORDER BY id")).rows;
const count = async () => (await s.db.query("SELECT count(*)::int AS n FROM feedback")).rows[0].n;
const hook = (to: string) => s.db.query("INSERT INTO platform_setting (key, value) VALUES ('webmasterEmail', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(to)]);

describe("storing", () => {
  beforeEach(() => hook("webmaster@getu.test"));

  it("stores with mail off and still answers 201", async () => {
    const r = await (await as(s.app, "marco"))("POST", "/feedback", ok);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ kind: "bug", text: ok.text, page: ok.page, client, status: "new", person: { name: expect.any(String) } });
    expect(await outbox()).toHaveLength(0);
  });

  it("stores when the transport fails; the failure never touches the stored row", async () => {
    setTransport({ sendMail: async () => { throw new Error("connect ECONNREFUSED"); } });
    const n = await count();
    expect((await (await as(s.app, "marco"))("POST", "/feedback", { ...ok, text: "  mit Leerraum  " })).statusCode).toBe(201);
    await processOutbox(s.db, s.cfg);
    expect(await count()).toBe(n + 1);
    expect((await s.db.query("SELECT text FROM feedback ORDER BY at DESC LIMIT 1")).rows[0].text).toBe("mit Leerraum");
    expect((await outbox())[0].status).toBe("pending"); // retry scheduled, not lost
  });

  it("mails the webmaster with Reply-To for a verified sender, none otherwise; no message and no sender name, html escapes the page title", async () => {
    setTransport({ sendMail: async (m) => void sent.push(m) });
    await s.db.query("DELETE FROM mail_outbox");
    await (await as(s.app, "marco"))("POST", "/feedback", { ...ok, text: "Geheime Nachricht", page: { path: "/anwesenheit", title: "<script>" } });
    await (await as(s.app, "umsteiger"))("POST", "/feedback", { kind: "idea", text: "Ohne Seite bitte", client });
    await processOutbox(s.db, s.cfg);
    const [a, u] = sent.slice(-2);
    expect(a).toMatchObject({ to: "webmaster@getu.test", replyTo: "marco@getu.test", subject: "[GeTu.club Feedback] Fehler · <script>" });
    expect(a.text).toContain("Neues Feedback (Fehler, <script>) – lesen auf der Plattform-Seite Feedback");
    for (const body of [a.text, a.html]) expect(body).not.toMatch(/Geheime Nachricht|Marco|marco@/);
    expect(a.text).toContain("http://localhost:8080/anwesenheit"); // redact() leaves an ordinary path alone
    expect(a.html).toContain("&#60;script&#62;");
    expect(a.html).not.toContain("<script>");
    expect(a.from).toBe('"GeTu.club · TV Musterdorf" <noreply@getu.test>');
    expect(a.html).toContain('<img src="cid:email-header" width="600" height="120" alt="GeTu.club">');
    expect(a.html).toContain("Gesendet von GeTu.club für TV Musterdorf.");
    expect(u.replyTo).toBeUndefined();
    expect(u.subject).toBe("[GeTu.club Feedback] Verbesserung · ohne Seite");
    const rows = await outbox();
    expect(rows[0].text_body).not.toContain("Geheime Nachricht");
    expect(rows[0].text_body).toContain("/anwesenheit");
  });

  it("an empty webmasterEmail stores only", async () => {
    await hook("");
    await s.db.query("DELETE FROM mail_outbox");
    expect((await (await as(s.app, "marco"))("POST", "/feedback", ok)).statusCode).toBe(201);
    expect(await outbox()).toHaveLength(0);
    await hook("webmaster@getu.test");
  });
});

describe("validation", () => {
  it("rejects a page path that is not a relative app path, and stores nothing", async () => {
    const r = await as(s.app, "marco");
    const n = await count();
    for (const path of ["https://evil.example/x", "//evil.example", "javascript:alert(1)", "/a:b", "anwesenheit", "/\\evil", "/a\nb", "/" + "x".repeat(500)])
      expect((await r("POST", "/feedback", { ...ok, page: { path, title: "t" } })).statusCode, path).toBe(400);
    expect(await count()).toBe(n);
  });

  it("rejects text too short, too long, blank after trim, unknown kind and extra fields", async () => {
    const r = await as(s.app, "marco");
    for (const b of [{ ...ok, text: "abcd" }, { ...ok, text: "x".repeat(5001) }, { ...ok, text: "   ab   " }, { ...ok, kind: "praise" }, { ...ok, extra: 1 }, { ...ok, client: { ...client, viewportWidth: -1 } }])
      expect((await r("POST", "/feedback", b)).statusCode).toBe(400);
  });
});

describe("access", () => {
  it("needs a login to post; only admins list and patch", async () => {
    expect((await s.app.inject({ method: "POST", url: "/api/v1/feedback", payload: ok })).statusCode).toBe(401);
    const coach = await as(s.app, "marco");
    const id = (await coach("POST", "/feedback", ok)).json().id;
    expect((await coach("GET", "/feedback")).statusCode).toBe(403);
    expect((await coach("PATCH", `/feedback/${id}`, { status: "done" })).statusCode).toBe(403);
  });

  it("lists newest first with a status filter and marks done and new again", async () => {
    const admin = await as(s.app, "lea");
    const mine = (await admin("POST", "/feedback", { ...ok, text: "Ganz neu und zuletzt" })).json();
    const all = (await admin("GET", "/feedback")).json();
    expect(all[0].id).toBe(mine.id);
    expect((await admin("PATCH", `/feedback/${mine.id}`, { status: "done" })).json().status).toBe("done");
    expect((await admin("GET", "/feedback?status=done")).json().map((f: any) => f.id)).toEqual([mine.id]);
    expect((await admin("GET", "/feedback?status=new")).json().some((f: any) => f.id === mine.id)).toBe(false);
    expect((await admin("PATCH", `/feedback/${mine.id}`, { status: "new" })).json().status).toBe("new");
    expect((await admin("GET", "/feedback?status=open")).statusCode).toBe(400);
    expect((await admin("PATCH", "/feedback/00000000-0000-0000-0000-000000000000", { status: "done" })).statusCode).toBe(404);
    expect((await admin("PATCH", "/feedback/nope", { status: "done" })).statusCode).toBe(404);
    expect((await admin("PATCH", `/feedback/${mine.id}`, { status: "x" })).statusCode).toBe(400);
  });

  it("person is null after the sender is deleted", async () => {
    await addLogin(s.db, { name: "Gast", username: "gast" });
    const id = (await (await as(s.app, "gast"))("POST", "/feedback", ok)).json().id;
    const admin = await as(s.app, "lea");
    const pid = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'gast'")).rows[0].id;
    expect((await admin("DELETE", `/people/${pid}`)).statusCode).toBe(204);
    expect((await admin("GET", "/feedback")).json().find((f: any) => f.id === id).person).toBeNull();
  });
});

describe("rate limit", () => {
  it("allows 10 per person per hour, the 11th is 429 with retryAfter", async () => {
    await addLogin(s.db, { name: "Viel", username: "viel" });
    const r = await as(s.app, "viel");
    const was = s.cfg.appEnv;
    s.cfg.appEnv = "prod"; // the limit is 100 outside prod
    try {
      for (let i = 0; i < 10; i++) expect((await r("POST", "/feedback", ok)).statusCode).toBe(201);
      const x = await r("POST", "/feedback", ok);
      expect(x.statusCode).toBe(429);
      expect(x.json()).toMatchObject({ code: "rate_limited" });
      expect(Number(x.headers["retry-after"])).toBeGreaterThan(3500);
    } finally {
      s.cfg.appEnv = was;
    }
  });
});

describe("screenshot", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)]);
  const shot = (type: string, b: Buffer) => ({ ...ok, screenshot: { type, data: b.toString("base64") } });

  it("stores jpeg and png, serves the bytes with safe headers to an admin, and the list never carries them", async () => {
    const coach = await as(s.app, "marco"), admin = await as(s.app, "lea");
    for (const [type, b] of [["image/jpeg", jpeg], ["image/png", png]] as const) {
      const c = await coach("POST", "/feedback", shot(type, b));
      expect(c.statusCode).toBe(201);
      expect(c.json().hasScreenshot).toBe(true);
      expect(c.json().screenshot).toBeUndefined();
      const g = await admin("GET", `/feedback/${c.json().id}/screenshot`);
      expect(g.statusCode).toBe(200);
      expect(g.headers["content-type"]).toBe(type);
      expect(g.headers["content-security-policy"]).toBe("default-src 'none'");
      expect(g.headers["x-content-type-options"]).toBe("nosniff");
      expect(g.rawPayload.equals(b)).toBe(true);
      expect((await coach("GET", `/feedback/${c.json().id}/screenshot`)).statusCode).toBe(403);
    }
    const list = (await admin("GET", "/feedback")).json();
    expect(list.slice(0, 2).every((f: any) => f.hasScreenshot && !("screenshot" in f))).toBe(true);
  });

  it("404 without an image; hasScreenshot false", async () => {
    const admin = await as(s.app, "lea");
    const f = (await admin("POST", "/feedback", ok)).json();
    expect(f.hasScreenshot).toBe(false);
    expect((await admin("GET", `/feedback/${f.id}/screenshot`)).statusCode).toBe(404);
    expect((await admin("GET", "/feedback/nope/screenshot")).statusCode).toBe(404);
  });

  it("refuses other types, bad base64, a type/magic mismatch and more than 1 MiB, and stores nothing", async () => {
    const r = await as(s.app, "marco");
    const n = await count();
    const big = Buffer.concat([jpeg, Buffer.alloc(1024 * 1024)]);
    for (const b of [
      shot("image/gif", jpeg), shot("image/png", jpeg), shot("image/jpeg", png), shot("image/jpeg", big),
      { ...ok, screenshot: { type: "image/jpeg", data: "!!not base64!!" } },
      { ...ok, screenshot: { type: "image/jpeg", data: jpeg.toString("base64").slice(1) } },
      { ...ok, screenshot: { type: "image/jpeg", data: "" } },
      { ...ok, screenshot: { type: "image/jpeg" } },
    ]) expect((await r("POST", "/feedback", b)).statusCode).toBe(400);
    expect(await count()).toBe(n);
  });

  it("the webmaster mail says «mit Bildschirmfoto» and does not attach it", async () => {
    await hook("webmaster@getu.test");
    setTransport({ sendMail: async (m) => void sent.push(m) });
    await s.db.query("DELETE FROM mail_outbox");
    await (await as(s.app, "marco"))("POST", "/feedback", shot("image/png", png));
    await processOutbox(s.db, s.cfg);
    const m = sent[sent.length - 1];
    expect(m.text).toContain("mit Bildschirmfoto");
    expect(m.attachments.map((a: any) => a.cid)).toEqual(["email-header"]); // the header image only, never the screenshot
  });
});

describe("sealed (FEEDBACK_PK)", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
  const plainRows = async () => (await s.db.query("SELECT count(*)::int AS n FROM feedback WHERE text IS NOT NULL OR screenshot IS NOT NULL")).rows[0].n;
  let keys: { publicKey: Uint8Array; privateKey: Uint8Array };
  let pk = "";
  const box = (plain: Buffer) => Buffer.concat([Buffer.from([1]), sodium.crypto_box_seal(plain, keys.publicKey)]);
  const open = (b: Buffer) => {
    expect(b[0]).toBe(1);
    return Buffer.from(sodium.crypto_box_seal_open(b.subarray(1), keys.publicKey, keys.privateKey));
  };
  const row = async (id: string) => (await s.db.query("SELECT * FROM feedback WHERE id = $1", [id])).rows[0];

  beforeEach(() => void (s.cfg.feedbackPk = undefined));
  beforeAll(async () => {
    await sodium.ready;
    keys = sodium.crypto_box_keypair();
    pk = Buffer.from(keys.publicKey).toString("hex");
  });
  afterAll(() => void (s.cfg.feedbackPk = undefined));

  it("the start-up step seals stored rows once and refuses a malformed key", async () => {
    const marco = await as(s.app, "marco");
    const id = (await marco("POST", "/feedback", { ...ok, text: "Vor dem Schlüssel", screenshot: { type: "image/png", data: png.toString("base64") } })).json().id;
    const n = await plainRows();
    await expect(sealStoredFeedback(s.db, "abc")).rejects.toThrow("FEEDBACK_PK");
    expect(await plainRows()).toBe(n);
    expect(await sealStoredFeedback(s.db, pk)).toBe(n);
    expect(await plainRows()).toBe(0);
    const r = await row(id);
    expect(open(r.text_sealed).toString()).toBe("Vor dem Schlüssel");
    expect(open(r.screenshot_sealed).equals(png)).toBe(true);
    expect(await sealStoredFeedback(s.db, pk)).toBe(0);
    expect((await row(id)).text_sealed.equals(r.text_sealed)).toBe(true);
  });

  it("seals what a v1 or v2 client sends in clear; neither list carries the message", async () => {
    s.cfg.feedbackPk = pk;
    const admin = await as(s.app, "lea", "v2");
    for (const version of ["v1", "v2"] as const) {
      const r = await (await as(s.app, "marco", version))("POST", "/feedback", { ...ok, text: "  Alter Client  ", screenshot: { type: "image/png", data: png.toString("base64") } });
      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({ text: "", hasScreenshot: true });
      expect("textSealed" in r.json()).toBe(version === "v2");
      const stored = await row(r.json().id);
      expect([stored.text, stored.screenshot, stored.screenshot_type]).toEqual([null, null, "image/png"]);
      expect(open(stored.text_sealed).toString()).toBe("Alter Client");
      expect(open(stored.screenshot_sealed).equals(png)).toBe(true);
      expect((await admin("GET", `/feedback/${r.json().id}/screenshot`)).statusCode).toBe(404);
    }
    expect(await plainRows()).toBe(0);
    const list = (await admin("GET", "/feedback")).json();
    expect(list.every((f: any) => f.text === "" && f.textSealed)).toBe(true);
    expect(JSON.stringify(list)).not.toContain("Alter Client");
    expect((await (await as(s.app, "lea"))("GET", "/feedback")).json()[0]).not.toHaveProperty("textSealed");
  });

  it("stores a client's sealed boxes as sent and serves the screenshot box to the export key", async () => {
    const marco = await as(s.app, "marco", "v2");
    const [t, shot] = [box(Buffer.from("Neu")), box(png)];
    const r = await marco("POST", "/feedback", { kind: "idea", client, textSealed: t.toString("base64url"), screenshotSealed: { type: "image/png", data: shot.toString("base64url") } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ text: "", textSealed: t.toString("base64url"), hasScreenshot: true });
    expect((await row(r.json().id)).screenshot_sealed.equals(shot)).toBe(true);
    const headers = { authorization: `Bearer ${await createKey(s.db, "test")}` };
    const list = (await s.app.inject({ method: "GET", url: "/api/v2/feedback-export", headers })).json();
    expect(list.find((f: any) => f.id === r.json().id)).toMatchObject({ textSealed: t.toString("base64url"), clubId: s.clubId });
    const img = await s.app.inject({ method: "GET", url: `/api/v2/feedback-export/${r.json().id}/screenshot?clubId=${s.clubId}`, headers });
    expect(img.headers["content-type"]).toBe("application/octet-stream");
    expect(img.rawPayload.equals(shot)).toBe(true);
  });

  it("needs exactly one of text and textSealed, a suite byte 1 box of legal length, and v1 knows no sealed field", async () => {
    const marco = await as(s.app, "marco", "v2");
    const n = await count();
    const textSealed = box(Buffer.from("x")).toString("base64url");
    const data = box(png).toString("base64url");
    const base = { kind: "bug", client };
    for (const b of [
      base, { ...ok, textSealed },
      { ...ok, screenshot: { type: "image/png", data: png.toString("base64") }, screenshotSealed: { type: "image/png", data } },
      { ...base, textSealed: Buffer.concat([Buffer.from([2]), Buffer.alloc(60)]).toString("base64url") },
      { ...base, textSealed: Buffer.concat([Buffer.from([1]), Buffer.alloc(48)]).toString("base64url") },
      { ...base, textSealed: Buffer.concat([Buffer.from([1]), Buffer.alloc(20_050)]).toString("base64url") },
      { ...base, textSealed, screenshotSealed: { type: "image/png", data: Buffer.concat([Buffer.from([1]), Buffer.alloc(1024 * 1024 + 49)]).toString("base64url") } },
      { ...base, textSealed, screenshotSealed: { type: "image/gif", data } },
    ]) expect((await marco("POST", "/feedback", b)).statusCode).toBe(400);
    expect((await (await as(s.app, "marco"))("POST", "/feedback", { ...base, textSealed })).statusCode).toBe(400);
    expect(await count()).toBe(n);
  });
});
