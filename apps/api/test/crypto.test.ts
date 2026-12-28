import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withClub } from "../src/db.js";
import { DEV_SALT } from "../src/seed.js";
import { getSodium, hashAuthKey, sha256 } from "../src/password.js";
import { addLogin, as, setup } from "./helpers.js";

// ADR 0020 pull request 2a: keys. Real keys are made in the test; the roster and wrap signatures of crypto/vectors/v1/keys.json prove the formulas against the generator.
type Sodium = Awaited<ReturnType<typeof getSodium>>;
let s: Awaited<ReturnType<typeof setup>>;
let sodium: Sodium;
let HASH: string; // Argon2id verifier of AUTH, shared by every account of the test (one hash costs about 100 ms)
const AUTH = randomBytes(32);
const vectors = JSON.parse(readFileSync(new URL("../../../crypto/vectors/v1/keys.json", import.meta.url), "utf8"));

beforeAll(async () => {
  s = await setup();
  sodium = await getSodium();
  HASH = await hashAuthKey(AUTH);
});
afterAll(() => s.close());

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const u16 = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");
const cat = (...p: (string | Uint8Array)[]) => Buffer.concat(p.map((x) => (typeof x === "string" ? Buffer.from(x) : x)));
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const hash32 = (b: Uint8Array) => Buffer.from(sodium.crypto_generichash(32, b));
const canon = (o: object) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [c]) => (a < c ? -1 : 1))));
const fill = (n: number) => { const b = randomBytes(n); b[0] = 1; return b; };
const unlock = () => ({ method: "password", methodId: "", wrapped: b64(fill(73)) });

type Req = Awaited<ReturnType<typeof as>>;
type Who = { name: string; accountId: string; personId: string; req: Req; x: { publicKey: Uint8Array }; s: { publicKey: Uint8Array; privateKey: Uint8Array } };

/** A person with a login in club A whose verifier is an Argon2id one (the session is made while the seeded scrypt hash still works). */
async function person(name: string, roles = "{coach}", headers: Record<string, string> = {}): Promise<Who> {
  const { id, accountId } = await addLogin(s.db, { username: name, roles });
  const req = await as(s.app, name, "v2", headers);
  await s.db.query("UPDATE account SET password_hash = $2 WHERE id = $1", [accountId, HASH]);
  return { name, accountId, personId: id, req, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() };
}
/** A second session of the person (the login itself no longer works once the verifier is an Argon2id one). */
const otherSession = async (w: Who) => {
  const t = randomBytes(32).toString("base64url");
  await s.db.query("INSERT INTO login_session (token_hash, account_id, club_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [sha256(t), w.accountId, s.clubId]);
  return () => s.app.inject({ method: "GET", url: "/api/v2/me", cookies: { getu_session: t } });
};
const keyBody = (w: Who, o: Record<string, unknown> = {}) => ({
  suite: 1, xPk: b64(w.x.publicKey), sPk: b64(w.s.publicKey), sealAmk: b64(randomBytes(105)), unlocks: [unlock()], currentAuthKey: b64(AUTH),
  sig: b64(sodium.crypto_sign_detached(cat("getu/v1/pk|", u16(w.accountId), w.x.publicKey, w.s.publicKey), w.s.privateKey)), ...o,
});
const keyed = async (name: string, roles?: string) => { const w = await person(name, roles); expect((await w.req("PUT", "/account/key", keyBody(w))).statusCode).toBe(200); return w; };

/** The first 16 bytes of the newest `crk.pk` a test made per club: what a recovery-key wrap signs in place of an account id (ADR 0023). */
const crkPrefix = new Map<string, Buffer>();
/** A wrap as an admin's client builds it (crypto spec §6.2); the content is random bytes, the server cannot open it anyway. `signed` replaces the 16 bytes signed for a recovery-key wrap. */
const wrap = (signer: Who, club: string, scope: number, epoch: number, accountId: string | null, o: { sig?: Uint8Array; wrapped?: Buffer; signed?: Buffer } = {}) => {
  const wrapped = o.wrapped ?? fill(81);
  const sig = o.sig ?? sodium.crypto_sign_detached(cat("getu/v1/wrap|", u16(club), Buffer.from([scope]), u32(epoch), accountId ? u16(accountId) : o.signed ?? crkPrefix.get(club) ?? Buffer.alloc(16), hash32(wrapped)), signer.s.privateKey);
  return { scope, epoch, accountId, wrapped: b64(wrapped), sig: b64(sig) };
};

/** A roster entry in canonical JSON, signed (crypto spec §6.3). */
const rosterEntry = (signer: Who, club: string, o: { seq: number; prev: string; kind?: string; account: string; roles?: string[]; x: Uint8Array; s?: Uint8Array }) => {
  const e: Record<string, unknown> = { seq: o.seq, prev_hash: o.prev, kind: o.kind ?? "member_added", account_id: o.account, roles: o.roles ?? ["coach"], at: "2026-12-01T10:00:00Z", x_pk: Buffer.from(o.x).toString("hex") };
  e.s_pk = Buffer.from(o.s ?? new Uint8Array(32)).toString("hex");
  const raw = Buffer.from(canon(e));
  if (o.kind === "recovery_key") crkPrefix.set(club, Buffer.from(o.x.subarray(0, 16)));
  return { body: { entry: b64(raw), sig: b64(sodium.crypto_sign_detached(cat("getu/v1/roster|", u16(club), raw), signer.s.privateKey)) }, hash: hash32(cat(Buffer.from(o.prev, "hex"), raw)).toString("hex") };
};
const ZERO = "0".repeat(64);

describe("account key", () => {
  it("is 404 without a key, 409 password_upgrade_required for a scrypt account, 401 without the right currentAuthKey", async () => {
    const w = await person("ak1");
    expect((await w.req("GET", "/account/key")).json()).toMatchObject({ status: 404, code: "key_missing" });
    expect((await w.req("PUT", "/account/key", keyBody(w, { currentAuthKey: b64(randomBytes(32)) }))).json()).toMatchObject({ status: 401, code: "invalid_credentials" });
    expect((await w.req("PUT", "/account/key", keyBody(w, { currentAuthKey: b64(AUTH) }))).statusCode).toBe(200);
    // a session of a scrypt account (one from before the upgrade) is told to ask for the reset mail
    const old = await person("ak2");
    await s.db.query("UPDATE account SET password_hash = '00:00' WHERE id = $1", [old.accountId]);
    expect((await old.req("PUT", "/account/key", keyBody(old))).json()).toMatchObject({ status: 409, code: "password_upgrade_required" });
  });

  it("counts a wrong currentAuthKey for the lockout like a login", async () => {
    const w = await person("ak3");
    const max = 5; // the default maxFailedLogins
    let last = 0;
    for (let i = 0; i < max; i++) last = (await w.req("PUT", "/account/key", keyBody(w, { currentAuthKey: b64(randomBytes(32)) }))).statusCode;
    expect(last).toBe(429);
    expect((await w.req("PUT", "/account/key", keyBody(w))).statusCode).toBe(429); // even the right key, while locked
  });

  it("refuses a bad self-signature, a foreign suite, key sizes and a set without password or recovery row; stores a good one", async () => {
    const w = await person("ak4");
    const other = sodium.crypto_sign_keypair();
    const bad = async (o: Record<string, unknown>) => expect((await w.req("PUT", "/account/key", keyBody(w, o))).statusCode, JSON.stringify(Object.keys(o))).toBe(400);
    await bad({ sig: b64(sodium.crypto_sign_detached(cat("getu/v1/pk|", u16(w.accountId), w.x.publicKey, w.s.publicKey), other.privateKey)) });
    await bad({ suite: 2 });
    await bad({ xPk: b64(randomBytes(31)) });
    await bad({ sealAmk: b64(randomBytes(104)) });
    await bad({ unlocks: [{ method: "passkey", methodId: b64(randomBytes(16)), wrapped: b64(fill(73)) }] });
    await bad({ unlocks: [{ ...unlock(), wrapped: b64(Buffer.concat([Buffer.from([2]), randomBytes(72)])) }] });
    const ok = await w.req("PUT", "/account/key", keyBody(w, { unlocks: [unlock(), { method: "passkey", methodId: b64(randomBytes(16)), wrapped: b64(fill(73)) }] }));
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ suite: 1, xPk: b64(w.x.publicKey), sPk: b64(w.s.publicKey) });
    expect(ok.json().unlocks.map((u: any) => u.method).sort()).toEqual(["passkey", "password"]);
    expect((await w.req("GET", "/account/key")).json()).toEqual(ok.json());
    expect((await w.req("PUT", "/account/key", keyBody(w))).json()).toMatchObject({ status: 409, code: "key_exists" });
  });

  it("after a reset (no password row) replaces the pair, the unlock rows and the club wraps in every club", async () => {
    const w = await keyed("ak5");
    const made = (await s.db.query("INSERT INTO club_scope (scope, epoch) VALUES (2, 1) ON CONFLICT DO NOTHING")).rowCount;
    await s.db.query("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES (2, 1, $1, '\\x01', $1, $2)", [w.accountId, randomBytes(64)]);
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [w.accountId]);
    const fresh = { ...w, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() };
    const r = await w.req("PUT", "/account/key", keyBody(fresh));
    expect(r.statusCode).toBe(200);
    expect(r.json().xPk).toBe(b64(fresh.x.publicKey));
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE account_id = $1", [w.accountId])).rows[0].n).toBe(0);
    if (made) await s.db.query("DELETE FROM club_scope WHERE club_id = $1 AND scope = 2", [s.clubId]); // only a scope this test made has no other wraps
  });

  it("after a reset deletes the wraps in every club of the account", async () => {
    const w = await keyed("ak6");
    const other = (await s.db.query("INSERT INTO club (slug, name) VALUES ('second', 'Zweiter') RETURNING id")).rows[0].id as string;
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'ak6', $2, '{coach}', 'Tu')", [other, w.accountId]);
    const made: string[] = []; // the scopes this test made have no other wraps and go again
    for (const c of [s.clubId, other]) {
      if ((await s.db.query("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 2, 1) ON CONFLICT DO NOTHING", [c])).rowCount) made.push(c);
      await s.db.query("INSERT INTO club_key_wrap (club_id, scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES ($1, 2, 1, $2, '\\x01', $2, $3)", [c, w.accountId, randomBytes(64)]);
    }
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [w.accountId]);
    expect((await w.req("PUT", "/account/key", keyBody({ ...w, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() }))).statusCode).toBe(200);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE account_id = $1", [w.accountId])).rows[0].n).toBe(0);
    await s.db.query("DELETE FROM club_scope WHERE club_id = ANY($1) AND scope = 2", [made]);
  });

  it("fills pw_salt with a different random value for every account", async () => {
    for (let i = 1; i <= 6; i++) await person(`salt${i}`);
    const r = (await s.db.query("SELECT count(*)::int AS n, count(DISTINCT pw_salt)::int AS d, min(octet_length(pw_salt)) AS len, min(pw_ops) AS ops, min(pw_mem) AS mem FROM account WHERE pw_salt <> $1", [DEV_SALT])).rows[0]; // not the seeded accounts: they share one salt, so a client derives one dev key
    expect(r.n).toBeGreaterThan(5);
    expect(r).toMatchObject({ d: r.n, len: 16, ops: 3, mem: 67108864 });
    // a uuid would fix the high nibble of byte 6 to 4; with 16 random bytes it varies (all equal across >5 accounts: 16^-5)
    expect((await s.db.query("SELECT count(DISTINCT get_byte(pw_salt, 6) >> 4)::int AS n FROM account WHERE pw_salt <> $1", [DEV_SALT])).rows[0].n).toBeGreaterThan(1);
  });
});

