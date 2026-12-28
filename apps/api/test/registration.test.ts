import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { purgeRegistrations } from "../src/auth.js";
import { withClub, withPlatform } from "../src/db.js";
import { processOutbox, purgeMail, queueMail, setTransport } from "../src/mail.js";
import { sha256 } from "../src/password.js";
import { as, devAuthKey, NOW, settled, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
const sent: { to: string; subject: string; text: string }[] = [];
let n = 0;
const ip = () => `192.0.${Math.floor(++n / 250)}.${n % 250}`;
const call = (method: "GET" | "POST", url: string, payload?: object, headers: Record<string, string> = {}) =>
  s.app.inject({ method, url: `/api/v2${url}`, payload, headers: { "x-forwarded-for": ip(), ...headers } });
const start = (email: string) => call("POST", "/auth/registrations", { email });
const set = (values: Record<string, unknown>) =>
  s.db.query("INSERT INTO platform_setting (key, value) SELECT key, value FROM jsonb_each($1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(values)]);
const open = () => set({ registrationEnabled: true, privacyVersion: "p1", clubTermsVersion: "t1" });
const mails = async (to: string) => (await s.db.query("SELECT kind, text_body AS text, club_id FROM mail_outbox WHERE to_addr = $1 ORDER BY id", [to])).rows;
const rows = async (email: string) => (await s.db.query("SELECT count(*)::int AS n FROM registration WHERE email = $1", [email])).rows[0].n as number;
/** Moves the rows of an address back in time, relative to the fixed clock. */
const age = (email: string, ms: number) => s.db.query("UPDATE registration SET created_at = $2 WHERE email = $1", [email, new Date(+NOW - ms)]);
/** Asks for a link and returns its token. */
const link = async (email: string) => {
  const before = (await mails(email)).length;
  expect((await start(email)).statusCode).toBe(202);
  await settled(s.appDb);
  const all = await mails(email);
  expect(all.length).toBe(before + 1);
  return /\/registrieren\/([\w-]+)/.exec(all[all.length - 1].text)![1];
};
const form = async (slug: string, over: object = {}) => ({
  password: { salt: Buffer.alloc(16, 1).toString("base64url"), opsLimit: 3, memLimit: 67108864, authKey: await devAuthKey() },
  firstName: "Nora", lastName: "Neu", clubName: "TV Neudorf", clubSlug: slug, privacyVersion: "p1", clubTermsVersion: "t1", ...over,
});

beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async (m) => void sent.push(m) });
  lea = await as(s.app, "lea", "v2");
});
beforeEach(keepData(() => s.db));
afterAll(async () => {
  setTransport(null);
  await s.close();
});

describe("registration is closed by default", () => {
  const registrationEnabled = async () => (await call("GET", "/public/login-page")).json().registrationEnabled;

  it("answers 403 on all three routes and opens only with the switch, both versions and mail", async () => {
    for (const r of [await start("a@example.test"), await call("GET", "/auth/registrations/x"), await call("POST", "/auth/registrations/x", await form("x-club"))])
      expect([r.statusCode, r.json().code]).toEqual([403, "registration_closed"]);
    expect(await registrationEnabled()).toBe(false);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/public/login-page" })).json()).not.toHaveProperty("registrationEnabled");
    expect((await lea("GET", "/platform/settings")).json()).toMatchObject({ registrationEnabled: false, clubTermsVersion: null });

    for (const missing of [{ registrationEnabled: false }, { privacyVersion: null }, { clubTermsVersion: null }]) {
      await open();
      await set(missing);
      expect(await registrationEnabled(), JSON.stringify(missing)).toBe(false);
    }
    await open();
    setTransport(null);
    expect(await registrationEnabled()).toBe(false);
    setTransport({ sendMail: async (m) => void sent.push(m) });
    expect(await registrationEnabled()).toBe(true);
    await set({ privacyVersion: null });
    expect((await lea("PATCH", "/platform/settings", { registrationEnabled: true, clubTermsVersion: "t1" })).json()).toMatchObject({ registrationEnabled: true, clubTermsVersion: "t1" });
    await open();
  });
});

