import type { FastifyInstance, FastifyRequest } from "fastify";
import { auth, COOKIE } from "./auth.js";
import { accountName } from "./clubs.js";
import { now } from "./clock.js";
import type { Config } from "./app.js";
import { bytesProp, dec, enc, lockSigner, sortKeys, text, u32, uuid16 } from "./crypto.js";
import { requestScope, tx, withClub, type Db, type Q, logErr } from "./db.js";
import { HttpError } from "./errors.js";
import { getSodium, sha256 } from "./password.js";

// ADR 0024 decisions 2 to 4, crypto spec §9: grants, support sessions, the grant log and the support access log.

/** What a request under a support binding carries from `auth` to the log hooks. */
export type Support = { grantId: string; clubId: string; accountId: string; name: string; active: boolean; scopes: number[]; /** Length of a JSON array answer; unset for any other. */ rows?: number; /** The request appended its own row in its own transaction. */ logged?: boolean };

const LOGS = { grant: "club_grant_log", access: "club_support_access_log" } as const;
type Log = keyof typeof LOGS;
const ZERO = Buffer.alloc(32);
const bad = () => new HttpError(400, "validation");
const forbidden = () => new HttpError(403, "forbidden");
const iso = (d: Date) => d.toISOString();
/** RFC 3339 UTC with `Z` and no fraction (the grant log). */
const isoS = (d: Date) => iso(d).replace(".000Z", "Z");

/** `hash = BLAKE2b-256(prev_hash || entry)` (spec §9). */
export const chainHash = (sodium: Awaited<ReturnType<typeof getSodium>>, prev: Uint8Array, entry: string) =>
  Buffer.from(sodium.crypto_generichash(32, Buffer.concat([prev, Buffer.from(entry)]), null));

const lockLog = (c: Q, log: Log) => c.query("SELECT pg_advisory_xact_lock(hashtext('club_log:' || $1 || ':' || current_setting('app.club_id')))", [log]);

/** Appends one entry to the club's chain (call inside a transaction of that club): the head is the last entry, or the anchor when pruning left none, or 32 zero bytes. `cols` are the query copies of the entry's fields. */
async function append(c: Q, log: Log, e: Record<string, unknown>, at: Date, cols: Record<string, unknown>) {
  await lockLog(c, log);
  const t = LOGS[log];
  const head = (await c.query(`SELECT seq, hash FROM ${t} ORDER BY seq DESC LIMIT 1`)).rows[0] ?? (await c.query("SELECT seq, hash FROM club_log_anchor WHERE log = $1", [log])).rows[0] ?? { seq: 0, hash: ZERO };
  const seq = Number(head.seq) + 1;
  const entry = JSON.stringify(sortKeys({ ...e, seq, prev_hash: head.hash.toString("hex") }));
  const names = Object.keys(cols);
  await c.query(`INSERT INTO ${t} (seq, at, entry, hash, ${names.join(", ")}) VALUES ($1, $2, $3, $4, ${names.map((_, i) => `$${i + 5}`).join(", ")})`, [seq, at, entry, chainHash(await getSodium(), head.hash, entry), ...Object.values(cols)]);
  return { seq, entry };
}

/** The access-log row of a request under a binding, from what the request is (never a body, a query value or a header). */
const appendAccess = (c: Q, req: FastifyRequest, sp: Support, status: number, rows: number) => {
  const at = now();
  return append(c, "access", {
    grant_id: sp.grantId, account_id: sp.accountId, account_name: sp.name, at: iso(at), method: req.method, route: (req.routeOptions.url ?? "").replace(/^\/api\/v2/, ""),
    params: sortKeys((req.params ?? {}) as Record<string, unknown>), query: Object.keys((req.query ?? {}) as object).sort(), status, rows,
  }, at, { grant_id: sp.grantId, account_id: sp.accountId });
};

/** A change under a binding (`DELETE /support/session`, `DELETE /auth/session`) commits with its own access-log row, or neither. Without a binding it is a plain transaction. */
export async function withOwnLog(req: FastifyRequest, db: Db, status: number, fn: (c: Q) => Promise<unknown>) {
  const sp = req.support;
  await tx(db, async (c) => {
    await fn(c);
    if (sp) await appendAccess(c, req, sp, status, 1);
  });
  if (sp) sp.logged = true;
}