describe("password and unlock rows", () => {
  it("answers key_missing before it looks at currentAuthKey", async () => {
    const w = await person("pw0");
    const body = { currentAuthKey: b64(randomBytes(32)), password: { salt: b64(randomBytes(16)), opsLimit: 3, memLimit: 67108864, authKey: b64(randomBytes(32)) }, wrapped: b64(fill(73)) };
    expect((await w.req("PUT", "/account/password", body)).json()).toMatchObject({ status: 409, code: "key_missing" });
    expect((await w.req("PUT", "/account/unlocks", unlock())).json()).toMatchObject({ status: 409, code: "key_missing" });
  });

  it("changes the verifier, salt and password row, keeps other logins out and the same account in", async () => {
    const w = await keyed("pw1");
    const other = await otherSession(w);
    const next = randomBytes(32), salt = randomBytes(16), wrapped = fill(73);
    const body = (o: object = {}) => ({ currentAuthKey: b64(AUTH), password: { salt: b64(salt), opsLimit: 3, memLimit: 67108864, authKey: b64(next) }, wrapped: b64(wrapped), ...o });
    expect((await w.req("PUT", "/account/password", body({ currentAuthKey: b64(randomBytes(32)) }))).statusCode).toBe(401);
    for (const [opsLimit, memLimit] of [[2, 67108864], [4, 67108864], [3, 134217728]]) expect((await w.req("PUT", "/account/password", body({ password: { salt: b64(salt), opsLimit, memLimit, authKey: b64(next) } }))).statusCode, `${opsLimit}/${memLimit}`).toBe(400);
    await s.db.query("INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at) SELECT 'open-' || p.id || purpose, p.id, p.account_id, p.club_id, purpose, 'x@getu.test', now() + interval '1 day' FROM person p, unnest(ARRAY['reset', 'verify_email']) AS purpose WHERE p.account_id = $1", [w.accountId]);
    expect((await w.req("PUT", "/account/password", body())).statusCode).toBe(204);
    expect((await s.db.query("SELECT purpose FROM invite WHERE account_id = $1 AND used_at IS NULL", [w.accountId])).rows).toEqual([{ purpose: "verify_email" }]); // no other link can set the password again
    expect((await w.req("GET", "/account/key")).statusCode).toBe(200); // the calling session stays
    expect((await other()).statusCode).toBe(401); // the other one went
    const a = (await s.db.query("SELECT password_hash, pw_salt, pw_ops, pw_mem FROM account WHERE id = $1", [w.accountId])).rows[0];
    expect(a.pw_salt.equals(salt)).toBe(true);
    expect(sodium.crypto_pwhash_str_verify(a.password_hash, next)).toBe(true);
    expect((await s.db.query("SELECT wrapped FROM account_unlock WHERE account_id = $1 AND method = 'password'", [w.accountId])).rows[0].wrapped.equals(wrapped)).toBe(true);
    expect((await w.req("PUT", "/account/password", body())).statusCode).toBe(401); // the old key no longer opens it
  });

  it("adds a passkey, replaces the recovery row, refuses a second password row, and keeps the last fallback", async () => {
    const w = await keyed("ul1");
    const rows = async () => (await w.req("GET", "/account/key")).json().unlocks as { id: string; method: string }[];
    const pk = { method: "passkey", methodId: b64(randomBytes(20)), wrapped: b64(fill(73)) };
    expect((await w.req("PUT", "/account/unlocks", pk)).statusCode).toBe(200);
    expect((await w.req("PUT", "/account/unlocks", { ...pk, wrapped: b64(fill(73)) })).statusCode).toBe(200); // same pair: replaced
    expect((await w.req("PUT", "/account/unlocks", { method: "passkey", methodId: "", wrapped: b64(fill(73)) })).statusCode).toBe(400);
    expect((await w.req("PUT", "/account/unlocks", { method: "recovery", methodId: "x", wrapped: b64(fill(73)) })).statusCode).toBe(400);
    expect((await w.req("PUT", "/account/unlocks", unlock())).json()).toMatchObject({ status: 409, code: "unlock_exists" });
    const rec = { method: "recovery", methodId: "", wrapped: b64(fill(73)) };
    const first = (await w.req("PUT", "/account/unlocks", rec)).json();
    const second = (await w.req("PUT", "/account/unlocks", { ...rec, wrapped: b64(fill(73)) })).json();
    expect(second.id).toBe(first.id); // a new sheet replaces the old one
    expect((await rows()).map((r) => r.method).sort()).toEqual(["passkey", "password", "recovery"]);
    const by = async (m: string) => (await rows()).find((r) => r.method === m)!.id;
    expect((await w.req("DELETE", `/account/unlocks/${await by("passkey")}`)).statusCode).toBe(204);
    expect((await w.req("DELETE", `/account/unlocks/${await by("password")}`)).json()).toMatchObject({ status: 409, code: "last_fallback" }); // only a reset deletes it, recovery row or not
    expect((await w.req("DELETE", `/account/unlocks/${randomUUID()}`)).statusCode).toBe(404);
    const stranger = await keyed("ul2");
    expect((await stranger.req("DELETE", `/account/unlocks/${await by("recovery")}`)).statusCode).toBe(404); // not their row
    expect((await w.req("DELETE", `/account/unlocks/${await by("recovery")}`)).statusCode).toBe(204); // the password row remains
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1", [w.accountId]);
    await w.req("PUT", "/account/unlocks", rec);
    expect((await w.req("DELETE", `/account/unlocks/${await by("recovery")}`)).json()).toMatchObject({ status: 409, code: "last_fallback" }); // after a reset it is the last fallback
  });
});

