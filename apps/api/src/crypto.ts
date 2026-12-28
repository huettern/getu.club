import type { FastifyInstance } from "fastify";
import { audit } from "./audit.js";
import type { Config } from "./app.js";
import { auditLockout, auth, COOKIE, countFailure, lockedOut, lockLeft } from "./auth.js";
import { deleteAccount } from "./clubs.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { getSodium, hashAuthKey, isAuthKeyHash, sha256, verifyAuthKey } from "./password.js";
import { getSettings } from "./settings.js";
import { checkCt, fixed32, keyedAdmins, SPECS, specOf } from "./sealed.js";

// The routes of api/v2/crypto.yaml (ADR 0020; rules in docs/security/crypto-spec.md §4, §6, §7). The server never sees a password, the account master key (`amk`), a scope key or a private key: it stores public keys and ciphertext,
// and checks at the trust boundary what keeps one buggy or hostile member from breaking the chain for everyone. Clients verify everything again.

const bad = () => new HttpError(400, "validation");
const NIL = "00000000-0000-0000-0000-000000000000";
/** Roles that take part in the roster; the others (participant) have no key. */
const RELEVANT = ["coach", "head_coach", "club_admin", "js_coach"];

/** The scope ids an entitled member holds keys for (crypto spec §3): coach and head coach `club` (1) and `people` (2), club admin all, J+S coach `js` (3) and the blind index key (131). */
export const entitled = (roles: string[]) => {
  const s = new Set<number>();
  if (roles.includes("coach") || roles.includes("head_coach")) [1, 2].forEach((x) => s.add(x));
  if (roles.includes("club_admin")) [1, 2, 3, 131].forEach((x) => s.add(x));
  if (roles.includes("js_coach")) [3, 131].forEach((x) => s.add(x));
  return s;
};

/** A role change or removal that takes scopes from a member deletes that member's wraps of them and asks for a new epoch (crypto spec §6.4). Call inside the club's transaction. */
export async function dropLostScopes(c: Q, accountId: string | null, before: string[], after: string[]) {
  const kept = entitled(after);
  const lost = [...entitled(before)].filter((s) => !kept.has(s));
  if (!accountId || !lost.length) return;
  await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))"); // A new epoch in flight finishes first, so it cannot clear `rotate` again.
  await c.query("DELETE FROM club_key_wrap WHERE account_id = $1 AND scope = ANY($2)", [accountId, lost]);
  await c.query("UPDATE club_scope SET rotate = true WHERE scope = ANY($1) AND scope <> 131", [lost]); // bk_js is never rotated
}

export const bytesProp = { type: "string", pattern: "^[A-Za-z0-9_-]*$", maxLength: 4096 };
const unlockProps = { method: { type: "string", enum: ["password", "passkey", "recovery"] }, methodId: { type: "string", maxLength: 1400 }, wrapped: bytesProp };
const unlockIn = { type: "object", additionalProperties: false, required: ["method", "methodId", "wrapped"], properties: unlockProps };
const int = (minimum: number) => ({ type: "integer", minimum, maximum: 2147483647 });

/** Base64url without padding, in its one canonical spelling, of `len` bytes when given. */
export const dec = (s: string, len?: number) => {
  const b = Buffer.from(s, "base64url");
  if (b.toString("base64url") !== s || (len !== undefined && b.length !== len)) throw bad();
  return b;
};
export const enc = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const uuid16 = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");
export const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
export const text = (s: string) => Buffer.from(s, "utf8");
export const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/** `wrapped` of an amk wrap (crypto spec §4.1): suite byte 1, nonce 24, amk 32 and tag 16. */
const checkUnlock = (u: { method: string; methodId: string; wrapped: string }) => {
  const wrapped = dec(u.wrapped, 73);
  if (wrapped[0] !== 1) throw bad();
  if (u.method === "passkey") { if (!u.methodId) throw bad(); dec(u.methodId); } else if (u.methodId) throw bad();
  return { method: u.method, methodId: u.methodId, wrapped };
};
/** An old epoch with no ciphertext left in any field has no use: its wraps go, the recovery key's too (spec §6.4). Call under the club's exclusive `club_keys` lock. */
async function pruneOldEpochs(c: Q) {
  for (const { scope, epoch } of (await c.query("SELECT w.scope, w.epoch FROM club_key_wrap w JOIN club_scope s ON s.scope = w.scope WHERE w.epoch < s.epoch AND w.scope < 100 GROUP BY w.scope, w.epoch")).rows as { scope: number; epoch: number }[]) {
    let used = false;
    for (const f of SPECS.filter((x) => x.scope === scope)) used ||= !!(await c.query(`SELECT 1 FROM ${f.from} WHERE t.${f.ct} IS NOT NULL AND sealed_epoch(t.${f.ct}) = $1 LIMIT 1`, [epoch])).rowCount;
    if (!used) await c.query("DELETE FROM club_key_wrap WHERE scope = $1 AND epoch = $2", [scope, epoch]);
  }
}

const upsertUnlock = (c: Q, accountId: string, u: { method: string; methodId: string; wrapped: Buffer }) =>
  c.query("INSERT INTO account_unlock (account_id, method, method_id, wrapped) VALUES ($1, $2, $3, $4) ON CONFLICT (account_id, method, method_id) DO UPDATE SET wrapped = EXCLUDED.wrapped, created_at = now() RETURNING id, method, method_id, wrapped, created_at", [accountId, u.method, u.methodId, u.wrapped]);