type GrantRow = { grant_id: string; scopes: number[]; until: Date; entry: string; ended: boolean };
/** The grant's `grant` entry and whether an `end` entry exists (call in the grant's club). */
const grantRow = async (c: Q, id: string) => (await c.query(
  "SELECT g.grant_id, g.scopes, g.until, g.entry, EXISTS (SELECT 1 FROM club_grant_log e WHERE e.kind = 'end' AND e.grant_id = g.grant_id) AS ended FROM club_grant_log g WHERE g.kind = 'grant' AND g.grant_id = $1", [id])).rows[0] as GrantRow | undefined;
const isActive = (g: GrantRow | undefined) => !!g && !g.ended && g.until > now();

/** Ends a grant in the club of `c`: the `end` entry, its wraps gone, its scopes marked for rotation (spec §9 «End»). False when it has ended already; 404 when unknown. */
export async function endGrant(c: Q, grantId: string, accountId: string | null, at: Date) {
  await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))"); // A new epoch in flight finishes first, so it cannot clear `rotate` again.
  await lockLog(c, "grant");
  const g = await grantRow(c, grantId);
  if (!g) throw new HttpError(404, "not_found");
  if (g.ended) return false;
  await append(c, "grant", { kind: "end", grant_id: grantId, account_id: accountId, at: isoS(at) }, at, { kind: "end", grant_id: grantId, account_id: accountId });
  await c.query("DELETE FROM club_grant_wrap WHERE grant_id = $1", [grantId]);
  await c.query("UPDATE login_session SET support_grant_id = NULL, club_id = NULL WHERE support_grant_id = $1", [grantId]); // the support session ends with its grant
  await c.query("UPDATE club_scope SET rotate = true WHERE scope = ANY($1) AND scope <> 131", [g.scopes]); // bk_js is never rotated
  return true;
}

/** Writes the `end` entry of every grant whose `until` has passed (run once a minute on the app connection; access is refused from `until` on regardless). shortcut: one query per club and minute, upgrade when the platform has thousands of clubs. */
export async function endExpiredGrants(db: Db, at: Date) {
  for (const { id } of (await db.query("SELECT id FROM club")).rows) {
    await withClub(db, id, async (c) => {
      for (const r of (await c.query("SELECT grant_id FROM club_grant_log g WHERE kind = 'grant' AND until <= $1 AND NOT EXISTS (SELECT 1 FROM club_grant_log e WHERE e.kind = 'end' AND e.grant_id = g.grant_id)", [at])).rows) await endGrant(c, r.grant_id, null, at);
    });
  }
}
export const startGrantWorker = (db: Db, log: (e: unknown) => void = (e) => console.error(logErr(e))) => {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await endExpiredGrants(db, now()); } catch (e) { log(e); } finally { busy = false; }
  }, 60_000).unref();
};

/**
 * The retention job (owner connection, the API role cannot delete log rows): per club and log it deletes the prefix `seq <= n`, `n` the highest seq such that every entry up to it is older than 2 years
 * (`at` follows the server clock, which can step back, so not the highest old seq), and anchors entry `n` in the same transaction.
 */
export async function pruneLogs(owner: Db, at: Date) {
  for (const { id } of (await owner.query("SELECT id FROM club")).rows) {
    for (const log of Object.keys(LOGS) as Log[]) {
      // The owner may be a superuser, which row-level security does not bind, so every statement names the club.
      await withClub(owner, id, async (c) => {
        await lockLog(c, log);
        const t = LOGS[log];
        const n = (await c.query(`SELECT coalesce(min(seq) FILTER (WHERE at >= $1::timestamptz - interval '2 years') - 1, max(seq)) AS n FROM ${t} WHERE club_id = $2`, [at, id])).rows[0].n;
        const last = n && (await c.query(`SELECT hash FROM ${t} WHERE club_id = $1 AND seq = $2`, [id, n])).rows[0];
        if (!last) return; // nothing old at the front
        await c.query(`DELETE FROM ${t} WHERE club_id = $1 AND seq <= $2`, [id, n]);
        await c.query("INSERT INTO club_log_anchor (club_id, log, seq, hash) VALUES ($1, $2, $3, $4) ON CONFLICT (club_id, log) DO UPDATE SET seq = EXCLUDED.seq, hash = EXCLUDED.hash", [id, log, n, last.hash]);
      });
    }
  }
}