// One story: each test builds on the roster and the wraps that the ones before it left.
describe("roster and club keys in club A", { shuffle: false }, () => {
  let adm1: Who, adm2: Who, co1: Who, js1: Who, late: Who;
  let club: string;
  let head = ZERO;
  let seq = 0;
  beforeAll(async () => {
    club = s.clubId;
    [adm1, adm2, co1, js1] = [await keyed("adm1", "{coach,club_admin}"), await keyed("adm2", "{coach,club_admin}"), await keyed("co1", "{coach}"), await keyed("js1", "{coach,js_coach}")];
  });
  /** The todo of the members this test made (the other tests of the file leave keyed people without a roster entry). */
  const todoOf = async (...ws: Who[]) => ((await adm1.req("GET", "/club/roster")).json().todo as any[]).filter((t) => ws.some((w) => w.accountId === t.accountId));
  const post = async (w: Who, o: Parameters<typeof rosterEntry>[2]) => { const e = rosterEntry(w, club, o); return { res: await w.req("POST", "/club/roster", e.body), hash: e.hash }; };
  /** Appends the next entry and moves the head the test holds. */
  const append = async (w: Who, subject: Who, o: Partial<Parameters<typeof rosterEntry>[2]> = {}, roles = ["coach"]) => {
    const r = await post(w, { seq: seq + 1, prev: head, account: subject.accountId, roles, x: subject.x.publicKey, s: subject.s.publicKey, ...o });
    expect(r.res.statusCode, r.res.body).toBe(201);
    [seq, head] = [seq + 1, r.hash];
  };

  it("keeps a chain: the first entry names the caller, a stale seq or prev_hash is roster_stale, other entries are refused", async () => {
    expect((await post(adm1, { seq: 1, prev: ZERO, account: adm2.accountId, roles: ["club_admin"], x: adm2.x.publicKey, s: adm2.s.publicKey })).res.statusCode).toBe(400); // the first entry must be the caller's
    await append(adm1, adm1, {}, ["club_admin", "coach"]);
    expect((await post(adm1, { seq: 1, prev: ZERO, account: adm1.accountId, roles: ["club_admin"], x: adm1.x.publicKey, s: adm1.s.publicKey })).res.json()).toMatchObject({ status: 409, code: "roster_stale" });
    expect((await post(adm1, { seq: 2, prev: randomBytes(32).toString("hex"), account: adm2.accountId, x: adm2.x.publicKey, s: adm2.s.publicKey })).res.json()).toMatchObject({ status: 409, code: "roster_stale" });
    const ok = rosterEntry(adm1, club, { seq: 2, prev: head, kind: "recovery_key", account: "00000000-0000-0000-0000-000000000000", roles: [], x: randomBytes(32) });
    expect((await adm1.req("POST", "/club/roster", ok.body)).statusCode).toBe(201);
    [seq, head] = [2, ok.hash];
    const next = rosterEntry(adm1, club, { seq: 3, prev: head, account: adm2.accountId, roles: ["club_admin", "coach"], x: adm2.x.publicKey, s: adm2.s.publicKey });
    // not canonical (spaces), signed by a key that is not the caller's, signed by a coach, a coach calling
    const e = JSON.parse(Buffer.from(next.body.entry, "base64url").toString());
    const spaced = Buffer.from(JSON.stringify(e, null, 1));
    const sigOf = (w: Who, raw: Buffer) => b64(sodium.crypto_sign_detached(cat("getu/v1/roster|", u16(club), raw), w.s.privateKey));
    expect((await adm1.req("POST", "/club/roster", { entry: b64(spaced), sig: sigOf(adm1, spaced) })).statusCode).toBe(400);
    expect((await adm2.req("POST", "/club/roster", next.body)).statusCode).toBe(400); // adm1's signature, adm2 calling
    expect((await co1.req("POST", "/club/roster", next.body)).statusCode).toBe(403);
    expect((await adm1.req("POST", "/club/roster", { entry: next.body.entry, sig: b64(randomBytes(64)) })).statusCode).toBe(400);
    expect((await adm1.req("POST", "/club/roster", { entry: b64(Buffer.from(canon({ ...e, extra: 1 }))), sig: sigOf(adm1, Buffer.from(canon({ ...e, extra: 1 }))) })).statusCode).toBe(400);
    expect((await adm1.req("POST", "/club/roster", next.body)).statusCode).toBe(201);
    [seq, head] = [3, next.hash];
    await append(adm2, co1);
    await append(adm2, js1, {}, ["coach", "js_coach"]);
    const all = (await co1.req("GET", "/club/roster")).json();
    expect(all.entries.map((x: any) => x.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(all.entries[3].signerAccountId).toBe(adm2.accountId);
    expect(all.todo).toEqual([]); // only an admin sees what is missing
    expect((await co1.req("GET", "/club/roster?after=3")).json().entries.map((x: any) => x.seq)).toEqual([4, 5]);
    expect(await todoOf(adm1, adm2, co1, js1)).toEqual([]);
  });

  it("stores no update or delete on the roster for the API's connection", async () => {
    const g = async (p: string) => (await s.appDb.query("SELECT has_table_privilege('getu_app', 'club_roster', $1) AS ok", [p])).rows[0].ok;
    expect([await g("SELECT"), await g("INSERT"), await g("UPDATE"), await g("DELETE")]).toEqual([true, true, false, false]);
    await expect(withClub(s.appDb, club, (c) => c.query("UPDATE club_roster SET kind = 'member_removed'"))).rejects.toThrow(/permission denied/);
    await expect(withClub(s.appDb, club, (c) => c.query("DELETE FROM club_roster"))).rejects.toThrow(/permission denied/);
  });

  it("lets a club_admin start the keys: a new epoch needs a wrap for everyone with the roster key and for the recovery key", async () => {
    expect((await adm1.req("GET", "/club/keys")).json()).toMatchObject({ scopes: [], wraps: [], keyedAdmins: 0, escrowAt: null });
    const all = [adm1, adm2, co1, js1];
    const set = (scope: number, epoch: number, who: Who[], signer = adm1) => ({ wraps: [...who.map((w) => wrap(signer, club, scope, epoch, w.accountId)), wrap(signer, club, scope, epoch, null)] });
    const put = (w: Who, b: object) => w.req("PUT", "/club/keys", b);
    expect((await put(co1, set(2, 1, all))).statusCode).toBe(403);
    expect((await put(adm1, set(2, 1, [adm1, adm2, co1]))).json()).toMatchObject({ status: 409, code: "wraps_incomplete" }); // js1 missing
    expect((await put(adm1, { wraps: set(2, 1, all).wraps.slice(0, 4) })).json()).toMatchObject({ code: "wraps_incomplete" }); // the recovery key missing
    expect((await put(adm1, set(3, 1, [adm1, adm2, co1, js1]))).statusCode).toBe(400); // co1 may not hold the js scope
    expect((await put(adm1, { wraps: [wrap(adm1, club, 2, 1, randomUUID()), wrap(adm1, club, 2, 1, null)] })).statusCode).toBe(400); // not a member
    expect((await put(adm1, { wraps: [...set(2, 1, all).wraps, wrap(adm1, club, 2, 1, adm1.accountId)] })).statusCode).toBe(400); // twice
    expect((await put(adm1, set(2, 1, all, adm2))).statusCode).toBe(400); // adm2's signature is not the caller's
    expect((await put(adm1, { wraps: [wrap(adm1, club, 2, 1, adm1.accountId, { wrapped: randomBytes(80) })] })).statusCode).toBe(400); // too short, no suite byte
    expect((await put(adm1, { wraps: [wrap(adm1, club, 2, 1, adm1.accountId, { wrapped: Buffer.concat([Buffer.from([2]), randomBytes(80)]) })] })).statusCode).toBe(400);
    expect((await put(adm1, set(2, 3, all))).json()).toMatchObject({ status: 409, code: "key_epoch_stale" });
    for (const [scope, who] of [[1, all], [2, all], [3, [adm1, adm2, js1]], [131, [adm1, adm2, js1]]] as const) expect((await put(adm1, set(scope, 1, who))).statusCode, `scope ${scope}`).toBe(204);
    const co = (await co1.req("GET", "/club/keys")).json();
    expect(co.scopes).toEqual([1, 2, 3, 131].map((scope) => ({ scope, epoch: 1, rotate: false })));
    expect(co.wraps.map((w: any) => [w.scope, w.epoch, w.accountId])).toEqual([[1, 1, co1.accountId], [2, 1, co1.accountId]]);
    const ad = (await adm1.req("GET", "/club/keys")).json();
    expect(ad.wraps.filter((w: any) => w.scope === 2).map((w: any) => w.accountId).sort()).toEqual([adm1.accountId, null].sort());
    expect(ad.wraps[0]).toMatchObject({ signerAccountId: adm1.accountId });
    expect(ad.keyedAdmins).toBe(2);
    expect((await js1.req("GET", "/club/keys")).json().wraps.map((w: any) => w.scope)).toEqual([1, 2, 3, 131]);
  });

  it("adds wraps in the current epoch for a member that lacks one, once, and moves to the next epoch only complete", async () => {
    late = await keyed("late1", "{coach}");
    await append(adm1, late);
    const w = wrap(adm1, club, 2, 1, late.accountId);
    expect((await adm1.req("PUT", "/club/keys", { wraps: [w] })).statusCode).toBe(204);
    expect((await adm1.req("PUT", "/club/keys", { wraps: [w] })).statusCode).toBe(204); // nothing twice
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE account_id = $1", [late.accountId])).rows[0].n).toBe(1);
    expect((await late.req("GET", "/club/keys")).json().wraps).toHaveLength(1);
    await s.db.query("UPDATE club_scope SET rotate = true WHERE scope = 2");
    const old = fill(90); old[1] = 2; old.writeUInt32BE(1, 2); // a scope 2 value still sealed under epoch 1 keeps that epoch's wraps
    await s.db.query("UPDATE person SET first_name_ct = $2 WHERE id = $1", [adm1.personId, old]);
    const next = (who: Who[]) => ({ wraps: [...who.map((x) => wrap(adm1, club, 2, 2, x.accountId)), wrap(adm1, club, 2, 2, null)] });
    expect((await adm1.req("PUT", "/club/keys", next([adm1, adm2, co1, js1]))).json()).toMatchObject({ code: "wraps_incomplete" }); // late1's key is in the roster
    expect((await adm1.req("PUT", "/club/keys", next([adm1, adm2, co1, js1, late]))).statusCode).toBe(204);
    const sc = (await adm1.req("GET", "/club/keys")).json().scopes.find((x: any) => x.scope === 2);
    expect(sc).toEqual({ scope: 2, epoch: 2, rotate: false });
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE scope = 2 AND epoch = 1")).rows[0].n).toBe(6); // the old epoch's wraps stay until the reseal
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 2, 1, late.accountId)] })).statusCode).toBe(204); // an older epoch takes a member's wrap while its recovery wrap is stored
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 2, 1, null)] })).statusCode).toBe(204); // the recovery key only as a replacement, dropped here: no newer recovery_key entry
    const stray = await keyed("stray1", "{coach}"); // a key, no roster entry: its roster key is not its account key
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 2, 1, stray.accountId)] })).statusCode).toBe(400);
    // the last epoch-1 ciphertext goes by a plaintext write: the older-epoch wrap prunes the epoch first and finds no recovery wrap
    await s.db.query("UPDATE person SET first_name_ct = NULL WHERE id = $1", [adm1.personId]);
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 2, 1, co1.accountId)] })).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE scope = 2 AND epoch = 1")).rows[0].n).toBe(0);
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 2, 1, null)] })).json()).toMatchObject({ code: "key_epoch_stale" }); // no recovery-key wrap to replace in a pruned epoch
  });

  it("does not let a key still waiting in todo block a new epoch", async () => {
    const waiting = await keyed("wait1", "{coach}"); // a key, no roster entry
    expect(await todoOf(waiting)).toEqual([{ personId: waiting.personId, accountId: waiting.accountId, action: "add", roles: ["coach"], xPk: b64(waiting.x.publicKey), sPk: b64(waiting.s.publicKey), sig: expect.any(String) }]);
    const members = [adm1, adm2, co1, js1, late];
    const b = { wraps: [...members.map((x) => wrap(adm1, club, 2, 3, x.accountId)), wrap(adm1, club, 2, 3, null)] };
    expect((await adm1.req("PUT", "/club/keys", b)).statusCode).toBe(204);
    await append(adm1, waiting);
    expect(await todoOf(waiting)).toEqual([]);
  });

  it("lists role, key and remove todos for an admin", async () => {
    await s.db.query("UPDATE person SET roles = '{coach,head_coach}' WHERE id = $1", [co1.personId]);
    await s.db.query("UPDATE person SET roles = '{participant}' WHERE id = $1", [js1.personId]);
    const orphan = await keyed("orph1", "{coach}"); // in the roster, no person any more
    await append(adm1, orphan);
    await s.db.query("DELETE FROM person WHERE id = $1", [orphan.personId]);
    const second = { ...co1, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() };
    const w = await keyed("key1", "{coach}");
    await append(adm1, w);
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [w.accountId]);
    expect((await w.req("PUT", "/account/key", keyBody({ ...w, x: second.x, s: second.s }))).statusCode).toBe(200);
    const todo = await todoOf(adm1, adm2, co1, js1, late, w, orphan);
    const by = (a: string) => todo.find((t) => t.action === a);
    expect(by("role")).toMatchObject({ accountId: co1.accountId, roles: ["coach", "head_coach"], xPk: null });
    expect(todo.find((t) => t.accountId === js1.accountId)).toMatchObject({ action: "remove", personId: js1.personId, roles: [] });
    expect(by("key")).toMatchObject({ accountId: w.accountId, xPk: b64(second.x.publicKey) });
    expect(todo.find((t) => t.accountId === orphan.accountId)).toMatchObject({ personId: null, action: "remove", roles: [] });
    expect(todo).toHaveLength(4);
  });

  it("deletes a member's wraps of a scope they lose and asks for a new epoch; removal does the same", async () => {
    const n = async (a: string, scope?: number) => (await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE account_id = $1 AND ($2::int IS NULL OR scope = $2)", [a, scope ?? null])).rows[0].n;
    const rot = async () => Object.fromEntries((await s.db.query("SELECT scope, rotate FROM club_scope")).rows.map((r) => [r.scope, r.rotate]));
    const j = await keyed("js2", "{coach,js_coach}");
    await append(adm1, j, {}, ["coach", "js_coach"]);
    expect((await adm1.req("PUT", "/club/keys", { wraps: [wrap(adm1, club, 1, 1, j.accountId), wrap(adm1, club, 2, 3, j.accountId), wrap(adm1, club, 3, 1, j.accountId), wrap(adm1, club, 131, 1, j.accountId)] })).statusCode).toBe(204);
    expect(await n(j.accountId)).toBe(4);
    expect(Object.values(await rot())).toEqual([false, false, false, false]);
    const patch = await adm1.req("PATCH", `/people/${j.personId}`, { roles: ["coach"] }); // loses js_coach: scopes 3 and 131
    expect(patch.statusCode, patch.body).toBe(200);
    expect(await n(j.accountId, 3)).toBe(0);
    expect(await n(j.accountId, 131)).toBe(0);
    expect(await n(j.accountId)).toBe(2);
    expect(await rot()).toEqual({ 1: false, 2: false, 3: true, 131: false }); // bk_js is never rotated
    const rm = await adm1.req("DELETE", `/people/${j.personId}`);
    expect(rm.statusCode, rm.body).toBe(204);
    expect(await n(j.accountId)).toBe(0);
    expect(await rot()).toEqual({ 1: true, 2: true, 3: true, 131: false });
  });

  it("lets the database delete the wraps of an account that goes", async () => {
    const x = await keyed("gone1", "{coach}");
    await s.db.query("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES (1, 1, $1, '\\x01', $1, $2)", [x.accountId, randomBytes(64)]);
    await s.db.query("DELETE FROM person WHERE id = $1", [x.personId]);
    await s.db.query("DELETE FROM account WHERE id = $1", [x.accountId]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_key_wrap WHERE account_id = $1", [x.accountId])).rows[0].n).toBe(0);
  });

  it("switches escrow on and off, with a signature of the caller and an audit entry", async () => {
    const sealed = fill(81);
    const sigOf = (w: Who) => b64(sodium.crypto_sign_detached(cat("getu/v1/escrow|", u16(club), hash32(sealed)), w.s.privateKey));
    expect((await adm1.req("PUT", "/club/escrow", { sealedCrk: b64(sealed), sig: sigOf(adm2) })).statusCode).toBe(400);
    expect((await co1.req("PUT", "/club/escrow", { sealedCrk: b64(sealed), sig: sigOf(co1) })).statusCode).toBe(403);
    expect((await adm1.req("PUT", "/club/escrow", { sealedCrk: b64(sealed), sig: sigOf(adm1) })).statusCode).toBe(204);
    expect((await adm1.req("GET", "/club/keys")).json()).toMatchObject({ escrowBy: adm1.accountId, escrowAt: expect.any(String) });
    expect((await adm1.req("DELETE", "/club/escrow")).statusCode).toBe(204);
    expect((await adm1.req("GET", "/club/keys")).json()).toMatchObject({ escrowBy: null, escrowAt: null });
    expect((await s.db.query("SELECT action FROM audit_log WHERE action LIKE 'escrow.%' ORDER BY at, id")).rows.map((r) => r.action)).toEqual(["escrow.on", "escrow.off"]);
  });
  it("keeps the shape rules of crypto spec §6.3 for entries with a valid signature", async () => {
    const x = (w: Who) => Buffer.from(w.x.publicKey).toString("hex");
    const base = () => ({ seq: seq + 1, prev_hash: head, kind: "role_changed", account_id: co1.accountId, roles: ["coach"], at: "2026-12-01T10:00:00Z", x_pk: x(co1), s_pk: Buffer.from(co1.s.publicKey).toString("hex") });
    const body = (e: object) => { const raw = Buffer.from(canon(e)); return { entry: b64(raw), sig: b64(sodium.crypto_sign_detached(cat("getu/v1/roster|", u16(club), raw), adm1.s.privateKey)) }; };
    const NILA = "00000000-0000-0000-0000-000000000000";
    const { s_pk: _s, ...noS } = base();
    const cases: Record<string, object> = {
      "recovery_key with an account": { ...base(), kind: "recovery_key", roles: [] },
      "recovery_key with roles": { ...base(), kind: "recovery_key", account_id: NILA, roles: ["coach"] },
      "recovery_key without s_pk": { ...noS, kind: "recovery_key", account_id: NILA, roles: [] },
      "member_added with the nil account": { ...base(), account_id: NILA },
      "member_removed with roles": { ...base(), kind: "member_removed" },
      "at without time": { ...base(), at: "2026-12-01" },
      "prev_hash too short": { ...base(), prev_hash: "abc" },
      "unknown kind": { ...base(), kind: "member_banned" },
    };
    for (const [name, e] of Object.entries(cases)) expect((await adm1.req("POST", "/club/roster", body(e))).statusCode, name).toBe(400);
    const ok = body(base());
    expect((await adm1.req("POST", "/club/roster", ok)).statusCode).toBe(201); // the control: only the shape differed
    [seq, head] = [seq + 1, hash32(cat(Buffer.from(head, "hex"), Buffer.from(ok.entry, "base64url"))).toString("hex")];
  });

  it("refuses role_changed, key_changed and member_removed for an account the roster has not seen, until member_added", async () => {
    const stranger = await keyed("strg1", "{coach}");
    for (const kind of ["role_changed", "key_changed", "member_removed"]) {
      const r = await post(adm1, { seq: seq + 1, prev: head, kind, account: stranger.accountId, roles: kind === "member_removed" ? [] : ["coach"], x: stranger.x.publicKey, s: stranger.s.publicKey });
      expect(r.res.statusCode, kind).toBe(400);
    }
    await append(adm1, stranger, { kind: "member_added" });
    await append(adm1, stranger, { kind: "role_changed" }, ["coach", "js_coach"]);
  });

  it("answers key_missing on the admin routes for an admin without a key", async () => {
    const nokey = await person("nokey1", "{coach,club_admin}");
    const sealed = fill(81);
    const calls = [
      nokey.req("POST", "/club/roster", { entry: b64(Buffer.from("{}")), sig: b64(randomBytes(64)) }),
      nokey.req("PUT", "/club/keys", { wraps: [wrap(nokey, club, 2, 3, nokey.accountId)] }),
      nokey.req("PUT", "/club/escrow", { sealedCrk: b64(sealed), sig: b64(randomBytes(64)) }),
    ];
    for (const r of await Promise.all(calls)) expect(r.json()).toMatchObject({ status: 409, code: "key_missing" });
  });

  it("refuses a club_admin who is not in the roster, or whose roster key is an older one", async () => {
    const ghost = await keyed("ghost1", "{coach,club_admin}"); // keyed, never listed
    const adm3 = await keyed("adm3", "{coach,club_admin}");
    await append(adm1, adm3, {}, ["club_admin", "coach"]);
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [adm3.accountId]);
    const reset = { ...adm3, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() }; // the roster still lists the old key
    expect((await adm3.req("PUT", "/account/key", keyBody(reset))).statusCode).toBe(200);
    const sealed = fill(81);
    for (const [name, w] of [["not listed", ghost], ["older key", reset]] as const) {
      const e = rosterEntry(w, club, { seq: seq + 1, prev: head, account: w.accountId, roles: ["coach"], x: w.x.publicKey, s: w.s.publicKey });
      expect((await w.req("POST", "/club/roster", e.body)).statusCode, `entry, ${name}`).toBe(403);
      expect((await w.req("PUT", "/club/keys", { wraps: [wrap(w, club, 2, 3, w.accountId)] })).statusCode, `wrap, ${name}`).toBe(403);
      const sig = b64(sodium.crypto_sign_detached(cat("getu/v1/escrow|", u16(club), hash32(sealed)), w.s.privateKey));
      expect((await w.req("PUT", "/club/escrow", { sealedCrk: b64(sealed), sig })).statusCode, `escrow, ${name}`).toBe(403);
    }
  });
});

