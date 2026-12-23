import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { assertPreloginSecret, DEV_PRELOGIN_SECRET } from "../src/auth.js";
import { setTransport } from "../src/mail.js";
import { deriveAuthKey, getSodium, hashAuthKey, sha256 } from "../src/password.js";
import { DEV_SALT } from "../src/seed.js";
import { addInvite, addLogin, devAuthKey, setup } from "./helpers.js";

// ADR 0020 pull request 2b: login with keys. The server never sees a password; the tests derive keys as a client would (random 32 bytes stand in for `auth_key`).
let s: Awaited<ReturnType<typeof setup>>;
let sodium: Awaited<ReturnType<typeof getSodium>>;
const sent: any[] = [];
beforeAll(async () => {
  s = await setup();
  sodium = await getSodium();
  setTransport({ sendMail: async (m) => void sent.push(m) });
});
afterAll(async () => {
  setTransport(null);
  await s.close();
});

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
let n = 0;
const ip = () => `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
const call = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: object, cookie?: string) =>
  s.app.inject({ method, url: `/api/v2${url}`, payload: payload as any, cookies: cookie ? { getu_session: cookie } : undefined, headers: { "x-forwarded-for": ip() } });
const cookieOf = (r: Awaited<ReturnType<typeof call>>) => r.cookies.find((c) => c.name === "getu_session")?.value;
const prelogin = (email: string) => call("POST", "/auth/prelogin", { email });
const login = (email: string, key: Uint8Array | string) => call("POST", "/auth/session", { login: email, authKey: typeof key === "string" ? key : b64(key) });
const verifier = (key: Uint8Array, o: object = {}) => ({ salt: b64(randomBytes(16)), opsLimit: 3, memLimit: 67108864, authKey: b64(key), ...o });

/** A coach with a verified e-mail whose stored hash is the Argon2id verifier of `key`, or (no key) the legacy scrypt hash. */
async function coach(key?: Uint8Array) {
  const email = `kl${n++}@getu.test`;
  const a = await addLogin(s.db, { name: "Kim Test", email, verified: true });
  if (key) await s.db.query("UPDATE account SET password_hash = $2 WHERE id = $1", [a.accountId, await hashAuthKey(key)]);
  return { ...a, email };
}
/** Waits until a mail to `to` is queued (the reset mail leaves after the 401 has been sent). */
const queued = async (to: string) => {
  for (let i = 0; i < 100; i++) {
    const r = await s.db.query("SELECT count(*)::int AS n FROM mail_outbox WHERE to_addr = $1", [to]);
    if (r.rows[0].n) return r.rows[0].n as number;
    await new Promise((r) => setTimeout(r, 20));
  }
  return 0;
};

describe("POST /auth/prelogin", () => {
  it("answers a known e-mail with its salt and parameters", async () => {
    const r = await prelogin("lea@getu.test");
    expect(r.json()).toEqual({ salt: b64(DEV_SALT), opsLimit: 3, memLimit: 67108864 });
  });

  it("answers an unknown e-mail stable and shaped like a known one, whatever its spelling", async () => {
    const known = (await prelogin("lea@getu.test")).json();
    const a = (await prelogin("nobody@getu.test")).json();
    expect(Object.keys(a).sort()).toEqual(Object.keys(known).sort());
    expect(Buffer.from(a.salt, "base64url")).toHaveLength(16);
    expect(a).toMatchObject({ opsLimit: 3, memLimit: 67108864 });
    expect(a.salt).toBe(b64(sodium.crypto_generichash(16, "nobody@getu.test", s.cfg.preloginSecret)));
    for (const spelled of ["NoBody@GeTu.test", "  nobody@getu.test "]) expect((await prelogin(spelled)).json()).toEqual(a);
    expect((await prelogin("somebody@getu.test")).json().salt).not.toBe(a.salt);
    // a suggested (unverified) address is unknown too
    const sug = await addLogin(s.db, { name: "Sug", email: "kl-sug@getu.test", verified: false });
    expect(sug.id).toBeTruthy();
    expect((await prelogin("kl-sug@getu.test")).json().salt).toBe(b64(sodium.crypto_generichash(16, "kl-sug@getu.test", s.cfg.preloginSecret)));
  });

  it("is 400 for a body without an e-mail and is not a v1 route", async () => {
    expect((await call("POST", "/auth/prelogin", {})).statusCode).toBe(400);
    expect((await s.app.inject({ method: "POST", url: "/api/v1/auth/prelogin", payload: { email: "lea@getu.test" } })).statusCode).toBe(404);
  });
});

describe("POST /auth/session with authKey", () => {
  it("logs in with the right key and refuses a wrong one, a username and an unknown e-mail alike", async () => {
    const ok = await login("marco@getu.test", await devAuthKey());
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ name: "Marco", email: "marco@getu.test", accountId: expect.any(String) });
    expect(cookieOf(ok)).toBeTruthy();
    const refused = [await login("marco@getu.test", randomBytes(32)), await login("marco", await devAuthKey()), await login("nobody@getu.test", randomBytes(32))];
    for (const r of refused) {
      expect(r.statusCode).toBe(401);
      expect(r.json()).toMatchObject({ status: 401, code: "invalid_credentials" });
      expect(cookieOf(r)).toBeUndefined();
    }
  });

  it("is 400 for a key that is not 32 bytes of canonical base64url, and for a password in its place", async () => {
    for (const authKey of [b64(randomBytes(31)), b64(randomBytes(33)), `${b64(randomBytes(32))}=`, "x"]) expect((await login("marco@getu.test", authKey)).statusCode, authKey).toBe(400);
    expect((await call("POST", "/auth/session", { login: "marco@getu.test", password: "getu-dev" })).statusCode).toBe(400);
  });

  it("counts wrong keys for the lockout like wrong passwords", async () => {
    const w = await coach(randomBytes(32));
    let last!: Awaited<ReturnType<typeof login>>;
    for (let i = 0; i < 5; i++) last = await login(w.email, randomBytes(32));
    expect(last.json()).toMatchObject({ status: 429, code: "login_locked" });
  });

  it("answers an account with a scrypt hash 401 invalid_credentials like a wrong key and sends the reset mail", async () => {
    const old = await coach();
    const wrong = await login((await coach(randomBytes(32))).email, randomBytes(32));
    const r = await login(old.email, randomBytes(32));
    expect([r.statusCode, r.json().code, cookieOf(r)]).toEqual([wrong.statusCode, wrong.json().code, undefined]);
    expect(await queued(old.email)).toBe(1);
    expect((await s.db.query("SELECT 1 FROM invite WHERE account_id = $1 AND purpose = 'reset' AND used_at IS NULL", [old.accountId])).rowCount).toBe(1);
    // the same limits as «Passwort vergessen»: a second try right away sends nothing more
    await login(old.email, randomBytes(32));
    await new Promise((r) => setTimeout(r, 200));
    expect(await queued(old.email)).toBe(1);
  });
});

describe("the link upgrades an account", () => {
  it("sets the verifier and salt, deletes the password unlock row only on a reset, and lets the account key be set", async () => {
    const old = await coach();
    const key = randomBytes(32);
    const v = verifier(key);
    await s.db.query("INSERT INTO account_unlock (account_id, method, wrapped) VALUES ($1, 'password', '\\x01'), ($1, 'recovery', '\\x01')", [old.accountId]);
    await addInvite(s.db, sha256(`up-${n}`), old.id, "reset", old.email);
    const r = await call("POST", `/auth/invites/up-${n}`, { password: v });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ email: old.email, accountId: old.accountId });
    const row = (await s.db.query("SELECT password_hash, pw_salt, pw_ops, pw_mem FROM account WHERE id = $1", [old.accountId])).rows[0];
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    expect([b64(row.pw_salt), row.pw_ops, row.pw_mem]).toEqual([v.salt, 3, 67108864]);
    expect((await s.db.query("SELECT method FROM account_unlock WHERE account_id = $1", [old.accountId])).rows).toEqual([{ method: "recovery" }]);
    // prelogin now serves the new salt, the new key logs in and the old password is gone with the scrypt hash
    expect((await prelogin(old.email)).json()).toEqual({ salt: v.salt, opsLimit: 3, memLimit: 67108864 });
    const session = cookieOf(await login(old.email, key))!;
    expect(session).toBeTruthy();
    // PUT /account/key checks currentAuthKey against the new verifier: before the upgrade it was 409 password_upgrade_required
    const x = sodium.crypto_box_keypair();
    const sg = sodium.crypto_sign_keypair();
    const u16 = Buffer.from(old.accountId.replace(/-/g, ""), "hex");
    const sig = sodium.crypto_sign_detached(Buffer.concat([Buffer.from("getu/v1/pk|"), u16, x.publicKey, sg.publicKey]), sg.privateKey);
    const wrapped = Buffer.concat([Buffer.from([1]), randomBytes(72)]);
    const put = await call("PUT", "/account/key", { suite: 1, xPk: b64(x.publicKey), sPk: b64(sg.publicKey), sig: b64(sig), sealAmk: b64(Buffer.concat([Buffer.from([1]), randomBytes(104)])), unlocks: [{ method: "password", methodId: "", wrapped: b64(wrapped) }], currentAuthKey: b64(key) }, session);
    expect(put.statusCode).toBe(200);
  });

  it("keeps the password row for a verify_email link and refuses a bad verifier without consuming the link", async () => {
    const w = await coach(randomBytes(32));
    await s.db.query("INSERT INTO account_unlock (account_id, method, wrapped) VALUES ($1, 'password', '\\x01')", [w.accountId]);
    await addInvite(s.db, sha256(`vf-${n}`), w.id, "verify_email", w.email);
    expect((await call("POST", `/auth/invites/vf-${n}`)).statusCode).toBe(200);
    expect((await s.db.query("SELECT 1 FROM account_unlock WHERE account_id = $1", [w.accountId])).rowCount).toBe(1);
    await addInvite(s.db, sha256(`bad-${n}`), w.id, "reset", w.email);
    const key = randomBytes(32);
    for (const password of [verifier(key, { opsLimit: 2 }), verifier(key, { memLimit: 32 * 1024 * 1024 }), verifier(key, { salt: b64(randomBytes(15)) }), verifier(key, { authKey: b64(randomBytes(31)) }), "a password", undefined])
      expect((await call("POST", `/auth/invites/bad-${n}`, password === undefined ? {} : { password })).statusCode, JSON.stringify(password)).toBe(400);
    expect((await s.db.query("SELECT 1 FROM account_unlock WHERE account_id = $1", [w.accountId])).rowCount).toBe(1);
    expect((await call("POST", `/auth/invites/bad-${n}`, { password: verifier(key) })).statusCode).toBe(200);
    expect((await s.db.query("SELECT 1 FROM account_unlock WHERE account_id = $1", [w.accountId])).rowCount).toBe(0);
  });

  it("is 404 invite_invalid for a link with no e-mail anywhere: the e-mail is the only identifier", async () => {
    const p = (await s.db.query("INSERT INTO person (name, roles, section) VALUES ('Ohne Mail', '{coach}', 'Tu') RETURNING id")).rows[0].id;
    const acc = (await s.db.query("INSERT INTO account (username) VALUES ('ohnemail') RETURNING id")).rows[0].id;
    await s.db.query("UPDATE person SET account_id = $2 WHERE id = $1", [p, acc]);
    await addInvite(s.db, sha256(`nm-${n}`), p, "invite", null);
    expect((await call("POST", `/auth/invites/nm-${n}`, { password: verifier(randomBytes(32)) })).json()).toMatchObject({ status: 404, code: "invite_invalid" });
  });
});

describe("privacy gate", () => {
  it("answers 403 privacy_acceptance_required while the version is set and not accepted, except for the open routes", async () => {
    const cookie = cookieOf(await login("lea@getu.test", await devAuthKey()))!;
    expect((await call("GET", "/people", undefined, cookie)).statusCode).toBe(200); // nothing is enforced while the setting is unset
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('privacyVersion', to_jsonb('2026-12'::text))");
    try {
      expect((await call("GET", "/people", undefined, cookie)).json()).toMatchObject({ status: 403, code: "privacy_acceptance_required" });
      expect((await call("GET", "/me/clubs", undefined, cookie)).statusCode).toBe(403);
      for (const url of ["/me", "/me/privacy", "/auth/sessions"]) expect((await call("GET", url, undefined, cookie)).statusCode, url).not.toBe(403);
      expect((await s.app.inject({ method: "GET", url: "/api/v1/people", cookies: { getu_session: cookie } })).statusCode).toBe(200); // v1 has no gate
      expect((await call("PUT", "/me/privacy", { version: "2026-12" }, cookie)).statusCode).toBe(204);
      expect((await call("GET", "/people", undefined, cookie)).statusCode).toBe(200);
    } finally {
      await s.db.query("DELETE FROM platform_setting WHERE key = 'privacyVersion'");
      await s.db.query("DELETE FROM privacy_acceptance");
    }
  });
});

describe("logs", () => {
  it("prelogin and login write no e-mail or authKey", async () => {
    const written: string[] = [];
    // pino's destination writes to fd 1 with fs.write or fs.writeSync
    const spies = [vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, data: any) => (written.push(String(data)), String(data).length)) as any), vi.spyOn(fs, "write").mockImplementation(((fd: number, data: any, ...rest: any[]) => (written.push(String(data)), rest.at(-1)(null, String(data).length))) as any)];
    const app = buildApp(s.appDb, { ...s.cfg, appEnv: "dev" });
    await app.ready();
    const key = b64(randomBytes(32));
    const email = "secret.person@getu.test";
    for (const [url, payload] of [["/api/v2/auth/prelogin", { email }], ["/api/v2/auth/session", { login: email, authKey: key }], ["/api/v2/auth/session", { login: "marco@getu.test", authKey: key }]] as const)
      expect((await app.inject({ method: "POST", url, payload, headers: { "x-forwarded-for": ip() } })).statusCode).toBeLessThan(500);
    await app.close();
    for (const sp of spies) sp.mockRestore();
    const log = written.join("");
    expect(log).toContain("/api/v2/auth/prelogin"); // the logger was on and caught the requests
    expect(log).not.toContain("secret.person");
    expect(log).not.toContain("marco@getu.test");
    expect(log).not.toContain(key);
  });
});

describe("account of several clubs", () => {
  it("refuses a club admin's e-mail change with 409 account_shared, and allows it for an account of this club only", async () => {
    const cookie = cookieOf(await login("lea@getu.test", await devAuthKey()))!;
    const shared = await coach();
    const b = (await s.db.query("INSERT INTO club (slug, name) VALUES ('kl-b', 'B') RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Kim in B', $2, '{coach}', 'Tu')", [b, shared.accountId]);
    const refused = await call("PATCH", `/people/${shared.id}`, { email: "neu-shared@getu.test" }, cookie);
    expect(refused.json()).toMatchObject({ status: 409, code: "account_shared" });
    expect((await s.db.query("SELECT email FROM account WHERE id = $1", [shared.accountId])).rows[0].email).toBe(shared.email);
    expect((await call("PATCH", `/people/${shared.id}`, { email: shared.email.toUpperCase() }, cookie)).statusCode).toBe(200); // the same address is no change
    const alone = await coach();
    expect((await call("PATCH", `/people/${alone.id}`, { email: "neu-alone@getu.test" }, cookie)).statusCode).toBe(200);
  });
});

describe("deriveAuthKey", () => {
  it("matches the password derivation vectors, NFC, NFD and compatibility characters included", async () => {
    const v = JSON.parse(readFileSync(new URL("../../../crypto/vectors/v1/keys.json", import.meta.url), "utf8")).password_derivation;
    expect(v.length).toBeGreaterThan(2);
    for (const e of v) expect(Buffer.from(await deriveAuthKey(e.password, Buffer.from(e.pw_salt, "hex"))).toString("hex"), e.name).toBe(e.auth_key);
  });
});

describe("assertPreloginSecret", () => {
  it("refuses a secret that is too short or too long, the placeholder, and the dev value in prod", () => {
    const ok = "x".repeat(32);
    expect(() => assertPreloginSecret({ appEnv: "prod", preloginSecret: ok })).not.toThrow();
    expect(() => assertPreloginSecret({ appEnv: "dev", preloginSecret: DEV_PRELOGIN_SECRET })).not.toThrow();
    for (const secret of ["", "x".repeat(15), "x".repeat(65), "change-me-to-a-long-random-string"]) expect(() => assertPreloginSecret({ appEnv: "prod", preloginSecret: secret }), secret).toThrow(/PRELOGIN_SECRET/);
    expect(() => assertPreloginSecret({ appEnv: "prod", preloginSecret: DEV_PRELOGIN_SECRET })).toThrow(/development/);
  });
});