/** Operations a support session may call without a chosen club (the others need one). */
const OPEN = new Set(["GET /me", "GET /support/session", "DELETE /support/session", "DELETE /auth/session"]);

/**
 * The pipeline of ADR 0024 decision 4, called by `auth` before anything else for a session bound to a grant: (1) the allow-list, (2) GET and HEAD only, (3) `support_inactive`.
 * `s` is the session row: an inactive grant hides the club from it. Sets `req.support`, which the log hooks need for refused requests too.
 */
export async function supportGate(req: FastifyRequest, db: Db, s: { accountId: string; platformAdmin: boolean; supportGrantId: string; clubId: string | null }, club: boolean | "optional") {
  const url = req.routeOptions.url ?? "";
  requestScope.getStore()!.clubId = s.clubId ?? undefined; // reads the grant; every later query of the request runs in the bound club
  const g = s.clubId ? await grantRow(db, s.supportGrantId) : undefined;
  const sp: Support = req.support = { grantId: s.supportGrantId, clubId: s.clubId ?? "", accountId: s.accountId, name: await accountName(db, s.accountId), active: isActive(g), scopes: g?.scopes ?? [] };
  const key = `${req.method === "HEAD" ? "GET" : req.method} ${url.replace(/^\/api\/v2/, "")}`;
  if (!s.platformAdmin || !s.clubId || !url.startsWith("/api/v2/") || key === "GET /club/reseal" || key === "GET /calendar/feeds" || (club !== true && !OPEN.has(key))) throw forbidden(); // v1 has no support session
  if (req.method !== "GET" && req.method !== "HEAD" && !OPEN.has(key)) throw forbidden();
  if (!sp.active) {
    if (club === true) throw new HttpError(403, "support_inactive");
    s.clubId = null;
  }
}

/** Counts the rows of a JSON array answer, and appends the access-log row before the response leaves; a row that cannot be written turns the answer into 500 without a body. */
export function supportHooks(app: FastifyInstance, db: Db) {
  app.addHook("preSerialization", async (req, _reply, payload) => {
    if (req.support && Array.isArray(payload)) req.support.rows = payload.length;
    return payload;
  });
  app.addHook("onSend", async (req, reply, payload) => {
    const sp = req.support;
    if (!sp || sp.logged) return payload;
    try {
      await tx(db, (c) => appendAccess(c, req, sp, reply.statusCode, sp.rows ?? (reply.statusCode >= 200 && reply.statusCode < 300 ? 1 : 0)), { clubId: sp.clubId });
    } catch (e) {
      req.log.error(e);
      reply.status(500).removeHeader("content-type");
      return "";
    }
    return payload;
  });
}

const GRANT_KEYS = "grant_id,reason,scopes,support_pk,until";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DAY = 86400_000;
const page = { type: "object", properties: { after: { type: "string", pattern: "^[0-9]{1,15}$" }, limit: { type: "string", pattern: "^[0-9]{1,4}$" } } };