// One story: each test builds on the roster and the wraps that the ones before it left.
describe("signer against the roster in a club of its own", { shuffle: false }, () => {
  let C: string, adm: Who, co: Who;
  let seq = 0, head = ZERO;
  const post = (w: Who, o: Parameters<typeof rosterEntry>[2]) => { const e = rosterEntry(w, C, o); return w.req("POST", "/club/roster", e.body).then((res) => ({ res, hash: e.hash })); };
  const next = async (w: Who, o: Partial<Parameters<typeof rosterEntry>[2]> & { account: string; x: Uint8Array }) => {
    const r = await post(w, { seq: seq + 1, prev: head, ...o });
    expect(r.res.statusCode, r.res.body).toBe(201);
    [seq, head] = [seq + 1, r.hash];
  };
  beforeAll(async () => {
    C = (await s.db.query("INSERT INTO club (slug, name) VALUES ('fresh', 'Frisch') RETURNING id")).rows[0].id;
    [adm, co] = [await keyed("cadm", "{coach,club_admin}"), await keyed("cco", "{coach}")];
    for (const w of [adm, co]) {
      await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [C, w.personId]);
      await s.db.query("UPDATE login_session SET club_id = $1 WHERE account_id = $2", [C, w.accountId]);
    }
  });

  it("takes as the first entry only the caller's own member_added as club_admin with the caller's keys", async () => {
    const mine = { seq: 1, prev: ZERO, account: adm.accountId, roles: ["club_admin"], x: adm.x.publicKey, s: adm.s.publicKey };
    const other = sodium.crypto_sign_keypair().publicKey;
    for (const [name, o] of [["roles", { roles: ["coach"] }], ["x_pk", { x: other }], ["s_pk", { s: other }], ["kind", { kind: "role_changed" }], ["account", { account: co.accountId }]] as const)
      expect((await post(adm, { ...mine, ...o })).res.statusCode, name).toBe(400);
    await next(adm, mine);
  });

  it("leaves a removed member out of the wraps a new epoch needs", async () => {
    await next(adm, { account: co.accountId, roles: ["coach"], x: co.x.publicKey, s: co.s.publicKey });
    const put = (who: Who[]) => adm.req("PUT", "/club/keys", { wraps: [...who.map((w) => wrap(adm, C, 1, 1, w.accountId)), wrap(adm, C, 1, 1, null)] });
    expect((await put([adm])).json()).toMatchObject({ status: 409, code: "roster_stale" }); // no recovery_key entry yet
    await next(adm, { kind: "recovery_key", account: "00000000-0000-0000-0000-000000000000", roles: [], x: randomBytes(32) });
    expect((await put([adm])).json()).toMatchObject({ status: 409, code: "wraps_incomplete" });
    await next(adm, { kind: "member_removed", account: co.accountId, roles: [], x: co.x.publicKey, s: co.s.publicKey });
    expect((await put([adm, co])).statusCode).toBe(400); // co still has a person row, a key and the coach role, but is removed
    expect((await put([adm])).statusCode).toBe(204);
  });

  it("refuses the admin after a key reset until the roster lists the new key", async () => {
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [adm.accountId]);
    const fresh = { ...adm, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() };
    expect((await adm.req("PUT", "/account/key", keyBody(fresh))).statusCode).toBe(200);
    expect((await post(fresh, { seq: seq + 1, prev: head, account: adm.accountId, kind: "key_changed", roles: ["club_admin"], x: fresh.x.publicKey, s: fresh.s.publicKey })).res.statusCode).toBe(403);
  });
});

