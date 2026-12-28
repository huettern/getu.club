import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { processOutbox, setTransport } from "../src/mail.js";
import { addInvite, addLogin, as, login, setup, ymd, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
const sent: any[] = [];
beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async (m) => void sent.push(m) });
});
beforeEach(keepData(() => s.db));
afterAll(async () => {
  setTransport(null);
  await s.close();
});
const URL = "/api/v1/auth/session";
let n = 0;
const ip = () => ({ "x-forwarded-for": `172.16.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}` });
const post = (payload: object) => s.app.inject({ method: "POST", url: URL, payload: payload as any, headers: ip() });
/** A coach with the dev password, the given username and e-mail (verified or suggested). */
const person = async (username: string | null, email: string | null, verified = false) => (await addLogin(s.db, { name: `P${n++}`, username, email, verified })).id;
const until = (d: string | null) => s.db.query("INSERT INTO platform_setting (key, value) VALUES ('usernameLoginUntil', to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value = to_jsonb($1::text)", [d]);
const tokenOf = (text: string) => text.match(/\/einladung\/([\w-]+)/)![1];

describe("login by e-mail and the username transition", () => {
  it("username works before the deadline while unverified, not after, never with a null deadline", async () => {
    await person("tr1", null);
    expect((await post({ login: "tr1", password: "getu-dev" })).statusCode).toBe(200);
    expect((await post({ login: " TR1 ", password: "getu-dev" })).statusCode).toBe(200);
    await until(ymd(-1));
    expect((await post({ login: "tr1", password: "getu-dev" })).statusCode).toBe(401);
    await until(ymd(0));
    expect((await post({ login: "tr1", password: "getu-dev" })).statusCode).toBe(200);
    await s.db.query("UPDATE platform_setting SET value = 'null'::jsonb WHERE key = 'usernameLoginUntil'");
    expect((await post({ login: "tr1", password: "getu-dev" })).statusCode).toBe(401);
    await until(ymd(42));
  });

  it("a suggested e-mail cannot log in; a verified one does, case-insensitively and trimmed", async () => {
    await person(null, "sug@getu.test");
    expect((await post({ login: "sug@getu.test", password: "getu-dev" })).statusCode).toBe(401);
    await person(null, "ver@getu.test", true);
    const r = await post({ login: " Ver@GeTu.test ", password: "getu-dev" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ email: "ver@getu.test", emailVerified: true, username: null, usernameLoginUntil: ymd(42) });
  });

  it("a verified e-mail ends the username login", async () => {
    await person("tr2", "tr2@getu.test", true);
    expect((await post({ login: "tr2", password: "getu-dev" })).statusCode).toBe(401);
    expect((await post({ login: "tr2@getu.test", password: "getu-dev" })).statusCode).toBe(200);
  });

  it("lockout is keyed by the normalised identifier; the audit actor is that identifier", async () => {
    await person(null, "lock@getu.test", true);
    const max = (await as(s.app, "lea").then((r) => r("GET", "/settings"))).json().maxFailedLogins;
    for (let i = 0; i < max; i++) await post({ login: i % 2 ? " LOCK@getu.test" : "Lock@GeTu.test", password: "x" });
    const r = await post({ login: "lock@getu.test", password: "getu-dev" });
    expect(r.json().code).toBe("login_locked");
    expect((await s.db.query("SELECT login FROM login_attempt WHERE login ILIKE 'lock@%'")).rows).toEqual([{ login: "lock@getu.test" }]);
    // The entry names the locked member, never the tried login.
    expect((await s.db.query("SELECT person_id, detail FROM audit_log WHERE action = 'auth.lockout'")).rows).toContainEqual({ person_id: null, detail: expect.objectContaining({ by: "system", failures: max, personId: expect.any(String) }) });
    expect(JSON.stringify((await s.db.query("SELECT * FROM audit_log WHERE action = 'auth.lockout'")).rows)).not.toContain("lock@");
  });

  it("/me has email, emailVerified and usernameLoginUntil", async () => {
    const me = await (await as(s.app, "marco"))("GET", "/me");
    expect(me.json()).toMatchObject({ name: "Marco", username: "marco", email: "marco@getu.test", emailVerified: true, usernameLoginUntil: ymd(42) });
  });
});