export function supportRoutes(api: FastifyInstance, db: Db, cfg: Pick<Config, "supportPk">) {
  const admin = { preValidation: auth(db, "club_admin") };
  const platform = { preValidation: auth(db, "platform", false) };

  /** `seq` above `after`, oldest first, with the anchor (spec §9, `LogEntry`). */
  const read = async (req: FastifyRequest, log: Log) => {
    const q = req.query as { after?: string; limit?: string };
    const limit = Math.min(Number(q.limit ?? 500) || 500, 1000);
    const t = LOGS[log];
    const join = log === "grant" ? 'LEFT JOIN person p ON p.account_id = l.account_id' : "";
    const rows = (await db.query(`SELECT l.seq, l.entry, ${log === "grant" ? "p.id" : "NULL::uuid"} AS "personId" FROM ${t} l ${join} WHERE l.seq > $1 ORDER BY l.seq LIMIT $2`, [q.after ?? 0, limit])).rows;
    const a = (await db.query("SELECT seq, hash FROM club_log_anchor WHERE log = $1", [log])).rows[0];
    return { entries: rows.map((r) => ({ seq: Number(r.seq), entry: enc(Buffer.from(r.entry)), personId: r.personId })), anchor: a ? { seq: Number(a.seq), hash: enc(a.hash) } : null };
  };
  const summary = (g: { entry: string }) => {
    const e = JSON.parse(g.entry);
    return { grantId: e.grant_id, scopes: e.grant.scopes, until: e.grant.until, reason: e.grant.reason, grantedBy: e.account_id };
  };
  /** Grants of the club of `c` that have not ended and not expired, soonest end first. */
  const active = async (c: Q) => (await c.query("SELECT g.entry FROM club_grant_log g WHERE g.kind = 'grant' AND g.until > $1 AND NOT EXISTS (SELECT 1 FROM club_grant_log e WHERE e.kind = 'end' AND e.grant_id = g.grant_id) ORDER BY g.until", [now()])).rows;

  api.get("/club/grants", { ...admin, schema: { querystring: page } }, async (req) => ({ ...(await read(req, "grant")), active: (await active(db)).map(summary) }));
  api.get("/club/support-log", { ...admin, schema: { querystring: page } }, (req) => read(req, "access"));

  api.post("/club/grants", {
    ...admin,
    schema: { body: { type: "object", additionalProperties: false, required: ["grant", "sig", "wraps"], properties: {
      grant: bytesProp, sig: bytesProp,
      wraps: { type: "array", minItems: 1, maxItems: 3, items: { type: "object", additionalProperties: false, required: ["scope", "epoch", "wrapped", "sig"], properties: { scope: { type: "integer", minimum: 1, maximum: 3 }, epoch: { type: "integer", minimum: 1, maximum: 2147483647 }, wrapped: bytesProp, sig: bytesProp } } } } } },
  }, async (req, reply) => {
    const u = req.user!;
    const b = req.body as { grant: string; sig: string; wraps: { scope: number; epoch: number; wrapped: string; sig: string }[] };
    const sodium = await getSodium();
    const raw = dec(b.grant);
    const sig = dec(b.sig, 64);
    let g: any;
    try { g = JSON.parse(raw.toString("utf8")); } catch { throw bad(); }
    const t = now().getTime();
    const until = typeof g?.until === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(g.until) ? new Date(g.until) : null;
    // Exactly the keys of spec §9 in their canonical spelling, and the server's rules for each value.
    const ok = g && typeof g === "object" && !Array.isArray(g) && Object.keys(g).sort().join() === GRANT_KEYS && JSON.stringify(sortKeys(g)) === raw.toString("utf8")
      && typeof g.grant_id === "string" && UUID.test(g.grant_id)
      && Array.isArray(g.scopes) && g.scopes.length > 0 && g.scopes.every((x: unknown, i: number) => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 3 && (i === 0 || (x as number) > g.scopes[i - 1]))
      && until && !isNaN(+until) && isoS(until) === g.until && +until > t && +until <= t + 7 * DAY + 60_000
      && typeof g.reason === "string" && g.reason.length > 0 && g.reason.length <= 500 && g.reason === g.reason.trim()
      && typeof g.support_pk === "string" && !!cfg.supportPk && g.support_pk === cfg.supportPk;
    if (!ok) throw bad();
    const scopes: number[] = g.scopes;
    const key = (await db.query("SELECT s_pk FROM account_key WHERE account_id = $1", [u.accountId])).rows[0];
    if (!key) throw new HttpError(409, "key_missing");
    // One wrap per granted scope and no other, 81 bytes of suite 1, signed in the context of a grant wrap (§9).
    if (b.wraps.length !== scopes.length || !scopes.every((s) => b.wraps.some((w) => w.scope === s))) throw bad();
    const wraps = b.wraps.map((w) => {
      const wrapped = dec(w.wrapped, 81);
      const signed = Buffer.concat([text("getu/v1/grant-wrap|"), uuid16(u.clubId!), uuid16(g.grant_id), Buffer.from([w.scope]), u32(w.epoch), Buffer.from(sodium.crypto_generichash(32, wrapped, null))]);
      if (wrapped[0] !== 1 || !sodium.crypto_sign_verify_detached(dec(w.sig, 64), signed, key.s_pk)) throw bad();
      return { ...w, wrapped, sig: dec(w.sig, 64) };
    });
    return tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))"); // Before the roster lock, as in PUT /club/keys: the epochs stay as checked.
      await lockSigner(c, key, u.accountId);
      if (!sodium.crypto_sign_verify_detached(sig, Buffer.concat([text("getu/v1/grant|"), uuid16(u.clubId!), raw]), key.s_pk)) throw forbidden();
      await lockLog(c, "grant");
      if ((await c.query("SELECT 1 FROM club_grant_log WHERE grant_id = $1", [g.grant_id])).rowCount) throw new HttpError(409, "id_taken");
      const epochs = new Map((await c.query("SELECT scope, epoch FROM club_scope WHERE scope = ANY($1)", [scopes])).rows.map((r) => [r.scope as number, r.epoch as number]));
      if (wraps.some((w) => epochs.get(w.scope) !== w.epoch)) throw new HttpError(409, "key_epoch_stale");
      const at = now();
      // The id is unique across clubs, which RLS hides from the check above: the index decides.
      const e = await append(c, "grant", { kind: "grant", grant_id: g.grant_id, account_id: u.accountId, at: isoS(at), grant: g, sig: sig.toString("hex") }, at, { kind: "grant", grant_id: g.grant_id, account_id: u.accountId, scopes, until })
        .catch((x) => { throw x?.code === "23505" ? new HttpError(409, "id_taken") : x; });
      for (const w of wraps) await c.query("INSERT INTO club_grant_wrap (grant_id, scope, epoch, wrapped, sig, signer_account_id) VALUES ($1, $2, $3, $4, $5, $6)", [g.grant_id, w.scope, w.epoch, w.wrapped, w.sig, u.accountId]);
      reply.status(201);
      return { seq: e.seq, entry: enc(Buffer.from(e.entry)), personId: u.id };
    });
  });

  api.delete("/club/grants/:id", admin, async (req, reply) => {
    await tx(db, (c) => endGrant(c, (req.params as { id: string }).id, req.user!.accountId, now()));
    return reply.status(204).send();
  });

  // --- the support team

  /** The grant in whichever club has it: grants are club rows, the platform admin knows only the id. shortcut: one query per club, upgrade when the platform has thousands of clubs. */
  const findGrant = async (id: string) => {
    for (const club of (await db.query("SELECT id, name FROM club")).rows) {
      const g = await withClub(db, club.id, (c) => grantRow(c, id));
      if (g) return { club: club as { id: string; name: string }, g };
    }
  };
  const session = async (club: { id: string; name: string }, g: GrantRow) => {
    const e = JSON.parse(g.entry);
    const wraps = (await withClub(db, club.id, (c) => c.query("SELECT scope, epoch, wrapped, sig FROM club_grant_wrap WHERE grant_id = $1 ORDER BY scope", [g.grant_id]))).rows;
    return { clubId: club.id, clubName: club.name, active: isActive(g), grant: enc(Buffer.from(JSON.stringify(e.grant))), sig: enc(Buffer.from(e.sig, "hex")), signerAccountId: e.account_id, wraps: wraps.map((w) => ({ scope: w.scope, epoch: w.epoch, wrapped: enc(w.wrapped), sig: enc(w.sig) })) };
  };

  api.get("/support/grants", platform, async () => {
    const out: any[] = [];
    for (const club of (await db.query("SELECT id, name FROM club")).rows)
      for (const g of await withClub(db, club.id, active)) out.push({ ...summary(g), clubId: club.id, clubName: club.name });
    return out.sort((a, b) => (a.until < b.until ? -1 : 1));
  });

  api.get("/support/session", platform, async (req) => {
    const sp = req.support;
    const f = sp && (await findGrant(sp.grantId));
    if (!f) throw new HttpError(404, "not_found");
    return session(f.club, f.g);
  });

  api.post("/support/session", { ...platform, schema: { body: { type: "object", additionalProperties: false, required: ["grantId"], properties: { grantId: { type: "string", format: "uuid" } } } } }, async (req) => {
    const f = await findGrant((req.body as { grantId: string }).grantId);
    if (!f) throw new HttpError(404, "not_found");
    if (!isActive(f.g)) throw new HttpError(403, "support_inactive");
    await db.query("UPDATE login_session SET support_grant_id = $2, club_id = $3, acting_role = NULL, acting_person_id = NULL, acting_until = NULL WHERE token_hash = $1", [sha256(req.cookies[COOKIE]!), f.g.grant_id, f.club.id]);
    return session(f.club, f.g);
  });

  api.delete("/support/session", { preValidation: auth(db, undefined, false) }, async (req, reply) => {
    await withOwnLog(req, db, 204, (c) => c.query("UPDATE login_session SET support_grant_id = NULL, club_id = NULL WHERE token_hash = $1 AND support_grant_id IS NOT NULL", [sha256(req.cookies[COOKIE]!)]));
    return reply.status(204).send();
  });
}