// One story: each test builds on the roster and the wraps that the ones before it left.
describe("release with the club sheet in a club of its own (ADR 0028)", { shuffle: false }, () => {
  let R: string, adm: Who, adm2: Who, co: Who, gone: Who;
  let seq = 0, head = ZERO;
  let crkOf: () => Who["s"]; // the `crk_s` of the latest new-form entry
  const NILA = "00000000-0000-0000-0000-000000000000";
  const next = async (w: Who, o: Partial<Parameters<typeof rosterEntry>[2]> & { account: string; x: Uint8Array }) => {
    const e = rosterEntry(w, R, { seq: seq + 1, prev: head, ...o });
    const res = await w.req("POST", "/club/roster", e.body);
    expect(res.statusCode, res.body).toBe(201);
    [seq, head] = [seq + 1, e.hash];
  };
  /** A password reset and a new account key pair; the roster still lists the old one. */
  const reset = async (w: Who): Promise<Who> => {
    await s.db.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [w.accountId]);
    const fresh = { ...w, x: sodium.crypto_box_keypair(), s: sodium.crypto_sign_keypair() };
    expect((await w.req("PUT", "/account/key", keyBody(fresh))).statusCode).toBe(200);
    return fresh;
  };
  const member = async (name: string, roles: string) => {
    const w = await keyed(name, roles);
    await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [R, w.personId]);
    await s.db.query("UPDATE login_session SET club_id = $1 WHERE account_id = $2", [R, w.accountId]);
    return w;
  };
  /** The release as the client builds it: the caller's `key_changed`, signed with `crk_s` in place of the caller's key. */
  const release = (w: Who, crkS: Who["s"], o: Partial<Parameters<typeof rosterEntry>[2]> = {}) => {
    const e = rosterEntry({ ...w, s: crkS }, R, { seq: seq + 1, prev: head, kind: "key_changed", account: w.accountId, roles: ["coach", "club_admin"], x: w.x.publicKey, s: w.s.publicKey, ...o });
    return { ...e, send: () => w.req("POST", "/club/roster", e.body) };
  };

  it("releases a listed admin's new key, marks rotation and writes the audit line; nothing else signed with crk_s passes", async () => {
    R = (await s.db.query("INSERT INTO club (slug, name) VALUES ('sheet', 'Blatt') RETURNING id")).rows[0].id;
    [adm, adm2, co, gone] = [await member("radm", "{coach,club_admin}"), await member("radm2", "{coach,club_admin}"), await member("rco", "{coach}"), await member("rgone", "{coach,club_admin}")];
    const [oldCrk, crk] = [sodium.crypto_sign_keypair(), sodium.crypto_sign_keypair()];
    await next(adm, { account: adm.accountId, roles: ["club_admin", "coach"], x: adm.x.publicKey, s: adm.s.publicKey });
    for (const [w, roles] of [[adm2, ["club_admin", "coach"]], [co, ["coach"]], [gone, ["club_admin", "coach"]]] as const) await next(adm, { account: w.accountId, roles: [...roles], x: w.x.publicKey, s: w.s.publicKey });
    crkOf = () => crk;
    for (const k of [oldCrk, crk]) await next(adm, { kind: "recovery_key", account: NILA, roles: [], x: randomBytes(32), s: k.publicKey });
    await next(adm, { kind: "member_removed", account: gone.accountId, roles: [], x: gone.x.publicKey, s: gone.s.publicKey });
    await s.db.query("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 1, 1), ($1, 2, 1), ($1, 3, 1)", [R]);
    const fresh = await reset(adm);
    const [coach, removed] = [await reset(co), await reset(gone)];
    const status = async (name: string, r: ReturnType<typeof release>, code: number) => expect((await r.send()).statusCode, name).toBe(code);
    await status("another account", release(fresh, crk, { account: adm2.accountId }), 400);
    await status("another kind", release(fresh, crk, { kind: "role_changed" }), 400);
    await status("another x key", release(fresh, crk, { x: adm.x.publicKey }), 403);
    await status("another s key", release(fresh, crk, { s: adm.s.publicKey }), 403);
    await status("changed roles", release(fresh, crk, { roles: ["club_admin"] }), 403);
    await status("a coach", release(coach, crk, { roles: ["coach"] }), 403);
    await status("removed", release(removed, crk), 403);
    await status("old crk_s", release(fresh, oldCrk), 403);
    // support and acting sessions: the route writes, and neither is a club_admin
    const session = (await s.db.query("SELECT token_hash FROM login_session WHERE account_id = $1", [adm.accountId])).rows[0].token_hash;
    await s.db.query("UPDATE login_session SET acting_role = 'coach' WHERE token_hash = $1", [session]);
    await status("acting", release(fresh, crk), 403);
    await s.db.query("UPDATE login_session SET acting_role = NULL, support_grant_id = $2 WHERE token_hash = $1", [session, randomUUID()]);
    await status("support", release(fresh, crk), 403);
    await s.db.query("UPDATE login_session SET support_grant_id = NULL WHERE token_hash = $1", [session]);

    const ok = release(fresh, crk);
    const res = await ok.send();
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ signerAccountId: adm.accountId });
    [seq, head] = [seq + 1, ok.hash];
    expect((await s.db.query("SELECT rotate FROM club_scope WHERE club_id = $1", [R])).rows.map((r) => r.rotate)).toEqual([true, true, true]);
    expect((await s.db.query("SELECT area, person_id, detail FROM audit_log WHERE club_id = $1 AND action = 'roster.sheet_release'", [R])).rows).toEqual([{ area: "system", person_id: adm.personId, detail: {} }]);
    const epoch2 = [wrap(fresh, R, 1, 2, adm.accountId), wrap(fresh, R, 1, 2, adm2.accountId), wrap(fresh, R, 1, 2, co.accountId), wrap(fresh, R, 1, 2, null)];
    await s.db.query("DELETE FROM person WHERE id = $1", [co.personId]); // co's key is new and waits in todo
    const put = await fresh.req("PUT", "/club/keys", { wraps: epoch2.filter((w) => w.accountId !== co.accountId) });
    expect(put.statusCode, put.body).toBe(204);
  });

  it("keeps a chain with a stored recovery_key without s_pk working, and releases nothing until a new one has it", async () => {
    // The old form, which the route refuses now, so inserted as the superuser.
    const x = randomBytes(32);
    const raw = Buffer.from(canon({ seq: seq + 1, prev_hash: head, kind: "recovery_key", account_id: NILA, roles: [], at: "2026-12-01T10:00:00Z", x_pk: x.toString("hex") }));
    await s.db.query("INSERT INTO club_roster (club_id, seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES ($1, $2, $3, 'recovery_key', '{}', $4, $5, $6, $7)", [R, seq + 1, NILA, x, raw, randomBytes(64), adm2.accountId]);
    crkPrefix.set(R, x.subarray(0, 16));
    [seq, head] = [seq + 1, hash32(cat(Buffer.from(head, "hex"), raw)).toString("hex")];
    const put = await adm2.req("PUT", "/club/keys", { wraps: [adm.accountId, adm2.accountId, null].map((a) => wrap(adm2, R, 2, 2, a)) });
    expect(put.statusCode, put.body).toBe(204);
    const lost = await reset(adm);
    const [older, newer] = [crkOf(), sodium.crypto_sign_keypair()];
    expect((await release(lost, older).send()).statusCode, "never the older entry's s_pk").toBe(403);
    await next(adm2, { kind: "recovery_key", account: NILA, roles: [], x: randomBytes(32), s: newer.publicKey });
    const ok = release(lost, newer);
    const res = await ok.send();
    expect(res.statusCode, res.body).toBe(201);
    [seq, head] = [seq + 1, ok.hash];
  });

  it("lets a new epoch pass while a role gain waits in todo", async () => {
    const j = await member("rjs", "{coach}");
    await next(adm2, { account: j.accountId, x: j.x.publicKey, s: j.s.publicKey });
    await s.db.query("UPDATE person SET roles = '{coach,js_coach}' WHERE id = $1", [j.personId]);
    // Scope 3: j holds js_coach now, the roster does not say so yet.
    const ws = [adm2.accountId, null].map((a) => wrap(adm2, R, 3, 2, a));
    const without = await adm2.req("PUT", "/club/keys", { wraps: ws });
    expect(without.json(), without.body).toMatchObject({ status: 409, code: "wraps_incomplete" }); // the released admin still needs one
    const res = await adm2.req("PUT", "/club/keys", { wraps: [...ws, wrap(adm2, R, 3, 2, adm.accountId)] });
    expect(res.statusCode, res.body).toBe(204);
  });
});