describe("asking for a link", () => {
  beforeEach(open);

  it("answers known and unknown addresses alike; only the unknown one gets a link", async () => {
    const [a, b] = [await start("LEA@getu.test"), await start("fremd@example.test")];
    expect([a.statusCode, a.body]).toEqual([b.statusCode, b.body]);
    expect(a.statusCode).toBe(202);
    await settled(s.appDb);
    expect([(await mails("lea@getu.test")).length, (await mails("fremd@example.test")).length]).toEqual([1, 1]);
    expect([await rows("lea@getu.test"), await rows("fremd@example.test")]).toEqual([1, 1]);
    const [known] = await mails("lea@getu.test");
    expect(known.kind).toBe("registration_known");
    expect(known.text).toContain("/passwort-vergessen");
    expect(known.text).not.toContain("/registrieren/");
    expect((await mails("fremd@example.test"))[0]).toMatchObject({ kind: "registration", club_id: null });
  });

  it("sends one mail per 60 seconds and five per hour to an address, silently", async () => {
    const email = "oft@example.test";
    await link(email);
    expect((await start(email)).statusCode).toBe(202);
    expect([await rows(email), (await mails(email)).length]).toEqual([1, 1]);
    for (let i = 0; i < 4; i++) {
      await age(email, 120_000);
      await link(email);
    }
    await age(email, 120_000);
    expect((await start(email)).statusCode).toBe(202);
    expect([await rows(email), (await mails(email)).length]).toEqual([5, 5]);
    await age(email, 3_600_000);
    await link(email);
  });

  it("answers 429 to everybody after 60 requests of the platform in an hour", async () => {
    await s.db.query("DELETE FROM registration");
    await s.db.query("INSERT INTO registration (token_hash, email, created_at) SELECT 'bulk' || i, 'bulk' || i || '@example.test', $1 FROM generate_series(1, 60) i", [new Date(+NOW - 600_000)]);
    for (const email of ["neu@example.test", "lea@getu.test"]) {
      const r = await start(email);
      expect([r.statusCode, r.json().code, r.json().retryAfter]).toEqual([429, "rate_limited", 3000]);
    }
    await s.db.query("DELETE FROM registration");
  });

  it("limits requests per client IP", async () => {
    const from = { "x-forwarded-for": "198.51.100.7" };
    for (let i = 0; i < 30; i++) expect((await call("POST", "/auth/registrations", { email: "ip@example.test" }, from)).statusCode).toBe(202);
    for (const r of [await call("POST", "/auth/registrations", { email: "ip@example.test" }, from), await call("POST", "/auth/registrations/x", await form("x-club"), from)])
      expect([r.statusCode, r.json().code]).toEqual([429, "rate_limited"]);
  });
});