describe("POST /me/email and the verify link", () => {
  const ask = async (id: string, email: string) => {
    const login = (await s.db.query("SELECT a.username FROM person p JOIN account a ON a.id = p.account_id WHERE p.id = $1", [id])).rows[0].username;
    return (await as(s.app, login))("POST", "/me/email", { email });
  };

  it("queues a mail with a single-use link; verifying drops the username, sets a new password and ends the sessions", async () => {
    const id = await person("vf1", null);
    const before = sent.length;
    const r = await ask(id, "  Vf1@GeTu.test ");
    expect(r.statusCode).toBe(202);
    expect(r.body).toBe("");
    expect((await s.db.query("SELECT a.email, a.email_verified_at FROM person p JOIN account a ON a.id = p.account_id WHERE p.id = $1", [id])).rows[0]).toMatchObject({ email: "vf1@getu.test", email_verified_at: null });
    await processOutbox(s.db, s.cfg);
    expect(sent.length).toBe(before + 1);
    const m = sent.at(-1);
    expect(m).toMatchObject({ to: "vf1@getu.test", subject: "Bestätige deine E-Mail-Adresse für GeTu.club" });
    expect(m.text).toContain("http://localhost:8080/einladung/");
    expect((await s.db.query("SELECT text_body FROM mail_outbox WHERE to_addr = 'vf1@getu.test'")).rows[0].text_body).not.toMatch(/einladung\/[\w-]{20}/);
    const audit = (await s.db.query("SELECT detail FROM audit_log WHERE action = 'mail.verify_queued'")).rows.at(-1);
    expect(JSON.stringify(audit)).not.toMatch(/vf1@|einladung/);

    const t = tokenOf(m.text);
    const { cookie } = await login(s.app, "vf1");
    expect(JSON.parse((await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` })).body)).toMatchObject({ purpose: "reset", email: "vf1@getu.test" });
    expect((await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}` })).json().code).toBe("validation"); // whoever opens it has to set a password
    const ok = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: { password: "longenough-pw" } });
    expect(ok.json()).toMatchObject({ username: null, email: "vf1@getu.test", emailVerified: true });
    expect((await s.db.query("SELECT a.username FROM person p JOIN account a ON a.id = p.account_id WHERE p.id = $1", [id])).rows[0].username).toBeNull();
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401); // the old session ends
    expect((await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}` })).json().code).toBe("invite_invalid");
    expect((await post({ login: "vf1", password: "getu-dev" })).statusCode).toBe(401);
    expect((await post({ login: "vf1@getu.test", password: "longenough-pw" })).statusCode).toBe(200);
    expect((await s.db.query("SELECT 1 FROM audit_log WHERE action = 'email.confirmed' AND person_id = $1", [id])).rowCount).toBe(1);
  });

  it("is 429 within 60 s, 409 for a taken address (case variant), 400 for junk", async () => {
    const id = await person("vf2", null);
    expect((await ask(id, "nope")).json().code).toBe("validation");
    expect((await ask(id, "MARCO@getu.test")).json().code).toBe("email_taken");
    expect((await ask(id, "vf2@getu.test")).statusCode).toBe(202);
    const again = await ask(id, "vf2@getu.test");
    expect(again.statusCode).toBe(429);
    expect(again.json()).toMatchObject({ code: "rate_limited" });
    expect(again.json().retryAfter).toBeGreaterThan(0);
  });

  it("a verified person: same address 202 and nothing queued, a different one 400", async () => {
    const before = (await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n;
    const lea = await as(s.app, "lea");
    expect((await lea("POST", "/me/email", { email: "Lea@getu.test" })).statusCode).toBe(202);
    expect((await lea("POST", "/me/email", { email: "other@getu.test" })).json().code).toBe("validation");
    expect((await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n).toBe(before);
  });

  it("with mail off it still answers 202 and queues nothing", async () => {
    const id = await person("vf3", null);
    setTransport(null);
    const before = (await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n;
    expect((await ask(id, "vf3@getu.test")).statusCode).toBe(202);
    expect((await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n).toBe(before);
    setTransport({ sendMail: async (m) => void sent.push(m) });
  });

  it("an expired verify link is 404", async () => {
    const id = await person("vf4", null);
    await ask(id, "vf4@getu.test");
    await processOutbox(s.db, s.cfg);
    const t = tokenOf(sent.at(-1).text);
    await s.db.query("UPDATE invite SET expires_at = now() - interval '1 second' WHERE person_id = $1", [id]);
    expect((await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}` })).statusCode).toBe(404);
  });
});

describe("accepting invites", () => {
  const link = async (id: string, email: string | null = null) => {
    const t = `tok${n++}${"x".repeat(30)}`;
    const { sha256 } = await import("../src/password.js");
    await addInvite(s.db, sha256(t), id, "invite", email);
    return t;
  };
  const accept = (t: string, payload: object = { password: "longenough-pw" }) => s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: payload as any });

  it("setting the password verifies the address, drops the username and ends other sessions", async () => {
    const id = await person("iv1", "iv1@getu.test");
    const { cookie } = await login(s.app, "iv1");
    const t = await link(id);
    expect((await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` })).json()).toMatchObject({ email: "iv1@getu.test", purpose: "invite" });
    const r = await accept(t);
    expect(r.json()).toMatchObject({ email: "iv1@getu.test", emailVerified: true, username: null });
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    expect((await post({ login: "iv1@getu.test", password: "longenough-pw" })).statusCode).toBe(200);
  });

  it("legacy invite with a username only sets the password; without username and e-mail it is invalid", async () => {
    const id = await person("iv2", null);
    expect((await accept(await link(id))).statusCode).toBe(200);
    expect((await post({ login: "iv2", password: "longenough-pw" })).statusCode).toBe(200);
    const none = await person(null, null);
    const t = await link(none);
    expect((await accept(t)).json().code).toBe("invite_invalid");
    expect((await s.db.query("SELECT used_at FROM invite WHERE person_id = $1", [none])).rows[0].used_at).toBeNull();
  });

  it("email_taken at accept is 409 and the link stays usable", async () => {
    const id = await person(null, "iv3@getu.test");
    const t = await link(id);
    await s.db.query("UPDATE account SET email = 'iv3-new@getu.test' WHERE id = (SELECT account_id FROM person WHERE id = $1)", [id]);
    const other = await person(null, null);
    const t2 = await link(id, "iv4@getu.test");
    await s.db.query("UPDATE account SET email = 'iv4@getu.test' WHERE id = (SELECT account_id FROM person WHERE id = $1)", [other]);
    const r = await accept(t2);
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("email_taken");
    expect((await s.db.query("SELECT used_at FROM invite WHERE token_hash IS NOT NULL AND person_id = $1 AND email = 'iv4@getu.test'", [id])).rows[0].used_at).toBeNull();
    expect((await accept(t)).statusCode).toBe(200);
  });
});