// One story: each test builds on the roster and the wraps that the ones before it left.
describe("departing admin in a club of its own (ADR 0021)", { shuffle: false }, () => {
  let D: string, adm: Who, adm2: Who, adm3: Who, adm4: Who, co: Who, co2: Who, co3: Who;
  let seq = 0, head = ZERO;
  const NILA = "00000000-0000-0000-0000-000000000000";
  const next = async (w: Who, o: Partial<Parameters<typeof rosterEntry>[2]> & { account: string; x: Uint8Array }) => {
    const e = rosterEntry(w, D, { seq: seq + 1, prev: head, ...o });
    const res = await w.req("POST", "/club/roster", e.body);
    expect(res.statusCode, res.body).toBe(201);
    [seq, head] = [seq + 1, e.hash];
  };
  const recovery = () => next(adm, { kind: "recovery_key", account: NILA, roles: [], x: randomBytes(32) });
  const add = (w: Who, roles = ["coach"]) => next(adm, { account: w.accountId, roles, x: w.x.publicKey, s: w.s.publicKey });
  const rot = async () => Object.fromEntries((await s.db.query("SELECT scope, rotate FROM club_scope WHERE club_id = $1", [D])).rows.map((r) => [r.scope, r.rotate]));
  const clear = () => s.db.query("UPDATE club_scope SET rotate = false WHERE club_id = $1", [D]);
  const put = (w: Who, ws: ReturnType<typeof wrap>[]) => w.req("PUT", "/club/keys", { wraps: ws });
  const crk = async (scope: number, epoch: number) => (await s.db.query("SELECT wrapped FROM club_key_wrap WHERE club_id = $3 AND scope = $1 AND epoch = $2 AND account_id IS NULL", [scope, epoch, D])).rows[0].wrapped as Buffer;
  beforeAll(async () => {
    D = (await s.db.query("INSERT INTO club (slug, name) VALUES ('leaving', 'Austritt') RETURNING id")).rows[0].id;
    [adm, adm2, adm3, adm4] = [await keyed("dadm", "{coach,club_admin}"), await keyed("dadm2", "{coach,club_admin}"), await keyed("dadm3", "{coach,club_admin}"), await keyed("dadm4", "{coach,club_admin}")];
    [co, co2, co3] = [await keyed("dco"), await keyed("dco2"), await keyed("dco3")];
    for (const w of [adm, adm2, adm3, adm4, co, co2, co3]) {
      await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [D, w.personId]);
      await s.db.query("UPDATE login_session SET club_id = $1 WHERE account_id = $2", [D, w.accountId]);
    }
    await next(adm, { account: adm.accountId, roles: ["club_admin"], x: adm.x.publicKey, s: adm.s.publicKey });
    for (const a of [adm2, adm3, adm4]) await add(a, ["club_admin", "coach"]);
    await add(co);
    await recovery(); // a wrap to the recovery key needs one
    const all = [adm, adm2, adm3, adm4];
    for (const [scope, who] of [[1, [...all, co]], [2, [...all, co]], [3, all], [131, all]] as const) expect((await put(adm, [...who.map((w) => wrap(adm, D, scope, 1, w.accountId)), wrap(adm, D, scope, 1, null)])).statusCode, `scope ${scope}`).toBe(204);
  });

  it("does not mark scopes for rotation for the first recovery_key entry", async () => {
    const F = (await s.db.query("INSERT INTO club (slug, name) VALUES ('firstrec', 'Erste') RETURNING id")).rows[0].id;
    const a = await keyed("fadm", "{coach,club_admin}");
    await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [F, a.personId]);
    await s.db.query("UPDATE login_session SET club_id = $1 WHERE account_id = $2", [F, a.accountId]);
    const e1 = rosterEntry(a, F, { seq: 1, prev: ZERO, account: a.accountId, roles: ["club_admin"], x: a.x.publicKey, s: a.s.publicKey });
    expect((await a.req("POST", "/club/roster", e1.body)).statusCode).toBe(201);
    await s.db.query("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 1, 1), ($1, 2, 1), ($1, 3, 1)", [F]);
    const e2 = rosterEntry(a, F, { seq: 2, prev: e1.hash, kind: "recovery_key", account: NILA, roles: [], x: randomBytes(32) });
    expect((await a.req("POST", "/club/roster", e2.body)).statusCode).toBe(201);
    expect((await s.db.query("SELECT scope, rotate FROM club_scope WHERE club_id = $1", [F])).rows.every((r) => r.rotate === false)).toBe(true);
  });

  it("marks scopes 1 to 3 for rotation when an admin is removed, demoted or changes key, not for a coach", async () => {
    await clear();
    await next(adm, { kind: "key_changed", account: co.accountId, roles: ["coach"], x: co.x.publicKey, s: co.s.publicKey });
    expect(await rot()).toEqual({ 1: false, 2: false, 3: false, 131: false });
    const on = { 1: true, 2: true, 3: true, 131: false };
    await next(adm, { kind: "role_changed", account: adm2.accountId, roles: ["club_admin", "coach", "head_coach"], x: adm2.x.publicKey, s: adm2.s.publicKey }); // stays an admin
    expect(await rot()).toEqual({ 1: false, 2: false, 3: false, 131: false });
    await next(adm, { kind: "key_changed", account: adm2.accountId, roles: ["club_admin", "coach"], x: adm2.x.publicKey, s: adm2.s.publicKey });
    expect(await rot()).toEqual(on);
    await clear();
    await next(adm, { kind: "role_changed", account: adm3.accountId, roles: ["coach"], x: adm3.x.publicKey, s: adm3.s.publicKey });
    expect(await rot()).toEqual(on);
    await clear();
    await next(adm, { kind: "member_removed", account: adm4.accountId, roles: [], x: adm4.x.publicKey, s: adm4.s.publicKey });
    expect(await rot()).toEqual(on);
    await clear();
    await next(adm, { kind: "role_changed", account: adm3.accountId, roles: ["coach"], x: adm3.x.publicKey, s: adm3.s.publicKey }); // adm3 was no admin any more
    expect(await rot()).toEqual({ 1: false, 2: false, 3: false, 131: false });
    await recovery(); // a replacement (the first entry was made before the scopes existed)
    expect(await rot()).toEqual(on);
  });

  it("replaces a recovery-key wrap of the current epoch, an older epoch and 131 only after a newer recovery_key entry, once", async () => {
    const old = fill(90); old[1] = 2; old.writeUInt32BE(1, 2); // a scope 2 value sealed under epoch 1 keeps that epoch's wraps
    await s.db.query("UPDATE person SET first_name_ct = $2 WHERE id = $1", [adm.personId, old]);
    await clear();
    const who = [adm, adm2, adm3, co];
    expect((await put(adm, [...who.map((w) => wrap(adm, D, 2, 2, w.accountId)), wrap(adm, D, 2, 2, null)])).statusCode).toBe(204);
    await recovery(); // newer than every stored wrap
    const cases = [[2, 2], [2, 1], [131, 1]] as const;
    const resend = async (): Promise<Buffer[]> => {
      const ws = cases.map(([sc, ep]) => wrap(adm, D, sc, ep, null));
      expect((await put(adm, ws)).statusCode).toBe(204);
      return ws.map((w) => Buffer.from(w.wrapped, "base64url"));
    };
    const stored = async () => Promise.all(cases.map(([sc, ep]) => crk(sc, ep)));
    const before = await stored();
    const first = await resend(); // the stored wraps are older than the latest entry: replaced, the older epoch and 131 too
    expect(await stored()).toEqual(first);
    expect(first[0].equals(before[0])).toBe(false);
    await resend(); // the stored wraps are newer now: a resend changes nothing
    expect(await stored()).toEqual(first);
  });

  it("takes a recovery-key wrap only when it signs the prefix of the latest crk.pk (ADR 0023)", async () => {
    const old = crkPrefix.get(D)!;
    await recovery();
    expect(crkPrefix.get(D)).not.toEqual(old);
    const stale = (o: Parameters<typeof wrap>[5]) => put(adm, [wrap(adm, D, 2, 1, null, o)]);
    expect((await stale({ signed: old })).json()).toMatchObject({ status: 409, code: "roster_stale" });
    expect((await stale({ signed: Buffer.alloc(16) })).json()).toMatchObject({ status: 409, code: "roster_stale" });
    const w = wrap(adm, D, 2, 1, null);
    expect((await put(adm, [w])).statusCode).toBe(204);
    expect((await crk(2, 1)).equals(Buffer.from(w.wrapped, "base64url"))).toBe(true);
  });

  it("leaves recovery-key wraps unchanged without a newer recovery_key entry", async () => {
    // A club without any recovery_key entry: the wraps stay, and so does the answer.
    const E = (await s.db.query("INSERT INTO club (slug, name) VALUES ('norec', 'Ohne') RETURNING id")).rows[0].id;
    const a = await keyed("eadm", "{coach,club_admin}");
    await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [E, a.personId]);
    await s.db.query("UPDATE login_session SET club_id = $1 WHERE account_id = $2", [E, a.accountId]);
    const e = rosterEntry(a, E, { seq: 1, prev: ZERO, account: a.accountId, roles: ["club_admin"], x: a.x.publicKey, s: a.s.publicKey });
    expect((await a.req("POST", "/club/roster", e.body)).statusCode).toBe(201);
    const r1 = rosterEntry(a, E, { seq: 2, prev: e.hash, kind: "recovery_key", account: NILA, roles: [], x: randomBytes(32) }); // the first recovery key does not count as newer than the wraps
    expect((await a.req("POST", "/club/roster", r1.body)).statusCode).toBe(201);
    const w1 = wrap(a, E, 1, 1, null);
    expect((await put(a, [wrap(a, E, 1, 1, a.accountId), w1])).statusCode).toBe(204);
    expect((await put(a, [wrap(a, E, 1, 1, null)])).statusCode).toBe(204);
    expect((await s.db.query("SELECT wrapped FROM club_key_wrap WHERE club_id = $1 AND account_id IS NULL", [E])).rows[0].wrapped).toEqual(Buffer.from(w1.wrapped, "base64url"));
  });

  it("still adds older-epoch member wraps after the replacement, and wraps only to the key the roster lists", async () => {
    await add(co2);
    expect((await put(adm, [wrap(adm, D, 2, 2, co2.accountId), wrap(adm, D, 2, 1, co2.accountId)])).statusCode).toBe(204); // current and older epoch
    await next(adm, { account: co3.accountId, roles: ["coach"], x: sodium.crypto_box_keypair().publicKey, s: co3.s.publicKey }); // the roster lists another x key than co3's account key
    for (const [sc, ep] of [[2, 2], [2, 1]]) expect((await put(adm, [wrap(adm, D, sc, ep, co3.accountId)])).statusCode, `epoch ${ep}`).toBe(400);
    const e3 = (who: Who[]) => [...who.map((w) => wrap(adm, D, 2, 3, w.accountId)), wrap(adm, D, 2, 3, null)];
    expect((await put(adm, e3([adm, adm2, adm3, co, co2, co3]))).statusCode).toBe(400); // a new epoch too
    expect((await put(adm, e3([adm, adm2, adm3, co, co2]))).statusCode).toBe(204);
  });

  it("refuses a member_added for a member and a role_changed that swaps a key", async () => {
    const e = (o: Partial<Parameters<typeof rosterEntry>[2]>) => rosterEntry(adm, D, { seq: seq + 1, prev: head, account: co.accountId, roles: ["coach"], x: co.x.publicKey, s: co.s.publicKey, ...o });
    for (const [name, o] of [["member_added", {}], ["x_pk", { kind: "role_changed", x: sodium.crypto_box_keypair().publicKey }], ["s_pk", { kind: "role_changed", s: sodium.crypto_sign_keypair().publicKey }]] as const)
      expect((await adm.req("POST", "/club/roster", e(o).body)).statusCode, name).toBe(400);
    await next(adm, { kind: "member_removed", account: co.accountId, roles: [], x: co.x.publicKey, s: co.s.publicKey });
    expect((await adm.req("POST", "/club/roster", e({ kind: "role_changed" }).body)).statusCode, "removed").toBe(400);
    await add(co); // added again after removal
  });
});