const unlockOut = (r: any) => ({ id: r.id, method: r.method, methodId: r.method_id, wrapped: enc(r.wrapped), createdAt: r.created_at });
const UNLOCKS = "SELECT id, method, method_id, wrapped, created_at FROM account_unlock WHERE account_id = $1 ORDER BY created_at, id";
const keyOut = (k: any, unlocks: any[]) => ({ suite: k.suite, xPk: enc(k.x_pk), sPk: enc(k.s_pk), sig: enc(k.sig), sealAmk: enc(k.seal_amk), unlocks: unlocks.map(unlockOut), createdAt: k.created_at });
const KEY = "SELECT suite, x_pk, s_pk, sig, seal_amk, created_at FROM account_key WHERE account_id = $1";

/** The latest roster entry per account (not the recovery key): who the chain says holds which key and roles. */
export const rosterState = async (c: Q) => new Map((await c.query("SELECT DISTINCT ON (account_id) account_id, kind, roles, x_pk, entry FROM club_roster WHERE kind <> 'recovery_key' ORDER BY account_id, seq DESC")).rows.map((r) => [r.account_id as string, r]));

/** Takes the club's roster lock, then checks the signer against the chain (crypto spec §6.3 «Server checks»): the latest entry of the caller lists `club_admin` and the caller's `ik_s.pk`, and is not `member_removed`. */
export const lockSigner = async (c: Q, key: { s_pk: Buffer }, accountId: string) => {
  await c.query("SELECT pg_advisory_xact_lock(hashtext('club_roster:' || current_setting('app.club_id')))");
  const roster = await rosterState(c);
  const r = roster.get(accountId);
  if (!r || r.kind === "member_removed" || !r.roles.includes("club_admin") || JSON.parse(r.entry.toString()).s_pk !== key.s_pk.toString("hex")) throw new HttpError(403, "forbidden");
  return roster;
};
export function cryptoRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const account = { preValidation: auth(db, undefined, false) };
  const admin = { preValidation: auth(db, "club_admin") };
  const coach = { preValidation: auth(db, "coach") };

  /** The caller's key, 409 `key_missing` without one. */
  const needKey = async (accountId: string) => {
    const k = (await db.query(KEY, [accountId])).rows[0];
    if (!k) throw new HttpError(409, "key_missing");
    return k;
  };

  /** `currentAuthKey` checked like a login: 401 `invalid_credentials` counted for the lockout, 429 while locked. Only an `$argon2id$` verifier can be checked. */
  const checkAuthKey = async (accountId: string, authKey: Buffer) => {
    const a = (await db.query("SELECT lower(coalesce(email, username, id::text)) AS login, password_hash FROM account WHERE id = $1", [accountId])).rows[0];
    const st = await getSettings(db);
    const left = await lockLeft(db, a.login, st);
    if (left) throw lockedOut(left);
    if (a.password_hash && (await verifyAuthKey(a.password_hash, authKey))) return void (await db.query("DELETE FROM login_attempt WHERE login = $1", [a.login]));
    const failures = await tx(db, (c) => countFailure(c, a.login, st), {});
    if (failures === st.maxFailedLogins) await auditLockout(db, a.login, failures, st);
    throw failures >= st.maxFailedLogins ? lockedOut(st.lockMinutes * 60) : new HttpError(401, "invalid_credentials");
  };

  // --- account key and unlock rows

  api.get("/account/key", account, async (req) => {
    const id = req.user!.accountId;
    const k = (await db.query(KEY, [id])).rows[0];
    if (!k) throw new HttpError(404, "key_missing");
    return keyOut(k, (await db.query(UNLOCKS, [id])).rows);
  });

  api.put("/account/key", {
    ...account,
    schema: { body: { type: "object", additionalProperties: false, required: ["suite", "xPk", "sPk", "sig", "sealAmk", "unlocks", "currentAuthKey"], properties: {
      suite: int(1), xPk: bytesProp, sPk: bytesProp, sig: bytesProp, sealAmk: bytesProp, unlocks: { type: "array", minItems: 1, maxItems: 20, items: unlockIn }, currentAuthKey: bytesProp } } },
  }, async (req) => {
    const id = req.user!.accountId;
    const b = req.body as { suite: number; xPk: string; sPk: string; sig: string; sealAmk: string; unlocks: { method: string; methodId: string; wrapped: string }[]; currentAuthKey: string };
    const hash = (await db.query("SELECT password_hash FROM account WHERE id = $1", [id])).rows[0].password_hash as string | null;
    if (!hash || !isAuthKeyHash(hash)) throw new HttpError(409, "password_upgrade_required"); // The client asks for the reset mail; it never sends the password.
    const sodium = await getSodium();
    const [xPk, sPk, sig] = [dec(b.xPk, 32), dec(b.sPk, 32), dec(b.sig, 64)];
    const sealAmk = dec(b.sealAmk, 105); // nonce 24, account_secrets 65 and tag 16
    if (b.suite !== 1 || !sodium.crypto_sign_verify_detached(sig, Buffer.concat([text("getu/v1/pk|"), uuid16(id), xPk, sPk]), sPk)) throw bad();
    const unlocks = b.unlocks.map(checkUnlock);
    if (new Set(unlocks.map((u) => `${u.method}|${u.methodId}`)).size !== unlocks.length || !unlocks.some((u) => u.method !== "passkey")) throw bad();
    await checkAuthKey(id, dec(b.currentAuthKey, 32));
    return tx(db, async (c) => {
      await c.query("SELECT 1 FROM account WHERE id = $1 FOR UPDATE", [id]);
      const had = (await c.query("SELECT EXISTS (SELECT 1 FROM account_key WHERE account_id = $1) AS key, EXISTS (SELECT 1 FROM account_unlock WHERE account_id = $1 AND method = 'password') AS pw", [id])).rows[0];
      if (had.key && had.pw) throw new HttpError(409, "key_exists");
      if (had.key) {
        // After a reset (crypto spec §4.4): the old pair goes with its unlock rows and its club key wraps, in every club the account is in.
        await c.query("DELETE FROM account_key WHERE account_id = $1", [id]);
        await c.query("DELETE FROM account_unlock WHERE account_id = $1", [id]);
        for (const m of (await c.query("SELECT DISTINCT club_id FROM person WHERE account_id = $1", [id])).rows) {
          await c.query("SELECT set_config('app.club_id', $1, true)", [m.club_id]);
          await c.query("DELETE FROM club_key_wrap WHERE account_id = $1", [id]);
        }
      }
      await c.query("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, $2, $3, $4, $5, $6)", [id, b.suite, xPk, sPk, sig, sealAmk]);
      for (const u of unlocks) await upsertUnlock(c, id, u);
      return keyOut((await c.query(KEY, [id])).rows[0], (await c.query(UNLOCKS, [id])).rows);
    }, { accountId: id });
  });

  api.put("/account/password", {
    ...account,
    schema: { body: { type: "object", additionalProperties: false, required: ["currentAuthKey", "password", "wrapped"], properties: {
      currentAuthKey: bytesProp, wrapped: bytesProp,
      password: { type: "object", additionalProperties: false, required: ["salt", "opsLimit", "memLimit", "authKey"], properties: { salt: bytesProp, opsLimit: { enum: [3] }, memLimit: { enum: [67108864] }, authKey: bytesProp } } } } },
  }, async (req, reply) => {
    const id = req.user!.accountId;
    const b = req.body as { currentAuthKey: string; wrapped: string; password: { salt: string; opsLimit: number; memLimit: number; authKey: string } };
    await needKey(id); // First: an account without a key has no unlock row to replace.
    const [salt, authKey, current] = [dec(b.password.salt, 16), dec(b.password.authKey, 32), dec(b.currentAuthKey, 32)];
    const { wrapped } = checkUnlock({ method: "password", methodId: "", wrapped: b.wrapped });
    await checkAuthKey(id, current);
    const hash = await hashAuthKey(authKey);
    await tx(db, async (c) => {
      await c.query("UPDATE account SET password_hash = $2, pw_salt = $3, pw_ops = $4, pw_mem = $5 WHERE id = $1", [id, hash, salt, b.password.opsLimit, b.password.memLimit]);
      await upsertUnlock(c, id, { method: "password", methodId: "", wrapped });
      await c.query("DELETE FROM login_session WHERE account_id = $1 AND token_hash <> $2", [id, sha256(req.cookies[COOKIE]!)]);
    }, { accountId: id });
    return reply.status(204).send();
  });

  api.put("/account/unlocks", { ...account, schema: { body: unlockIn } }, async (req) => {
    const id = req.user!.accountId;
    const u = checkUnlock(req.body as { method: string; methodId: string; wrapped: string });
    return tx(db, async (c) => {
      await c.query("SELECT 1 FROM account WHERE id = $1 FOR UPDATE", [id]);
      if (!(await c.query("SELECT 1 FROM account_key WHERE account_id = $1", [id])).rowCount) throw new HttpError(409, "key_missing");
      // A password change has its own route; a password row appears here only when a reset deleted it.
      if (u.method === "password" && (await c.query("SELECT 1 FROM account_unlock WHERE account_id = $1 AND method = 'password'", [id])).rowCount) throw new HttpError(409, "unlock_exists");
      return unlockOut((await upsertUnlock(c, id, u)).rows[0]);
    }, { accountId: id });
  });

  api.delete("/account/unlocks/:id", { ...account, schema: { params: { type: "object", properties: { id: { type: "string", format: "uuid" } } } } }, async (req, reply) => {
    const accountId = req.user!.accountId;
    await tx(db, async (c) => {
      await c.query("SELECT 1 FROM account WHERE id = $1 FOR UPDATE", [accountId]); // Two deletes cannot both pass the check.
      const row = (await c.query("SELECT method FROM account_unlock WHERE id = $1 AND account_id = $2", [(req.params as { id: string }).id, accountId])).rows[0];
      if (!row) throw new HttpError(404, "not_found");
      // Only a reset by e-mail deletes the `password` row (crypto spec §4.4); of the other two fallbacks the last one stays.
      if (row.method === "password" || (row.method === "recovery" && (await c.query("SELECT count(*)::int AS n FROM account_unlock WHERE account_id = $1 AND method <> 'passkey'", [accountId])).rows[0].n === 1)) throw new HttpError(409, "last_fallback");
      await c.query("DELETE FROM account_unlock WHERE id = $1", [(req.params as { id: string }).id]);
    }, { accountId });
    return reply.status(204).send();
  });

  // --- club keys


  api.get("/club/keys", coach, async (req) => {
    const u = req.user!;
    const scopes = (await db.query("SELECT scope, epoch, rotate FROM club_scope ORDER BY scope")).rows;
    const wraps = (await db.query(
      `SELECT scope, epoch, account_id, wrapped, signer_account_id, sig FROM club_key_wrap
        WHERE scope = ANY($1) AND (account_id = $2 OR ($3 AND account_id IS NULL)) ORDER BY scope, epoch, account_id NULLS LAST`,
      [[...entitled(u.roles)], u.accountId, u.roles.includes("club_admin")])).rows;
    const esc = (await db.query("SELECT created_at, signer_account_id FROM club_escrow")).rows[0];
    return {
      scopes,
      wraps: wraps.map((w) => ({ scope: w.scope, epoch: w.epoch, accountId: w.account_id, wrapped: enc(w.wrapped), signerAccountId: w.signer_account_id, sig: enc(w.sig) })),
      keyedAdmins: await keyedAdmins(db), escrowAt: esc?.created_at ?? null, escrowBy: esc?.signer_account_id ?? null,
    };
  });

  /** Stores wraps; in the current epoch a member's wrap that is there already stays, and a recovery-key wrap (account null) is replaced only when stored before the latest `recovery_key` entry (ADR 0021 decision 3), else dropped; in a new epoch a duplicate is a 400. */
  const insertWraps = (c: Q, ws: { scope: number; epoch: number; accountId: string | null; wrapped: Buffer; sig: Buffer }[], signer: string, current: boolean) =>
    c.query(`INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) SELECT $1::smallint, $2::int, a, w, $5::uuid, s FROM unnest($3::uuid[], $4::bytea[], $6::bytea[]) AS t(a, w, s)${current ? " ON CONFLICT (club_id, scope, epoch, account_id) DO UPDATE SET wrapped = EXCLUDED.wrapped, signer_account_id = EXCLUDED.signer_account_id, sig = EXCLUDED.sig, created_at = now() WHERE club_key_wrap.account_id IS NULL AND club_key_wrap.created_at < (SELECT max(created_at) FROM club_roster WHERE kind = 'recovery_key')" : ""}`,
      [ws[0].scope, ws[0].epoch, ws.map((w) => w.accountId), ws.map((w) => w.wrapped), signer, ws.map((w) => w.sig)]);

  /** Members whose state differs from the roster, for an admin's client to verify (each account key's self-signature) and turn into signed entries. */
  const rosterTodo = async (q: Q) => {
    const persons = (await q.query("SELECT p.id, p.account_id, p.roles, k.x_pk, k.s_pk, k.sig FROM person p LEFT JOIN account_key k ON k.account_id = p.account_id WHERE p.account_id IS NOT NULL")).rows;
    const roster = await rosterState(q);
    const live = (id: string) => (roster.get(id)?.kind === "member_removed" ? undefined : roster.get(id));
    const out: object[] = [];
    for (const p of persons) {
      const roles = (p.roles as string[]).filter((r) => RELEVANT.includes(r)).sort();
      const r = live(p.account_id);
      const item = (action: string, key: boolean) => out.push({ personId: p.id, accountId: p.account_id, action, roles, xPk: key ? enc(p.x_pk) : null, sPk: key ? enc(p.s_pk) : null, sig: key ? enc(p.sig) : null });
      if (!roles.length) { if (r) out.push({ personId: p.id, accountId: p.account_id, action: "remove", roles: [], xPk: null, sPk: null, sig: null }); }
      else if (p.x_pk && !r) item("add", true);
      else if (p.x_pk && (!p.x_pk.equals(r!.x_pk) || enc(p.s_pk) !== Buffer.from(JSON.parse(r!.entry.toString()).s_pk, "hex").toString("base64url"))) item("key", true);
      else if (r && [...r.roles].sort().join() !== roles.join()) item("role", false);
    }
    for (const id of roster.keys()) if (live(id) && !persons.some((p) => p.account_id === id)) out.push({ personId: null, accountId: id, action: "remove", roles: [], xPk: null, sPk: null, sig: null });
    return out;
  };

  api.put("/club/keys", {
    ...admin,
    schema: { body: { type: "object", additionalProperties: false, required: ["wraps"], properties: { wraps: { type: "array", minItems: 1, maxItems: 1000, items: {
      type: "object", additionalProperties: false, required: ["scope", "epoch", "wrapped", "sig"],
      properties: { scope: { type: "integer", enum: [1, 2, 3, 131] }, epoch: int(1), accountId: { type: ["string", "null"], format: "uuid" }, wrapped: bytesProp, sig: bytesProp } } } } } },
  }, async (req, reply) => {
    const u = req.user!;
    const sodium = await getSodium();
    const key = await needKey(u.accountId);
    const sPk = key.s_pk as Buffer;
    const club = uuid16(u.clubId!);
    const wraps = (req.body as { wraps: { scope: number; epoch: number; accountId?: string | null; wrapped: string; sig: string }[] }).wraps.map((w) => {
      const wrapped = dec(w.wrapped, 81); // suite 1, then crypto_box_seal of a 32-byte key: 48 more than the key
      const sig = dec(w.sig, 64);
      const msg = (id: Buffer) => Buffer.concat([text("getu/v1/wrap|"), club, Buffer.from([w.scope]), u32(w.epoch), id, sodium.crypto_generichash(32, wrapped, null)]);
      // A recovery-key wrap signs the prefix of the roster's latest `crk.pk`, which only the transaction below can read (ADR 0023 decision 2).
      if (wrapped[0] !== 1 || (w.scope === 131 && w.epoch !== 1) || (w.accountId && !sodium.crypto_sign_verify_detached(sig, msg(uuid16(w.accountId)), sPk))) throw bad();
      return { scope: w.scope, epoch: w.epoch, accountId: w.accountId ?? null, wrapped, sig, msg };
    });
    if (new Set(wraps.map((w) => `${w.scope}|${w.epoch}|${w.accountId}`)).size !== wraps.length) throw bad();
    // The recovery wrap of an epoch outlives its last ciphertext when plaintext writes cleared it: prune first, in a transaction of its own, so the 409 below cannot undo it.
    await tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))");
      await pruneOldEpochs(c);
    });
    await tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))");
      const roster = await lockSigner(c, key, u.accountId);
      const crkPk = (await c.query("SELECT x_pk FROM club_roster WHERE kind = 'recovery_key' ORDER BY seq DESC LIMIT 1")).rows[0]?.x_pk as Buffer | undefined;
      // No recovery key yet, or a wrap signed for another one: the client read the roster before the newest entry (ADR 0023 decision 2).
      if (wraps.some((w) => !w.accountId && (!crkPk || !sodium.crypto_sign_verify_detached(w.sig, w.msg(crkPk.subarray(0, 16)), sPk)))) throw new HttpError(409, "roster_stale");
      const members = (await c.query("SELECT p.account_id AS id, p.roles, k.x_pk FROM person p JOIN account_key k ON k.account_id = p.account_id WHERE p.roles && $1", [RELEVANT])).rows as { id: string; roles: string[]; x_pk: Buffer }[];
      const groups = [...new Set(wraps.map((w) => `${w.scope}|${w.epoch}`))].map((g) => g.split("|").map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [scope, epoch] of groups) {
        const ws = wraps.filter((w) => w.scope === scope && w.epoch === epoch);
        // A recipient is an account with a person in this club entitled to the scope; the recovery key has no account.
        // A member's wrap goes to the key the roster lists for them, whatever the epoch: a wrap to any other key is refused (400) for the whole request.
        for (const w of ws) if (w.accountId) {
          const m = members.find((x) => x.id === w.accountId && entitled(x.roles).has(scope));
          if (!m || roster.get(m.id)?.kind === "member_removed" || !roster.get(m.id)?.x_pk.equals(m.x_pk)) throw bad();
        }
        const cur = (await c.query("SELECT epoch FROM club_scope WHERE scope = $1 FOR UPDATE", [scope])).rows[0]?.epoch as number | undefined;
        if (epoch === cur) {
          await insertWraps(c, ws, u.accountId, true);
          continue;
        }
        if (cur !== undefined && epoch < cur) {
          // An older epoch, for members to open what is still sealed under it (reseal), only while the epoch's recovery-key wrap, which goes last, is stored; that wrap is only ever replaced (insertWraps).
          if (!(await c.query("SELECT 1 FROM club_key_wrap WHERE scope = $1 AND epoch = $2 AND account_id IS NULL", [scope, epoch])).rowCount) throw new HttpError(409, "key_epoch_stale");
          await insertWraps(c, ws, u.accountId, true);
          continue;
        }
        if (epoch !== (cur ?? 0) + 1) throw new HttpError(409, "key_epoch_stale");
        // A new epoch reaches everyone whose roster key is their account key now, for the scopes their roles give both now and in the roster, and the recovery key; a key or role still waiting in `todo` does not block (ADR 0028).
        const need = members.filter((m) => entitled(m.roles).has(scope) && roster.get(m.id)?.kind !== "member_removed" && roster.get(m.id)?.x_pk.equals(m.x_pk) && entitled(roster.get(m.id)!.roles).has(scope)).map((m) => m.id);
        if (![...need, null].every((a) => ws.some((w) => w.accountId === a))) throw new HttpError(409, "wraps_incomplete");
        await c.query("INSERT INTO club_scope (scope, epoch) VALUES ($1, $2) ON CONFLICT (club_id, scope) DO UPDATE SET epoch = EXCLUDED.epoch, rotate = false", [scope, epoch]);
        await insertWraps(c, ws, u.accountId, false);
      }
    });
    return reply.status(204).send();
  });

  // --- reseal (ADR 0020 decision 4): the one-time encryption of plaintext values and the re-sealing of old epochs, by a club admin's client

  const table = (f: { from: string }) => f.from.split(" ")[0];
  /** Rows that need work: a plaintext value with no ciphertext, or a ciphertext of an epoch below the scope's current one. */
  const need = (f: (typeof SPECS)[number]) => `(${f.plain ? `(t.${f.ct} IS NULL AND ${f.plain} IS NOT NULL AND (${f.plain})::text <> '') OR ` : ""}(t.${f.ct} IS NOT NULL AND sealed_epoch(t.${f.ct}) < $1))`;
  const todo = (f: (typeof SPECS)[number]) => `FROM ${f.from} WHERE ${f.where ?? "true"} AND ${need(f)}`;

  // shortcut: support sessions don't exist yet; acting sessions get 403 via lowered roles, add an explicit support check with support grants (milestone M6.4)
  api.get("/club/reseal", { ...admin, schema: { querystring: { type: "object", properties: { limit: { type: "string", pattern: "^[0-9]{1,3}$" } } } } }, async (req) => {
    await needKey(req.user!.accountId);
    let room = Number((req.query as { limit?: string }).limit ?? 100), remaining = 0;
    if (room < 1 || room > 500) throw bad();
    const items: object[] = [];
    const epochs = new Map((await db.query("SELECT scope, epoch FROM club_scope")).rows.map((r) => [r.scope as number, r.epoch as number]));
    for (const f of SPECS) {
      const cur = epochs.get(f.scope);
      if (cur === undefined) continue; // No keys for the scope yet: nothing can be sealed.
      const n = (await db.query(`SELECT count(*)::int AS n ${todo(f)}`, [cur])).rows[0].n as number;
      if (room > 0 && n) {
        const rows = (await db.query(`SELECT t.id AS "rowId", t.xmin::text AS token, ${f.plain ? `CASE WHEN t.${f.ct} IS NULL THEN ${f.plain} END` : "NULL"} AS plain, b64u(t.${f.ct}) AS ct ${todo(f)} ORDER BY t.id LIMIT ${room}`, [cur])).rows;
        for (const r of rows) items.push({ field: f.field, rowId: r.rowId, token: r.token, plain: r.plain === null ? null : (f.fmt ? f.fmt(r.plain) : r.plain), ct: r.ct });
        room -= rows.length;
        remaining += n - rows.length;
      } else remaining += n;
    }
    return { items, remaining };
  });

  // shortcut: support sessions don't exist yet; acting sessions get 403 via lowered roles, add an explicit support check with support grants (milestone M6.4)
  api.put("/club/reseal", {
    ...admin,
    config: { tooLarge: true },
    schema: { body: { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", minItems: 1, maxItems: 500, items: {
      type: "object", additionalProperties: false, required: ["field", "rowId", "token", "ct"],
      properties: { field: { type: "string" }, rowId: { type: "string", format: "uuid" }, token: { type: "string", maxLength: 20 }, ct: { type: "string", minLength: 104, maxLength: 87382, pattern: "^[A-Za-z0-9_-]+$" }, bidx: bytesProp } } } } } },
  }, async (req) => {
    await needKey(req.user!.accountId);
    const body = (req.body as { items: { field: string; rowId: string; token: string; ct: string; bidx?: string }[] }).items;
    return tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))");
      // First pass: check and lock every row at its version; a row written below changes its own version, so a second item for it must not be judged after the first write.
      const ok: { f: (typeof SPECS)[number]; id: string; ct: Buffer; bidx?: Buffer }[] = [];
      for (const i of body) {
        const f = specOf(i.field);
        if (!f || (f.bidx ? i.bidx === undefined : i.bidx !== undefined)) throw bad();
        const ct = await checkCt(c, i.field, i.ct);
        const bidx = i.bidx === undefined ? undefined : fixed32(i.bidx);
        // Only a row that still needs work: a guessed token cannot overwrite a value of the current epoch.
        const r = (await c.query(`SELECT ${f.plain ? `(${f.plain} IS NOT NULL AND (${f.plain})::text <> '')` : "true"} AS has FROM ${f.from} WHERE t.id = $2 AND ${f.where ?? "true"} AND t.xmin::text = $3 AND ${need(f)} FOR UPDATE OF t`, [ct.readUInt32BE(2), i.rowId, i.token])).rows[0];
        if (!r) continue;
        if (!r.has) throw bad(); // A ciphertext without its plaintext.
        ok.push({ f, id: i.rowId, ct, bidx });
      }
      for (const w of ok) await c.query(`UPDATE ${table(w.f)} t SET ${w.f.ct} = $2${w.bidx ? `, ${w.f.bidx} = $3` : ""} WHERE t.id = $1`, [w.id, w.ct, ...(w.bidx ? [w.bidx] : [])]).catch((e) => { throw e.constraint === "person_club_js_number_bidx" ? new HttpError(409, "js_number_taken") : e; });
      await pruneOldEpochs(c);
      return { written: ok.length, skipped: body.length - ok.length };
    });
  });

  // --- roster

  api.get("/club/roster", { ...coach, schema: { querystring: { type: "object", properties: { after: { type: "string", pattern: "^[0-9]{1,9}$" } } } } }, async (req) => {
    const u = req.user!;
    const after = Number((req.query as { after?: string }).after ?? 0);
    const entries = (await db.query("SELECT seq, entry, sig, signer_account_id, created_at FROM club_roster WHERE seq > $1 ORDER BY seq", [after])).rows
      .map((r) => ({ seq: r.seq, entry: enc(r.entry), sig: enc(r.sig), signerAccountId: r.signer_account_id, createdAt: r.created_at }));
    return { entries, todo: u.roles.includes("club_admin") ? await rosterTodo(db) : [] };
  });

  const HEX32 = /^[0-9a-f]{64}$/;
  const KINDS = ["member_added", "role_changed", "member_removed", "key_changed", "recovery_key"];
  api.post("/club/roster", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["entry", "sig"], properties: { entry: bytesProp, sig: bytesProp } } } }, async (req, reply) => {
    const u = req.user!;
    const sodium = await getSodium();
    const key = await needKey(u.accountId);
    const sPk = key.s_pk as Buffer;
    const b = req.body as { entry: string; sig: string };
    const raw = dec(b.entry);
    const sig = dec(b.sig, 64);
    let e: any;
    try { e = JSON.parse(raw.toString("utf8")); } catch { throw bad(); }
    const recovery = e?.kind === "recovery_key";
    // Exactly the keys of crypto spec §6.3, in their canonical spelling (sorted, no spaces).
    const ok = e && typeof e === "object" && !Array.isArray(e)
      && Object.keys(e).sort().join() === "account_id,at,kind,prev_hash,roles,s_pk,seq,x_pk"
      && Number.isSafeInteger(e.seq) && e.seq >= 1 && e.seq <= 2147483647 && KINDS.includes(e.kind) && HEX32.test(e.prev_hash) && HEX32.test(e.x_pk) && HEX32.test(e.s_pk)
      && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(e.account_id) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(e.at)
      && Array.isArray(e.roles) && e.roles.length <= 8 && e.roles.every((r: unknown) => typeof r === "string" && /^[a-z_]{1,30}$/.test(r))
      && (recovery ? e.account_id === NIL : e.account_id !== NIL) && (e.kind === "member_removed" || recovery ? e.roles.length === 0 : true)
      && JSON.stringify(sortKeys(e)) === raw.toString("utf8");
    if (!ok) throw bad();
    const msg = Buffer.concat([text("getu/v1/roster|"), uuid16(u.clubId!), raw]);
    // Not the caller's signature: only the release with the club sheet may pass (ADR 0028), checked against the chain below.
    const release = !sodium.crypto_sign_verify_detached(sig, msg, sPk);
    if (release && !(e.kind === "key_changed" && e.account_id === u.accountId && e.seq > 1)) throw bad();
    return tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))"); // Before the roster lock, as in PUT /club/keys: a new epoch in flight must not clear `rotate` again (ADR 0021 decision 2).
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_roster:' || current_setting('app.club_id')))");
      const head = (await c.query("SELECT seq, entry FROM club_roster ORDER BY seq DESC LIMIT 1")).rows[0];
      const headHash = head ? Buffer.from(sodium.crypto_generichash(32, Buffer.concat([Buffer.from(JSON.parse(head.entry.toString()).prev_hash, "hex"), head.entry]), null)).toString("hex") : "0".repeat(64);
      if (e.seq !== (head?.seq ?? 0) + 1 || e.prev_hash !== headHash) throw new HttpError(409, "roster_stale"); // The client reads the roster again and retries.
      let roster: Awaited<ReturnType<typeof lockSigner>> | undefined;
      if (e.seq === 1) {
        // The founding entry is the caller's own, as club_admin, with the caller's keys (the same rule clients apply to the chain).
        if (e.kind !== "member_added" || e.account_id !== u.accountId || !e.roles.includes("club_admin") || e.x_pk !== key.x_pk.toString("hex") || e.s_pk !== sPk.toString("hex")) throw bad();
      } else {
        if (release) {
          // In place of lockSigner, whose key the caller lost: a listed admin, same roles, own account key, signed with the latest `crk_s`.
          roster = await rosterState(c);
          const r = roster.get(u.accountId);
          const crk = (await c.query("SELECT entry FROM club_roster WHERE kind = 'recovery_key' ORDER BY seq DESC LIMIT 1")).rows[0];
          const crkS: string | undefined = crk && JSON.parse(crk.entry.toString()).s_pk; // Stored entries from before ADR 0028 have none: no release, and no fallback to an older one.
          if (!r || r.kind === "member_removed" || !r.roles.includes("club_admin") || [...r.roles].sort().join() !== [...e.roles].sort().join()
            || e.x_pk !== key.x_pk.toString("hex") || e.s_pk !== sPk.toString("hex")
            || !crkS || !sodium.crypto_sign_verify_detached(sig, msg, Buffer.from(crkS, "hex"))) throw new HttpError(403, "forbidden");
        } else roster = await lockSigner(c, key, u.accountId);
        // Clients refuse for good a chain with such an entry for an account the roster has not seen (it is append-only), so one buggy client must not write it.
        if (["role_changed", "key_changed", "member_removed"].includes(e.kind) && !(await c.query("SELECT 1 FROM club_roster WHERE account_id = $1 LIMIT 1", [e.account_id])).rowCount) throw bad();
        // A member_added is for a new or removed account, a role_changed keeps the keys: a key swap goes by key_changed, which sets `rotate` for an admin.
        const cur = roster.get(e.account_id);
        if (e.kind === "member_added" && cur && cur.kind !== "member_removed") throw bad();
        if (e.kind === "role_changed" && cur && (cur.kind === "member_removed" || cur.x_pk.toString("hex") !== e.x_pk || JSON.parse(cur.entry.toString()).s_pk !== e.s_pk)) throw bad();
      }
      // ADR 0021 decision 2, from the state before the entry: an admin leaves, is demoted or changes key, or the club recovery key is replaced.
      const was = roster?.get(e.account_id);
      const wasAdmin = !!was && was.kind !== "member_removed" && was.roles.includes("club_admin");
      if ((wasAdmin && (e.kind === "member_removed" || e.kind === "key_changed" || (e.kind === "role_changed" && !e.roles.includes("club_admin"))))
        || (recovery && (await c.query("SELECT 1 FROM club_roster WHERE kind = 'recovery_key' LIMIT 1")).rowCount)) await c.query("UPDATE club_scope SET rotate = true WHERE scope IN (1, 2, 3)");
      const r = (await c.query("INSERT INTO club_roster (seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING created_at", [e.seq, e.account_id, e.kind, e.roles, Buffer.from(e.x_pk, "hex"), raw, sig, u.accountId])).rows[0];
      if (release) await audit(c, u, "system", "roster.sheet_release");
      reply.status(201);
      return { seq: e.seq, entry: b.entry, sig: b.sig, signerAccountId: u.accountId, createdAt: r.created_at };
    });
  });

  // --- escrow

  api.put("/club/escrow", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["sealedCrk", "sig"], properties: { sealedCrk: bytesProp, sig: bytesProp } } } }, async (req, reply) => {
    const u = req.user!;
    const sodium = await getSodium();
    const key = await needKey(u.accountId);
    const b = req.body as { sealedCrk: string; sig: string };
    const sealed = dec(b.sealedCrk, 81); // suite 1, then crypto_box_seal of the 32-byte crk.sk
    const sig = dec(b.sig, 64);
    if (sealed[0] !== 1 || !sodium.crypto_sign_verify_detached(sig, Buffer.concat([text("getu/v1/escrow|"), uuid16(u.clubId!), sodium.crypto_generichash(32, sealed, null)]), key.s_pk)) throw bad();
    await tx(db, async (c) => {
      await lockSigner(c, key, u.accountId);
      await c.query("INSERT INTO club_escrow (sealed_crk, signer_account_id, sig) VALUES ($1, $2, $3) ON CONFLICT (club_id) DO UPDATE SET sealed_crk = EXCLUDED.sealed_crk, signer_account_id = EXCLUDED.signer_account_id, sig = EXCLUDED.sig, created_at = now()", [sealed, u.accountId, sig]);
      await audit(c, u, "system", "escrow.on");
    });
    return reply.status(204).send();
  });

  api.delete("/club/escrow", admin, async (req, reply) => {
    await tx(db, async (c) => {
      if ((await c.query("DELETE FROM club_escrow")).rowCount) await audit(c, req.user!, "system", "escrow.off");
    });
    return reply.status(204).send();
  });

  // --- deleting the own account (ADR 0027)

  api.post("/account/deletion", { ...account, schema: { body: { type: "object", additionalProperties: false, required: ["currentAuthKey"], properties: { currentAuthKey: bytesProp, deleteClubs: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" } } } } } }, async (req, reply) => {
    const id = req.user!.accountId;
    const b = req.body as { currentAuthKey: string; deleteClubs?: string[] };
    const hash = (await db.query("SELECT password_hash FROM account WHERE id = $1", [id])).rows[0].password_hash as string | null;
    if (!hash || !isAuthKeyHash(hash)) throw new HttpError(409, "password_upgrade_required");
    await checkAuthKey(id, dec(b.currentAuthKey, 32));
    await deleteAccount(db, id, (b.deleteClubs ?? []).map((x) => x.toLowerCase()), cfg.publicUrl);
    return reply.clearCookie(COOKIE, { path: "/" }).status(204).send();
  });

  // --- privacy agreement

  const current = async () => ((await db.query("SELECT value #>> '{}' AS v FROM platform_setting WHERE key = 'privacyVersion'")).rows[0]?.v ?? null) as string | null;

  api.get("/me/privacy", account, async (req) => {
    const a = (await db.query("SELECT version, accepted_at FROM privacy_acceptance WHERE account_id = $1 ORDER BY accepted_at DESC, version DESC LIMIT 1", [req.user!.accountId])).rows[0];
    return { current: await current(), accepted: a?.version ?? null, acceptedAt: a?.accepted_at ?? null };
  });

  api.put("/me/privacy", { ...account, schema: { body: { type: "object", additionalProperties: false, required: ["version"], properties: { version: { type: "string", minLength: 1, maxLength: 40 } } } } }, async (req, reply) => {
    const { version } = req.body as { version: string };
    if ((await current()) !== version) throw new HttpError(409, "privacy_version_stale"); // Also while no version is set: there is nothing to accept.
    const channel = /^(web|android|ios)\//.exec(String(req.headers["x-client"] ?? ""))?.[1] ?? "unknown";
    await db.query("INSERT INTO privacy_acceptance (account_id, version, channel) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [req.user!.accountId, version, channel]);
    return reply.status(204).send();
  });
}

/** Deletes the proofs of acceptance of accounts closed more than 3 years ago (data inventory, `privacy_acceptance`). Needs the owner connection: the API role cannot delete them. A proof inserted after its account row was deleted has no closure stamp from the trigger, so the job stamps it first. */
export const purgeClosedAcceptances = async (owner: Q, at: Date) => {
  await owner.query("UPDATE privacy_acceptance p SET closed_at = now() WHERE closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM account a WHERE a.id = p.account_id)");
  return (await owner.query("DELETE FROM privacy_acceptance WHERE closed_at < $1::timestamptz - interval '3 years'", [at])).rowCount ?? 0;
};