describe("the link", () => {
  beforeEach(open);

  it("creates account, acceptances, club and session once, without any mail or invite", async () => {
    const email = "nora@example.test";
    const t = await link(email);
    expect((await call("GET", `/auth/registrations/${t}`)).json()).toEqual({ email, expiresAt: new Date(+NOW + 86400_000).toISOString(), passwordMinLength: 10, privacyVersion: "p1", clubTermsVersion: "t1" });
    const count = async () => (await s.db.query("SELECT (SELECT count(*) FROM mail_outbox)::int AS mails, (SELECT count(*) FROM invite)::int AS invites")).rows[0];
    const before = await count();
    const r = await call("POST", `/auth/registrations/${t}`, await form("tv-neudorf"), { "x-client": "web/1" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ email, emailVerified: true, roles: ["coach", "head_coach", "club_admin"], club: { slug: "tv-neudorf", name: "TV Neudorf", status: "active" } });
    expect(await count()).toEqual(before);
    const cookie = { getu_session: r.cookies.find((c) => c.name === "getu_session")!.value };
    const me = await s.app.inject({ method: "GET", url: "/api/v2/people", cookies: cookie });
    expect(me.json()).toHaveLength(1);
    const club = (await s.db.query("SELECT c.features, c.terms_version, c.terms_accepted_at, c.terms_accepted_by = a.id AS mine FROM club c, account a WHERE c.slug = 'tv-neudorf' AND a.email = $1", [email])).rows[0];
    expect(club).toEqual({ features: ["trainingsplan", "attendance", "elements", "lists"], terms_version: "t1", terms_accepted_at: NOW, mine: true });
    expect((await s.db.query("SELECT version, channel FROM privacy_acceptance p JOIN account a ON a.id = p.account_id WHERE a.email = $1", [email])).rows).toEqual([{ version: "p1", channel: "web" }]);
    expect((await s.db.query("SELECT actor, account_id, text FROM platform_audit WHERE action = 'club.create'")).rows).toEqual([{ actor: "Registrierung", account_id: null, text: "Verein «TV Neudorf» angelegt" }]);
    expect(await rows(email)).toBe(0);
    for (const again of [await call("GET", `/auth/registrations/${t}`), await call("POST", `/auth/registrations/${t}`, await form("tv-neudorf2"))])
      expect([again.statusCode, again.json().code]).toEqual([404, "invite_invalid"]);
    const login = await call("POST", "/auth/session", { login: email, authKey: await devAuthKey() });
    expect(login.statusCode).toBe(200);
  });

  it("works for 24 hours", async () => {
    const email = "spaet@example.test";
    const t = await link(email);
    await age(email, 86400_000);
    for (const r of [await call("GET", `/auth/registrations/${t}`), await call("POST", `/auth/registrations/${t}`, await form("spaet"))]) expect(r.json().code).toBe("invite_invalid");
    await age(email, 86400_000 - 1000);
    expect((await call("GET", `/auth/registrations/${t}`)).statusCode).toBe(200);
  });

  it("stays usable after each 409, and stops while registration is closed", async () => {
    const email = "konflikt@example.test";
    const t = await link(email);
    const post = async (over: object = {}) => {
      const r = await call("POST", `/auth/registrations/${t}`, await form("konflikt", over));
      return r.statusCode === 200 ? "ok" : r.json().code;
    };
    const taken = (await s.db.query("SELECT slug FROM club WHERE id = $1", [s.clubId])).rows[0].slug;
    expect(await post({ clubSlug: taken })).toBe("slug_taken");
    expect(await post({ privacyVersion: "p0" })).toBe("privacy_version_stale");
    expect(await post({ clubTermsVersion: "t0" })).toBe("privacy_version_stale");
    await s.db.query("INSERT INTO account (email) VALUES ($1)", [email]);
    expect(await post()).toBe("email_taken");
    await s.db.query("DELETE FROM account WHERE email = $1", [email]);
    await set({ registrationEnabled: false });
    expect(await post()).toBe("registration_closed");
    await open();
    expect((await s.db.query("SELECT 1 FROM account WHERE email = $1", [email])).rowCount).toBe(0);
    expect(await post()).toBe("ok");
  });

  it("is deleted by the hourly job once it no longer counts", async () => {
    await s.db.query("DELETE FROM registration");
    await s.db.query("INSERT INTO registration (token_hash, email, created_at) VALUES ($1, 'alt@example.test', $2), ($3, 'jung@example.test', $4)", [sha256("a"), new Date(+NOW - 86400_000), sha256("b"), new Date(+NOW - 3600_000)]);
    expect(await purgeRegistrations(s.db, NOW)).toBe(1);
    expect(await rows("jung@example.test")).toBe(1);
  });
});

describe("mails without a club", () => {
  it("are invisible and unwritable inside a club, are sent, and are purged", async () => {
    await s.db.query("DELETE FROM mail_outbox");
    const mail = { kind: "registration", to: "ohne@example.test", subject: "s", text: "t", html: "h" };
    await withPlatform(s.appDb, (c) => queueMail(c, mail));
    const count = (c: { query: (q: string) => Promise<{ rows: { n: number }[] }> }) => c.query("SELECT count(*)::int AS n FROM mail_outbox").then((r) => r.rows[0].n);
    expect(await withClub(s.appDb, s.clubId, count)).toBe(0);
    expect(await withPlatform(s.appDb, count)).toBe(1);
    await expect(withClub(s.appDb, s.clubId, (c) => c.query("INSERT INTO mail_outbox (club_id, kind, to_addr, subject, text_body, html_body) VALUES (NULL, 'x', 'x@example.test', 's', 't', 'h')"))).rejects.toThrow(/row-level security/);
    sent.length = 0;
    await processOutbox(s.appDb, s.cfg);
    expect(sent.map((m) => m.to)).toEqual(["ohne@example.test"]);
    await purgeMail(s.db, new Date("2100-01-01"));
    expect((await s.db.query("SELECT 1 FROM mail_outbox")).rowCount).toBe(0);
  });
});