// One story: each test builds on the roster and the wraps that the ones before it left.
describe("signatures of the vectors", { shuffle: false }, () => {
  // The vector club: an admin who signed roster entries 1 to 3, a second admin (4 and 5) and a coach, with the keys of the roster.
  const V = vectors.club_roster.club_id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") as string;
  const entries = vectors.club_roster.entries as { entry: any; canonical: string; sig: string }[];
  let a1: Who, a2: Who, c1: Who;
  const hexOf = (e: any) => ({ x: e.x_pk, s: e.s_pk });
  beforeAll(async () => {
    await s.db.query("INSERT INTO club (id, slug, name) VALUES ($1, 'vectors', 'Vektor') ON CONFLICT DO NOTHING", [V]);
    const mk = async (name: string, id: string, roles: string, keys: { x: string; s: string }) => {
      await s.db.query("INSERT INTO account (id, username, email, email_verified_at, password_hash) SELECT $1, $2, $2 || '@getu.test', now(), password_hash FROM account WHERE username = 'marco'", [id, name]);
      await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, $2, $3, $4::text[], 'Tu')", [V, name, id, roles]);
      await s.db.query("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, '\\x00')", [id, Buffer.from(keys.x, "hex"), Buffer.from(keys.s, "hex"), randomBytes(64)]);
      return { name, accountId: id, req: await as(s.app, name, "v2") } as Who;
    };
    a1 = await mk("va1", entries[0].entry.account_id, "{club_admin}", hexOf(entries[0].entry));
    a2 = await mk("va2", entries[2].entry.account_id, "{club_admin}", hexOf(entries[2].entry));
    c1 = await mk("vc1", entries[4].entry.account_id, "{coach}", hexOf(entries[4].entry));
  });
  const send = (w: Who, e: { canonical: string; sig: string }) => w.req("POST", "/club/roster", { entry: b64(Buffer.from(e.canonical, "hex")), sig: b64(Buffer.from(e.sig, "hex")) });

  it("accepts the five roster entries, with their canonical bytes and hash chain, and refuses the fork and the coach's entry", async () => {
    const who = [a1, a1, a1, a2, a2];
    for (const [i, e] of entries.entries()) {
      const r = await send(who[i], e);
      expect(r.statusCode, `entry ${i + 1}: ${r.body}`).toBe(201);
    }
    expect((await send(a1, vectors.club_roster.fork)).json()).toMatchObject({ status: 409, code: "roster_stale" });
    expect((await send(a1, vectors.club_roster.entry_6_by_coach)).statusCode).toBe(400); // a valid signature, but not by the caller
    expect((await send(c1, vectors.club_roster.entry_6_by_coach)).statusCode).toBe(403); // the coach is no admin
    expect((await a1.req("GET", "/club/roster")).json().entries).toHaveLength(5);
  });

  it("accepts the wraps signed in the vectors and refuses the ones that were tampered with", async () => {
    const wraps = vectors.club_key_wrap as { name: string; scope: number; epoch: number; account_id: string | null; wrapped: string; sig: string }[];
    const input = (n: string) => { const w = wraps.find((x) => x.name === n)!; return { scope: w.scope, epoch: w.epoch, accountId: w.account_id && w.account_id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"), wrapped: b64(Buffer.from(w.wrapped, "hex")), sig: b64(Buffer.from(w.sig, "hex")) }; };
    // epoch 1 of `people` does not exist yet and needs wraps for both admins: the vectors hold only one member and the recovery key
    expect((await a1.req("PUT", "/club/keys", { wraps: [input("wrap_member"), input("wrap_recovery_key")] })).json()).toMatchObject({ status: 409, code: "wraps_incomplete" });
    await s.db.query("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 2, 1)", [V]);
    expect((await a1.req("PUT", "/club/keys", { wraps: [input("wrap_member"), input("wrap_recovery_key")] })).statusCode).toBe(204);
    expect((await a1.req("PUT", "/club/keys", { wraps: [input("wrap_recovery_zero_signed")] })).json()).toMatchObject({ status: 409, code: "roster_stale" });
    for (const n of ["wrap_wrong_scope", "wrap_wrong_account_id", "wrap_signed_by_member", "wrap_suite_2"]) expect((await a1.req("PUT", "/club/keys", { wraps: [input(n)] })).statusCode, n).toBe(400);
    expect((await a1.req("PUT", "/club/keys", { wraps: [input("wrap_wrong_epoch")] })).statusCode).toBe(400); // epoch 2 under the signature of epoch 1
    expect((await c1.req("GET", "/club/keys")).json().wraps).toHaveLength(1);
  });

  it("accepts the escrow signature of the vectors", async () => {
    const e = vectors.escrow.find((x: any) => x.name === "escrow");
    const body = { sealedCrk: b64(Buffer.from(e.sealed_crk, "hex")), sig: b64(Buffer.from(e.sig, "hex")) };
    expect((await a1.req("PUT", "/club/escrow", body)).statusCode).toBe(204);
  });

  it("refuses the escrow signature of the vectors in a club other than the one it was made for", async () => {
    const wrong = vectors.escrow.find((x: any) => x.name === "escrow_wrong_club");
    const W = wrong.club_id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") as string;
    // a1 as club_admin of a second club, by a roster row carrying its keys (the rows are made as the superuser)
    await s.db.query("INSERT INTO club (id, slug, name) VALUES ($1, 'wrongclub', 'Falsch') ON CONFLICT DO NOTHING", [W]);
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'va1', $2, '{club_admin}', 'Tu')", [W, a1.accountId]);
    const e = entries[0];
    await s.db.query("INSERT INTO club_roster (club_id, seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES ($1, 1, $2, 'member_added', '{club_admin}', $3, $4, $5, $2)", [W, a1.accountId, Buffer.from(e.entry.x_pk, "hex"), Buffer.from(e.canonical, "hex"), Buffer.from(e.sig, "hex")]);
    const t = randomBytes(32).toString("base64url");
    await s.db.query("INSERT INTO login_session (token_hash, account_id, club_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [sha256(t), a1.accountId, W]);
    const body = { sealedCrk: b64(Buffer.from(wrong.sealed_crk, "hex")), sig: b64(Buffer.from(wrong.sig, "hex")) };
    const r = await s.app.inject({ method: "PUT", url: "/api/v2/club/escrow", payload: body, cookies: { getu_session: t } });
    expect(r.statusCode, r.body).toBe(400);
  });

  it("keeps the club's rows out of reach of other clubs and of a request without club", async () => {
    const count = (t: string) => `SELECT count(*)::int AS n FROM ${t}`;
    for (const t of ["club_roster", "club_key_wrap", "club_scope", "club_escrow"]) {
      expect((await withClub(s.appDb, s.clubId, (c) => c.query(`${count(t)} WHERE club_id = $1`, [V]))).rows[0].n, t).toBe(0);
      expect((await withClub(s.appDb, V, (c) => c.query(count(t)))).rows[0].n, t).toBeGreaterThan(0);
      expect((await s.appDb.query(count(t))).rows[0].n, t).toBe(0);
    }
    await expect(withClub(s.appDb, s.clubId, (c) => c.query("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 3, 1)", [V]))).rejects.toThrow(/row-level security/);
    const lea = await as(s.app, "lea", "v2");
    const mine = (await lea("GET", "/club/roster")).json().entries as { signerAccountId: string }[];
    expect(mine.length).toBe((await s.db.query("SELECT count(*)::int AS n FROM club_roster WHERE club_id = $1", [s.clubId])).rows[0].n);
    expect(mine.some((e) => [a1.accountId, a2.accountId].includes(e.signerAccountId))).toBe(false);
  });
});

describe("self-signature of the vector account key", () => {
  it("accepts the keys of the vector for their account and refuses an altered one", async () => {
    const k = vectors.account_key;
    const id = k.account_id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") as string;
    await s.db.query("INSERT INTO account (id, username, email, email_verified_at, password_hash) SELECT $1, 'vak', 'vak@getu.test', now(), password_hash FROM account WHERE username = 'marco'", [id]);
    await s.db.query("INSERT INTO person (name, account_id, roles, section) VALUES ('vak', $1, '{coach}', 'Tu')", [id]);
    const req = await as(s.app, "vak", "v2");
    await s.db.query("UPDATE account SET password_hash = $2 WHERE id = $1", [id, HASH]);
    const body = (o: Record<string, unknown> = {}) => ({ suite: 1, xPk: b64(Buffer.from(k.ik_x_pk, "hex")), sPk: b64(Buffer.from(k.ik_s_pk, "hex")), sig: b64(Buffer.from(k.sig, "hex")), sealAmk: b64(randomBytes(105)), unlocks: [unlock()], currentAuthKey: b64(AUTH), ...o });
    const flipped = Buffer.from(k.sig, "hex"); flipped[0] ^= 1;
    expect((await req("PUT", "/account/key", body({ sig: b64(flipped) }))).statusCode).toBe(400);
    expect((await req("PUT", "/account/key", body({ xPk: b64(randomBytes(32)) }))).statusCode).toBe(400);
    expect((await req("PUT", "/account/key", body())).statusCode).toBe(200);
  });
});

describe("privacy agreement", () => {
  // Every other account of the file would have to accept the version first.
  afterAll(() => s.db.query("DELETE FROM platform_setting WHERE key = 'privacyVersion'"));
  it("has no current version until the setting exists, then records the acceptance with the channel", async () => {
    const w = await person("pr1", "{coach}", { "x-client": "web/1.0.0" });
    expect((await w.req("GET", "/me/privacy")).json()).toEqual({ current: null, accepted: null, acceptedAt: null });
    expect((await w.req("PUT", "/me/privacy", { version: "2026-12" })).json()).toMatchObject({ status: 409, code: "privacy_version_stale" });
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('privacyVersion', to_jsonb('2026-12'::text))");
    expect((await w.req("GET", "/me/privacy")).json()).toMatchObject({ current: "2026-12", accepted: null });
    expect((await w.req("PUT", "/me/privacy", { version: "2026-11" })).statusCode).toBe(409);
    expect((await w.req("PUT", "/me/privacy", { version: "2026-12" })).statusCode).toBe(204);
    expect((await w.req("PUT", "/me/privacy", { version: "2026-12" })).statusCode).toBe(204); // once more: nothing changes
    expect((await w.req("GET", "/me/privacy")).json()).toMatchObject({ current: "2026-12", accepted: "2026-12", acceptedAt: expect.any(String) });
    expect((await s.db.query("SELECT channel FROM privacy_acceptance WHERE account_id = $1", [w.accountId])).rows).toEqual([{ channel: "web" }]);
    // append-only for the API's connection, and no foreign key: the proof outlives the account
    const g = async (p: string) => (await s.appDb.query("SELECT has_table_privilege('getu_app', 'privacy_acceptance', $1) AS ok", [p])).rows[0].ok;
    expect([await g("UPDATE"), await g("DELETE")]).toEqual([false, false]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM information_schema.table_constraints WHERE table_name = 'privacy_acceptance' AND constraint_type = 'FOREIGN KEY' AND table_schema = current_schema()")).rows[0].n).toBe(0);
  });
});
