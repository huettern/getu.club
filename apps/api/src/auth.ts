import { randomBytes, randomUUID } from "node:crypto";
import { now, zurichToday } from "./clock.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "./app.js";
import { audit } from "./audit.js";
import { linkMail, mailReady, queueMail } from "./mail.js";
import { requestScope, tx, withAccount, withClub, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { getSodium, hashAuthKey, hashPassword, isAuthKeyHash, KDF, newToken, passwordProblem, sha256, verifyAuthKey, verifyPassword } from "./password.js";
import { accountName, insertClub } from "./clubs.js";
import { FEATURES, keyArea } from "./features.js";
import { CLUB, invitePerson, LEADER_ROLES, lockNames, namePart, removePerson, roleText, sharedAccount, taken, updatePerson, when } from "./people.js";
import { isV2Api } from "./edge.js";
import { bidxProp, ctCols, ctProp, idTaken, sealedBody, sealedPerson } from "./sealed.js";
import { isV2, rolesFromV1, rolesToV1 } from "./codes.js";
import { getClientMinimums, getSettings, type Settings } from "./settings.js";
import { supportGate, withOwnLog, type Support } from "./support.js";

/** `id` is the person in the chosen club; while no club is chosen (`clubId` null) it is the account id and `roles` is empty. */
export type User = { id: string; accountId: string; name: string; username: string | null; email: string | null; emailVerified: boolean; roles: string[]; section: string; platformAdmin: boolean; clubId: string | null; /** The role this session acts with (ADR 0022); `roles` is then `[actingRole]`, `[coach, js_coach]` for `js_coach`. */ actingRole?: string | null; /** The real person while this session acts as another one (ADR 0025); `id`, `name`, `roles` and `section` are then the other's. `logged`: `audit` has written a line of this request. */ actor?: { id: string; name: string; logged?: boolean }; /** The API key of this request (ADR 0031). `logged` as for `actor`. */ apiKey?: { id: string; logged?: boolean } };
declare module "fastify" {
  interface FastifyRequest {
    user?: User;
    /** The chosen club's switched-on features; set by `auth` on club routes. */
    features?: string[];
    /** The chosen club's packets; set by `auth` on club routes. */
    packets?: string[];
    /** Set by `auth` when the session is bound to a support grant (ADR 0024). */
    support?: Support;
  }
}

/** The value committed in .env.dev; production refuses it. */
export const DEV_PRELOGIN_SECRET = "getu-dev-prelogin-secret-not-for-prod";
/** BLAKE2b takes keys of 16 to 64 bytes; a longer one would make only unknown e-mails fail, which is the oracle `prelogin` must not be. */
export const assertPreloginSecret = (cfg: Pick<Config, "appEnv" | "preloginSecret">) => {
  const n = Buffer.byteLength(cfg.preloginSecret);
  if (n < 16 || n > 64) throw new Error("Refusing to start: PRELOGIN_SECRET must be 16 to 64 bytes.");
  if (cfg.preloginSecret.startsWith("change-me")) throw new Error("Refusing to start: PRELOGIN_SECRET is the placeholder of .env.prod.example.");
  if (cfg.appEnv === "prod" && cfg.preloginSecret === DEV_PRELOGIN_SECRET) throw new Error("Refusing to start: PRELOGIN_SECRET is the committed development value.");
};
/** Routes of /api/v2 that work before the privacy agreement is accepted, so an account can log in and accept it (`PUT /me/privacy`); `/platform/settings` stays open (platform admin only) so the gate can always be switched off. */
const PRIVACY_OPEN = /^\/api\/v2\/(auth\/|me$|me\/privacy$|account\/deletion$|platform\/settings$|healthz$)/;

const RANK: Record<string, number> = { coach: 1, head_coach: 2, club_admin: 3 };
/** Routes that see the real person with the held roles while the session acts (ADR 0025), so one can always switch or stop. */
const OWN = /^(\S+ \/api\/v[12]\/me\/(acting-[^/]+|club)|DELETE \/api\/v[12]\/(me\/devices\/:token|auth\/session))$/;
/** Changes of the account or of one's own devices, refused while acting as a person. */
const OWN_ACCOUNT = /^\/api\/v2\/(account\/|me\/(email|preferences|devices)$)/;
const DAY = 86400_000;
export const COOKIE = "getu_session";
const CLUB_SQL = 'SELECT id, slug, name, logo IS NOT NULL AS "hasLogo", features, status FROM club WHERE id = $1';
const me = async (q: Q, u: User) => ({
  id: u.id, name: u.name, username: u.username, email: u.email, emailVerified: u.emailVerified, usernameLoginUntil: (await getSettings(q)).usernameLoginUntil,
  roles: rolesToV1(u.roles), ...(isV2() ? { accountId: u.accountId, actingRole: u.actingRole ?? null, actingBy: u.actor ? { id: u.actor.id, name: u.actor.name } : null } : { section: u.section }), platformAdmin: u.platformAdmin, club: u.clubId ? (await q.query(CLUB_SQL, [u.clubId])).rows[0] : null,
});
const ACCOUNT = 'a.id AS "accountId", a.username, a.email, a.email_verified_at IS NOT NULL AS "emailVerified", a.platform_admin AS "platformAdmin"';
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Trimmed, lower-cased address; 400 when it does not look like one. */
export const cleanEmail = (s: string) => {
  const e = s.trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 200) throw new HttpError(400, "validation");
  return e;
};
/** The additional role that reads and writes J+S (Jugend+Sport) numbers, runs the NDS (Nationale Datenbank Sport) import and export and changes the season (no rank: it comes next to a coach role). */
export const isJs = (u: { roles: string[] }) => u.roles.includes("js_coach");
const top = (roles: string[]) => Math.max(0, ...roles.map((r) => RANK[r] ?? 0));
const canLogin = (roles: string[]) => roles.some((r) => r in RANK);
/** Whether a club admin may act as this person (ADR 0025): an account and a coach role, and no club admin (which also excludes oneself). */
const actable = (p: { accountId: string | null; roles: string[] } | undefined) => !!p?.accountId && canLogin(p.roles) && !p.roles.includes("club_admin");
/** The roles one may act with, from the held ones, in the order clients show them. */
const actingRoles = (held: string[]) => [...(top(held) > RANK.coach ? ["coach"] : []), ...(held.includes("club_admin") ? ["head_coach", "js_coach"] : [])];
const withRole = (role: string) => (role === "js_coach" ? ["coach", "js_coach"] : [role]);

/** Locks the session and, when it acts as a person, appends `acting.end` to that club's log. Call in the transaction of the change that ends the acting, before it, with the club scope of the session. */
const endActing = async (c: Q, tokenHash: string) => {
  const s = (await c.query("SELECT account_id, club_id, acting_person_id AS target FROM login_session WHERE token_hash = $1 FOR UPDATE", [tokenHash])).rows[0];
  if (!s?.target) return;
  const real = (await c.query("SELECT id FROM person WHERE account_id = $1 AND club_id = $2", [s.account_id, s.club_id])).rows[0];
  if (!real) return; // Removed from the club meanwhile: there is no person to log it for.
  await audit(c, real, "auth", "acting.end", { actingPersonId: s.target });
};

/** The person rows of one account in every club (needs the account scope), only those that may act (a coach role). */
const memberships = async (c: Q, accountId: string) =>
  (await c.query('SELECT p.id AS "personId", p.name, p.roles, p.section, c.id AS "clubId", c.slug, c.name AS "clubName", c.logo IS NOT NULL AS "hasLogo", c.features, c.status FROM person p JOIN club c ON c.id = p.club_id WHERE p.account_id = $1 ORDER BY c.name', [accountId])).rows.filter((m) => canLogin(m.roles));
type Membership = Awaited<ReturnType<typeof memberships>>[number];

/** The account's user in club `m`, or without a club (the name of the last opened club's person, else the first). */
const userOf = (a: Omit<User, "id" | "name" | "roles" | "section" | "clubId">, ms: Membership[], m?: Membership, last?: string | null): User =>
  m ? { ...a, id: m.personId, name: m.name, roles: m.roles, section: m.section, clubId: m.clubId, actingRole: null }
    : { ...a, id: a.accountId, name: (ms.find((x) => x.clubId === last) ?? ms[0])?.name ?? a.email ?? a.username ?? "", roles: [], section: "Tu", clubId: null };

/** Rights stay with people (ADR 0031): a key creates only coaches and participants and changes no role, address or login lock. Runs before the schema check, so the body may be anything. */
const changesRights = (req: FastifyRequest) => {
  const b = req.body as { roles?: unknown; email?: unknown; loginLocked?: unknown } | null | undefined;
  if (req.method === "POST" && req.routeOptions.url === "/api/v2/people") return !Array.isArray(b?.roles) || !b.roles.every((r) => r === "coach" || r === "participant");
  return req.method === "PATCH" && req.routeOptions.url === "/api/v2/people/:id" && (b?.roles !== undefined || b?.email !== undefined || b?.loginLocked !== undefined);
};

/**
 * preValidation: needs a session or an API key; with `role`, that role or a higher one (coach < head_coach < club_admin), or "platform" for a platform admin.
 * A club route (default) needs the session's chosen club (409 club_required otherwise) and runs its queries in that club; `club: false` is for routes that work before a club is chosen, "optional" uses the club when there is one.
 */
export const auth = (db: Db, role?: string, club: boolean | "optional" = true) => async (req: FastifyRequest) => {
  // A Bearer header makes it a key request (ADR 0031): never a fallback to the cookie, and a key's row has a prefix no cookie hash can have.
  const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
  const token = bearer ?? req.cookies[COOKIE];
  const tokenHash = bearer !== undefined ? `api:${sha256(bearer)}` : token && sha256(token);
  const row = tokenHash ? (await db.query(`SELECT ${ACCOUNT}, s.club_id AS "clubId", s.acting_role AS "actingRole", s.acting_person_id AS "actingPersonId", s.acting_until <= now() AS "actingOver", s.support_grant_id AS "supportGrantId", s.key_id AS "keyId", s.key_scopes AS "keyScopes", c.status AS "clubStatus", c.features, c.packets,
    pv.v AS "privacyVersion", EXISTS (SELECT 1 FROM privacy_acceptance x WHERE x.account_id = a.id AND x.version = pv.v) AS "privacyAccepted"
    FROM login_session s JOIN account a ON a.id = s.account_id LEFT JOIN club c ON c.id = s.club_id
    LEFT JOIN LATERAL (SELECT value #>> '{}' AS v FROM platform_setting WHERE key = 'privacyVersion') pv ON true WHERE s.token_hash = $1 AND s.expires_at > now() AND (s.key_id IS NULL OR NOT a.login_locked)`, [tokenHash])).rows[0] : undefined;
  if (!row) throw new HttpError(401, "unauthenticated");
  const { clubStatus, features, packets, privacyVersion, privacyAccepted, actingRole, actingPersonId, actingOver, keyId, keyScopes, ...s } = row;
  if (s.supportGrantId) await supportGate(req, db, s, club);
  const url = req.routeOptions.url ?? "";
  const reading = req.method === "GET" || req.method === "HEAD";
  const scoped = (area: string) => keyScopes.includes(`${area}:write`) || (reading && keyScopes.includes(`${area}:read`));
  if (keyId) {
    const area = url.startsWith("/api/v2/") ? keyArea(`${reading ? "GET" : req.method} ${url.slice("/api/v2".length).replace(/:(\w+)/g, "{$1}")}`) : null;
    if (!area || !scoped(area) || changesRights(req)) throw new HttpError(403, "forbidden");
    s.platformAdmin = false;
    s.apiKey = { id: keyId };
    await db.query("UPDATE login_session SET key_last_used_at = now() WHERE token_hash = $1", [tokenHash]);
  }
  if (privacyVersion && !privacyAccepted && url.startsWith("/api/v2/") && !PRIVACY_OPEN.test(url)) throw new HttpError(403, "privacy_acceptance_required");
  const own = OWN.test(`${req.method} ${url}`);
  const actingAs: string | null = own ? null : actingPersonId;
  if (actingAs) {
    if (!url.startsWith("/api/v2/")) throw new HttpError(403, "forbidden"); // The v1 `Me` cannot say who acts.
    s.platformAdmin = false; // Closes every platform route, whatever its path.
    if (req.method !== "GET" && req.method !== "HEAD" && OWN_ACCOUNT.test(url)) throw new HttpError(403, "forbidden");
  }
  if (club === false || (club === "optional" && !s.clubId)) {
    req.user = { ...s, id: s.accountId, name: "", roles: [], section: "Tu", actingRole: null };
    if (role === "platform" && !s.platformAdmin) throw new HttpError(403, "forbidden");
    return;
  }
  if (!s.clubId) throw new HttpError(409, "club_required");
  // The client goes back to the club selection; stopping to act must still work there.
  if (clubStatus !== "active" && !(req.method === "DELETE" && /\/me\/acting-(person|role)$/.test(url))) throw new HttpError(409, "club_suspended");
  requestScope.getStore()!.clubId = s.clubId;
  req.features = features;
  req.packets = packets;
  // A support session has no person: it acts as club_admin, plus js_coach with scope 3 (spec §9).
  const persons = req.support ? [{ accountId: s.accountId, id: s.accountId, name: req.support.name, roles: ["club_admin", ...(req.support.scopes.includes(3) ? ["js_coach"] : [])], section: "Tu" }] : (await db.query('SELECT id, name, roles, section, account_id AS "accountId" FROM person WHERE account_id = $1 OR id = $2', [s.accountId, actingAs])).rows;
  const p = persons.find((x) => x.accountId === s.accountId);
  if (!p) throw new HttpError(401, "unauthenticated"); // The person was removed from the club after the session began.
  if (actingAs) {
    const t = persons.find((x) => x.id === actingAs);
    // Never a fallback to the real person: the screen still shows the other one, so the next change would be made under the wrong name.
    if (actingOver || !p.roles.includes("club_admin") || !actable(t)) throw new HttpError(409, "acting_ended");
    req.user = { ...s, id: t.id, name: t.name, roles: t.roles, section: t.section, actingRole: null, actor: { id: p.id, name: p.name } };
  } else {
    // The acting role only lowers, never raises: a demoted person's value is ignored (ADR 0022).
    const acting = !own && actingRole && (actingRole === "js_coach" ? p.roles.includes("club_admin") : RANK[actingRole] < top(p.roles)) ? actingRole : null;
    req.user = { ...s, ...p, actingRole: acting, ...(acting ? { roles: withRole(acting) } : {}) };
  }
  // Without the `js` scope the existing rules answer no J+S (Jugend+Sport) numbers.
  if (keyId && !scoped("js")) req.user!.roles = req.user!.roles.filter((r) => r !== "js_coach");
  if (role === "platform" ? !req.user!.platformAdmin : role === "js_coach" ? !isJs(req.user!) : role && top(req.user!.roles) < RANK[role]) throw new HttpError(403, "forbidden");
};

/** `auth` for the platform's routes (platform admin, no club needed), with `user.name` filled in: on the platform an account is named by its address (`accountName`). */
export const platformAuth = (db: Db) => [
  auth(db, "platform", false),
  async (req: FastifyRequest) => void (req.user!.name = await accountName(db, req.user!.accountId)),
];

/** How long a registration link works, and its row counts (ADR 0026). */
const REGISTRATION_MS = DAY;
/** The settings while a new club can register itself, else null: switched on, both versions set and mail working. */
export const registrationOpen = async (q: Q) => {
  const s = await getClientMinimums(q);
  return s.registrationEnabled && s.privacyVersion && s.clubTermsVersion && mailReady() ? s : null;
};
/** Deletes registration rows that no longer count (hourly, on the owner connection). */
export const purgeRegistrations = async (db: Q, at: Date) => (await db.query("DELETE FROM registration WHERE created_at <= $1", [new Date(+at - REGISTRATION_MS)])).rowCount ?? 0;

/** One client for the per-IP limit: an IPv6 user holds at least a /64 network, so only the first 64 bits count; an IPv4 address written as IPv6 stays whole. */
export const ipKey = (ip: string) => {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
};

const WINDOW = 600_000;
/** preValidation that lets one client IP make 30 requests in 10 minutes; every limiter counts apart. */
export function ipLimiter() {
  // shortcut: per-IP counters live in this process (one API instance, reset on restart), upgrade to a shared store with more than one instance.
  const hits = new Map<string, number[]>();
  return async (req: FastifyRequest) => {
    const now = Date.now();
    if (hits.size > 1000) for (const [k, v] of hits) if (v[v.length - 1] < now - WINDOW) hits.delete(k);
    // `prelogin` counts apart: one login is both calls, and a gym shares one address.
    const key = ipKey(req.ip) + (req.routeOptions.url?.endsWith("/auth/prelogin") ? " prelogin" : "");
    const h = (hits.get(key) ?? []).filter((t) => t > now - WINDOW);
    h.push(now);
    hits.set(key, h);
    if (h.length > 30) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil((h[0] + WINDOW - now) / 1000) });
  };
}

/** Queues the mail whose link proves that the account's owner reads this address; it replaces the account's earlier one. Runs in the club's scope. */
async function sendVerifyLink(c: Q, publicUrl: string, by: { id: string }, accountId: string, email: string, why: string) {
  const t = newToken();
  await c.query("DELETE FROM invite WHERE account_id = $1 AND purpose = 'verify_email' AND used_at IS NULL", [accountId]);
  await c.query(`INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at) VALUES ($1, $2, $3, ${CLUB}, 'verify_email', $4, now() + interval '24 hours')`, [sha256(t), by.id, accountId, email]);
  // Accepting this link sets a new password: the old one may be somebody else's (`acceptInvite`).
  const intro = `${why}\nDort setzt du ein neues Passwort.`;
  const outro = "Gültig für 24 Stunden und nur einmal.\nWarst du das nicht? Dann ignoriere diese E-Mail; an deinem Login ändert sich nichts.";
  const queued = await queueMail(c, linkMail({ kind: "verify_email", to: email, subject: "Bestätige deine E-Mail-Adresse für GeTu.club", intro, button: "Adresse bestätigen", link: `${publicUrl}/einladung/${t}`, outro }));
  if (queued) await audit(c, by, "mail", "mail.verify_queued", { personId: by.id });
}

/** Whether the link's address is already the account's confirmed one (needs `invite i` and `account a`). */
const CONFIRMED = "(a.email_verified_at IS NOT NULL AND lower(a.email) = lower(COALESCE(i.email, a.email)))";
const invalid = () => new HttpError(404, "invite_invalid");
const token = { type: "object", properties: { token: { type: "string" } } };
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword("not-a-password")); // An unknown username costs the same password-hash work as a wrong password.

let dummyKey: Promise<string> | undefined;
const dummyKeyHash = () => (dummyKey ??= hashAuthKey(randomBytes(32)).catch((e) => { dummyKey = undefined; throw e; })); // An unknown login, a legacy hash and a wrong key cost the same hash work.

/** Strict base64url of `n` bytes (400 `validation` otherwise); the canonical form only, so a value has one spelling. */
export const bytes = (s: string, n: number) => {
  const b = Buffer.from(s, "base64url");
  if (b.toString("base64url") !== s || b.length !== n) throw new HttpError(400, "validation");
  return b;
};
/** A new password's verifier (`PasswordVerifier`): only the default parameters, so `prelogin` answers a known and an unknown e-mail alike. */
const verifierOf = async (v: { salt: string; opsLimit: number; memLimit: number; authKey: string }) => {
  if (v.opsLimit !== KDF.opsLimit || v.memLimit !== KDF.memLimit) throw new HttpError(400, "validation");
  return { salt: bytes(v.salt, 16), hash: await hashAuthKey(bytes(v.authKey, 32)) };
};
const verifierSchema = { type: "object", additionalProperties: false, required: ["salt", "opsLimit", "memLimit", "authKey"], properties: { salt: { type: "string", maxLength: 64 }, opsLimit: { type: "integer" }, memLimit: { type: "integer" }, authKey: { type: "string", maxLength: 64 } } };

/** One locked-out answer; `retryAfter` is in seconds. */
export const lockedOut = (retryAfter: number) => new HttpError(429, "login_locked", undefined, { retryAfter });

const WINDOW_SQL = "make_interval(mins => $2)";
/** Seconds that `login` stays locked, 0 when it is not. Shared with the key routes, which check `currentAuthKey` like a login. */
export const lockLeft = async (q: Q, login: string, st: Settings): Promise<number> =>
  (await q.query(`SELECT ceil(extract(epoch FROM since + ${WINDOW_SQL} - now()))::int AS left FROM login_attempt WHERE login = $1 AND failures >= $3 AND since > now() - ${WINDOW_SQL}`, [login, st.lockMinutes, st.maxFailedLogins])).rows[0]?.left ?? 0;
/** Counts one failed attempt of `login` (inside the window) and returns the number of failures so far. */
export const countFailure = async (c: Q, login: string, st: Settings): Promise<number> => {
  await c.query("DELETE FROM login_attempt WHERE since < now() - interval '1 day'");
  return (await c.query(
    `INSERT INTO login_attempt (login, failures, since) VALUES ($1, 1, now())
     ON CONFLICT (login) DO UPDATE SET
       failures = CASE WHEN login_attempt.since <= now() - ${WINDOW_SQL} THEN 1 ELSE login_attempt.failures + 1 END,
       since = CASE WHEN login_attempt.since <= now() - ${WINDOW_SQL} OR login_attempt.failures + 1 >= $3 THEN now() ELSE login_attempt.since END
     RETURNING failures`,
    [login, st.lockMinutes, st.maxFailedLogins],
  )).rows[0].failures as number;
};
/** The lockout belongs to the clubs of the account (by e-mail or username, whatever its state); an unknown login has none. */
export const auditLockout = async (db: Db, login: string, failures: number, st: Settings) => {
  for (const acc of (await db.query("SELECT id FROM account WHERE lower(email) = $1 OR lower(username) = $1", [login])).rows)
    for (const m of await withAccount(db, acc.id, (c) => c.query("SELECT DISTINCT ON (club_id) club_id, id FROM person WHERE account_id = $1", [acc.id]).then((r) => r.rows)))
      await withClub(db, m.club_id, (c) => audit(c, "system", "auth", "auth.lockout", { personId: m.id, failures, lockMinutes: st.lockMinutes })); // Never the tried login, only the member whose account is locked.
};

export function authRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const v2 = isV2Api(api);
  const ipLimit = ipLimiter();

  // Starts a session for an account that may log in. The club is chosen right away when there is exactly one. Returns false (no cookie) for a locked login or an account without a coach role.
  const startSession = async (c: Q, a: { accountId: string; loginLocked: boolean; platformAdmin: boolean }, ms: Membership[], st: Settings, reply: FastifyReply) => {
    if (a.loginLocked || (!ms.length && !a.platformAdmin)) return false;
    const t = newToken();
    const club = ms.length === 1 && ms[0].status !== "suspended" ? ms[0].clubId : null; // A suspended club is not opened automatically.
    await c.query("INSERT INTO login_session (token_hash, account_id, club_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))", [sha256(t), a.accountId, club, st.sessionDays]);
    await c.query("UPDATE account SET last_login_at = now(), last_club_id = COALESCE($2, last_club_id) WHERE id = $1", [a.accountId, club]);
    reply.setCookie(COOKIE, t, { httpOnly: true, sameSite: "lax", secure: cfg.publicUrl.startsWith("https://"), path: "/", maxAge: st.sessionDays * DAY / 1000 });
    return true;
  };

  // v2 logs in with the `authKey` of the client's own derivation (crypto spec §4.2) and by e-mail only; v1 keeps the password and the username.
  if (isV2Api(api)) api.post("/auth/session", { preValidation: ipLimit, schema: { body: { type: "object", additionalProperties: false, required: ["login", "authKey"], properties: { login: { type: "string", minLength: 3, maxLength: 254 }, authKey: { type: "string", maxLength: 64 } } } } }, async (req, reply) => {
    const b = req.body as { login: string; authKey: string };
    const id = b.login.trim().toLowerCase();
    const key = bytes(b.authKey, 32);
    const st = await getSettings(db);
    const left = await lockLeft(db, id, st);
    if (left) throw lockedOut(left);
    // Only a verified e-mail logs in; anything else, a username included, is an unknown login.
    const a = (await db.query(`SELECT ${ACCOUNT}, a.last_club_id AS "lastClub", a.password_hash, a.login_locked AS "loginLocked" FROM account a WHERE lower(a.email) = $1 AND a.email_verified_at IS NOT NULL`, [id])).rows[0];
    const real = !!a?.password_hash && isAuthKeyHash(a.password_hash);
    // The same hash work for a wrong key, an unknown login, a legacy (scrypt) hash and a login without password.
    const keyOk = (await verifyAuthKey(real ? a.password_hash : await dummyKeyHash(), key)) && real;
    // An account with a legacy hash gets the `reset` mail after the 401 has left, so the answer takes the time of a wrong key.
    if (a?.password_hash && !real) reply.raw.once("finish", () => requestReset(id).catch((e) => req.log.error({ errClass: e?.constructor?.name })));
    let user: User | undefined;
    const failures = await tx(db, async (c) => {
      // Accounts without a coach role and locked logins cannot log in, and they count as a failed attempt.
      if (keyOk) {
        const ms = await memberships(c, a.accountId);
        if (await startSession(c, a, ms, st, reply)) {
          user = userOf(a, ms, ms.length === 1 && ms[0].status !== "suspended" ? ms[0] : undefined, a.lastClub);
          await c.query("DELETE FROM login_attempt WHERE login = $1", [id]);
          return 0;
        }
      }
      return countFailure(c, id, st);
    }, a ? { accountId: a.accountId } : {});
    // The audit entries cost a query per club of the account, so they must not make a locked-out answer slower than a wrong key.
    if (failures === st.maxFailedLogins) reply.raw.once("finish", () => auditLockout(db, id, failures, st).catch((e) => req.log.error({ errClass: e?.constructor?.name })));
    if (failures >= st.maxFailedLogins) throw lockedOut(st.lockMinutes * 60);
    if (failures) throw new HttpError(401, "invalid_credentials");
    return me(db, user!);
  });
  else api.post("/auth/session", { preValidation: ipLimit, schema: { body: { type: "object", additionalProperties: false, required: ["login", "password"], properties: { login: { type: "string", maxLength: 200 }, password: { type: "string", maxLength: 1000 } } } } }, async (req, reply) => {
    const b = req.body as { login: string; password: string };
    const id = b.login.trim().toLowerCase();
    const st = await getSettings(db);
    const left = await lockLeft(db, id, st);
    if (left) throw lockedOut(left);
    const cols = `${ACCOUNT}, a.last_club_id AS "lastClub", a.password_hash, a.login_locked AS "loginLocked"`;
    // Only a verified e-mail logs in; the old username works only until the deadline, and only while the e-mail is unverified.
    let a = (await db.query(`SELECT ${cols} FROM account a WHERE lower(a.email) = $1 AND a.email_verified_at IS NOT NULL`, [id])).rows[0];
    if (!a && st.usernameLoginUntil && zurichToday() <= st.usernameLoginUntil) a = (await db.query(`SELECT ${cols} FROM account a WHERE lower(a.username) = $1 AND a.email_verified_at IS NULL ORDER BY a.username = $2 DESC LIMIT 1`, [id, b.login.trim()])).rows[0];
    // The password-hash work is the same for a wrong password, an unknown login and a login without password. An Argon2id verifier (made by /api/v2) is not a password hash: v1 refuses it.
    const legacy = !!a?.password_hash && !isAuthKeyHash(a.password_hash);
    const passwordOk = (await verifyPassword(b.password, legacy ? a.password_hash : await dummyHash())) && legacy;
    let user: User | undefined;
    const failures = await tx(db, async (c) => {
      // Accounts without a coach role and locked logins cannot log in, and they count as a failed attempt.
      if (a?.password_hash && passwordOk) {
        const ms = await memberships(c, a.accountId);
        if (await startSession(c, a, ms, st, reply)) {
          user = userOf(a, ms, ms.length === 1 && ms[0].status !== "suspended" ? ms[0] : undefined, a.lastClub);
          await c.query("DELETE FROM login_attempt WHERE login = $1", [id]);
          return 0;
        }
      }
      return countFailure(c, id, st);
    }, a ? { accountId: a.accountId } : {});
    if (failures === st.maxFailedLogins) await auditLockout(db, id, failures, st);
    if (failures >= st.maxFailedLogins) throw lockedOut(st.lockMinutes * 60);
    if (failures) throw new HttpError(401, "invalid_credentials");
    return me(db, user!);
  });

  api.delete("/auth/session", { preValidation: auth(db, undefined, false) }, async (req, reply) => {
    const hash = sha256(req.cookies[COOKIE]!);
    requestScope.getStore()!.clubId ??= req.user!.clubId ?? undefined; // `acting.end` belongs to the session's club.
    await withOwnLog(req, db, 204, async (c) => {
      await endActing(c, hash);
      await c.query("DELETE FROM login_session WHERE token_hash = $1", [hash]);
    });
    return reply.clearCookie(COOKIE, { path: "/" }).status(204).send();
  });

  const lastClub = async (accountId: string) => (await db.query("SELECT last_club_id AS last FROM account WHERE id = $1", [accountId])).rows[0]?.last as string | null;

  // Works with or without a chosen club: without one, `roles` is empty and `club` is null.
  api.get("/me", { preValidation: auth(db, undefined, "optional") }, async (req) => {
    const u = req.user!;
    return me(db, u.clubId ? u : userOf(u, await withAccount(db, u.accountId, (c) => memberships(c, u.accountId)), undefined, await lastClub(u.accountId)));
  });

  api.get("/me/clubs", { preValidation: auth(db, undefined, false) }, async (req) => {
    const u = req.user!;
    const last = await lastClub(u.accountId);
    return (await withAccount(db, u.accountId, (c) => memberships(c, u.accountId))).map((m) => ({ club: { id: m.clubId, slug: m.slug, name: m.clubName, hasLogo: m.hasLogo, features: m.features, status: m.status }, roles: rolesToV1(m.roles), lastOpened: m.clubId === last }));
  });

  api.put("/me/club", { preValidation: auth(db, undefined, false), schema: { body: { type: "object", additionalProperties: false, required: ["clubId"], properties: { clubId: { type: "string", format: "uuid" } } } } }, async (req) => {
    const u = req.user!;
    const clubId = (req.body as { clubId: string }).clubId;
    const user = await tx(db, async (c) => {
      const ms = await memberships(c, u.accountId);
      const m = ms.find((x) => x.clubId === clubId);
      if (!m) throw new HttpError(404, "not_found");
      if (m.status === "suspended") throw new HttpError(409, "club_suspended");
      const hash = sha256(req.cookies[COOKIE]!);
      await endActing(c, hash);
      await c.query("UPDATE login_session SET club_id = $2, acting_role = NULL, acting_person_id = NULL, acting_until = NULL WHERE token_hash = $1", [hash, clubId]);
      await c.query("UPDATE account SET last_club_id = $2 WHERE id = $1", [u.accountId, clubId]);
      return userOf(u, ms, m);
    }, { accountId: u.accountId, clubId: u.clubId ?? undefined }); // The club that is left gets `acting.end`.
    return me(db, user);
  });

  if (isV2Api(api)) {
    // These are own routes, so `req.user` is the real person with the held roles.
    const setActing = async (req: FastifyRequest, role: string | null, as?: { id: string; name: string; roles: string[]; section: string }) => {
      const u = req.user!;
      const hash = sha256(req.cookies[COOKIE]!);
      await tx(db, async (c) => {
        await endActing(c, hash);
        await c.query("UPDATE login_session SET acting_role = $2, acting_person_id = $3, acting_until = CASE WHEN $3::uuid IS NOT NULL THEN now() + interval '12 hours' END WHERE token_hash = $1", [hash, role, as?.id ?? null]);
        if (as) await audit(c, u, "auth", "acting.start", { actingPersonId: as.id });
      });
      return me(db, as ? { ...u, ...as, platformAdmin: false, actor: { id: u.id, name: u.name } } : { ...u, actingRole: role, ...(role && { roles: withRole(role) }) });
    };
    api.get("/me/acting-options", { preValidation: auth(db) }, async (req) => {
      const u = req.user!;
      if (req.support) throw new HttpError(403, "forbidden");
      const people = !u.roles.includes("club_admin") ? [] : (await db.query(
        `SELECT p.id, p.name, p.first_name AS "firstName", p.last_name AS "lastName"${ctCols("p.first_name_ct", "p.last_name_ct")}, p.roles, ARRAY(SELECT DISTINCT group_id FROM regular_coach WHERE person_id = p.id) AS "groupIds"
         FROM person p WHERE p.account_id IS NOT NULL AND p.roles && $1 AND NOT 'club_admin' = ANY(p.roles)`, [LEADER_ROLES])).rows;
      return { roles: actingRoles(u.roles), people: people.map((p) => ({ ...p, roles: rolesToV1(p.roles) })).sort((a, b) => a.name.localeCompare(b.name, "de")) };
    });
    api.put("/me/acting-role", { preValidation: auth(db), schema: { body: { type: "object", additionalProperties: false, required: ["role"], properties: { role: { type: "string", enum: ["coach", "head_coach", "js_coach"] } } } } }, async (req) => {
      const { role } = req.body as { role: string };
      if (!actingRoles(req.user!.roles).includes(role)) throw new HttpError(403, "forbidden");
      return setActing(req, role);
    });
    api.put("/me/acting-person", { preValidation: auth(db, "club_admin"), schema: { body: { type: "object", additionalProperties: false, required: ["personId"], properties: { personId: { type: "string", format: "uuid" } } } } }, async (req) => {
      const p = (await db.query('SELECT id, name, roles, section, account_id AS "accountId" FROM person WHERE id = $1', [(req.body as { personId: string }).personId])).rows[0];
      if (!p) throw new HttpError(404, "not_found");
      if (!actable(p)) throw new HttpError(403, "forbidden");
      return setActing(req, null, { id: p.id, name: p.name, roles: p.roles, section: p.section });
    });
    api.delete("/me/acting-role", { preValidation: auth(db) }, (req) => setActing(req, null));
    api.delete("/me/acting-person", { preValidation: auth(db) }, (req) => setActing(req, null));
  }

  // shortcut: in-memory like ipLimit (one API instance, reset on restart), upgrade to a shared store with more than one instance.
  const verifyMailAt = new Map<string, number>();
  api.post("/me/email", { preValidation: auth(db), schema: { body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 3, maxLength: 200 } } } } }, async (req, reply) => {
    const u = req.user!;
    const email = cleanEmail((req.body as { email: string }).email);
    if (u.emailVerified) {
      if (u.email?.toLowerCase() !== email) throw new HttpError(400, "validation"); // Changing a verified address is out of scope.
      return reply.status(202).send();
    }
    if ((await db.query("SELECT 1 FROM account WHERE lower(email) = $1 AND id <> $2", [email, u.accountId])).rowCount) throw new HttpError(409, "email_taken");
    const wait = (verifyMailAt.get(u.id) ?? 0) + 60_000 - Date.now();
    if (wait > 0) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil(wait / 1000) });
    verifyMailAt.set(u.id, Date.now());
    const gone = u.username ? `, und dein Benutzername gilt nicht mehr` : "";
    const intro = `Du hast diese Adresse für dein GeTu.club-Login hinterlegt. Bestätige sie über diesen Link; danach meldest du dich damit an${gone}.`;
    try {
      await tx(db, async (c) => {
        await lockNames(c); // Before any row, the order of `acceptInvite`.
        await c.query("UPDATE account SET email = $2 WHERE id = $1", [u.accountId, email]);
        await sendVerifyLink(c, cfg.publicUrl, u, u.accountId, email, intro);
      });
    } catch (e: any) {
      throw e.code === "23505" ? new HttpError(409, "email_taken") : e;
    }
    return reply.status(202).send();
  });

  // Invite pages are public: the token names the invite, the invite names its club, and only then is the person read.
  const openInvite = async (h: string) => (await db.query("SELECT club_id AS \"clubId\" FROM invite WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()", [h])).rows[0]?.clubId as string | undefined;

  api.get("/auth/invites/:token", { schema: { params: token } }, async (req) => {
    const h = sha256((req.params as any).token);
    const club = await openInvite(h);
    if (!club) throw invalid();
    // The first confirmation of an address asks for a new password, so clients get it as a `reset` link.
    const row = (await withClub(db, club, (c) => c.query(`SELECT p.name, COALESCE(i.email, a.email) AS email, CASE WHEN i.purpose = 'verify_email' AND NOT ${CONFIRMED} THEN 'reset' ELSE i.purpose END AS purpose, i.expires_at AS "expiresAt" FROM invite i JOIN person p ON p.id = i.person_id JOIN account a ON a.id = i.account_id WHERE i.token_hash = $1`, [h]))).rows[0];
    if (!row) throw invalid();
    return { ...row, passwordMinLength: (await getSettings(db)).passwordMinLength };
  });

  api.post("/auth/invites/:token", { preValidation: ipLimit, schema: { params: token, body: { type: ["object", "null"], additionalProperties: false, properties: { password: v2 ? verifierSchema : { type: "string", maxLength: 128 } } } } }, async (req, reply) => {
    const password = (req.body as { password?: any } | null)?.password;
    const st = await getSettings(db);
    const h = sha256((req.params as any).token);
    const club = await openInvite(h);
    if (!club) throw invalid();
    const u = await withClub(db, club, async (c) => {
      await lockNames(c); // Every writer of a person or an account takes it before any row, so taking it later here deadlocks with them.
      const { rows } = await c.query(`SELECT i.person_id, i.account_id, i.purpose, i.by_club, COALESCE(i.email, a.email) AS email, a.username, ${CONFIRMED} AS confirmed FROM invite i JOIN account a ON a.id = i.account_id WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.expires_at > now() FOR UPDATE OF i`, [h]);
      if (!rows[0]) throw invalid();
      const { person_id, account_id, purpose, by_club, email, username, confirmed } = rows[0];
      // A club's link for an account that has become more than that club's is dead.
      if (by_club && (await sharedAccount(c, account_id))) throw invalid();
      // Only an already confirmed address needs no password: before that, whoever set the old one need not read this mailbox.
      const verify = purpose === "verify_email" && confirmed;
      // An account with neither an address nor (v1 only) a username could never log in.
      if (!email && (v2 || !username)) throw invalid();
      if (!verify && password === undefined) throw new HttpError(400, "validation");
      // v2: the clients ran the password rule before deriving; the server sees no password.
      const v = !verify && v2 ? await verifierOf(password) : null;
      if (!verify && !v2) {
        const k = (await c.query('SELECT p.first_name, p.last_name, (SELECT name FROM club WHERE id = $2) AS club FROM person p WHERE p.id = $1', [person_id, club])).rows[0];
        const reason = passwordProblem(password, { minLength: st.passwordMinLength, words: [String(email ?? "").split("@")[0], k.first_name, k.last_name, k.club, username ?? ""] });
        if (reason) throw new HttpError(400, "validation"); // v1 has no new codes, so its only answer is validation.
      }
      // The admin has seen a club's link, so it proves no mailbox and leaves the address as verified as it was. Without mail nothing else could ever verify it.
      const proves = !by_club || !mailReady();
      try {
        if (v2) await c.query("UPDATE account SET password_hash = COALESCE($2, password_hash), pw_salt = COALESCE($4, pw_salt), email = $3, email_verified_at = CASE WHEN $5 THEN now() WHEN lower(email) = lower($3) THEN email_verified_at END, username = CASE WHEN NOT $5 THEN username END WHERE id = $1", [account_id, v?.hash ?? null, email, v?.salt ?? null, proves]);
        // v1, legacy invite (no address anywhere): only the password is set, and the username keeps working.
        else await c.query("UPDATE account SET password_hash = COALESCE($2, password_hash), email = COALESCE($3::text, email), email_verified_at = CASE WHEN $3::text IS NULL THEN email_verified_at WHEN $4 THEN now() WHEN lower(email) = lower($3::text) THEN email_verified_at END, username = CASE WHEN $3::text IS NULL OR NOT $4 THEN username END WHERE id = $1", [account_id, verify ? null : await hashPassword(password!), email, proves]);
      } catch (e: any) {
        throw e.code === "23505" ? new HttpError(409, "email_taken") : e;
      }
      await c.query("UPDATE invite SET used_at = now() WHERE token_hash = $1", [h]);
      // Nothing but the confirmation changes, so it starts no session.
      if (verify) {
        await audit(c, { id: person_id }, "mail", "email.confirmed");
        return null;
      }
      // Other open links could set the password again.
      await c.query("DELETE FROM invite WHERE account_id = $1 AND used_at IS NULL", [account_id]);
      await c.query("DELETE FROM login_session WHERE account_id = $1", [account_id]);
      // The password wrap of `amk` used the old password's unlock key (crypto spec §4.4); only this reset deletes it.
      await c.query("DELETE FROM account_unlock WHERE account_id = $1 AND method = 'password'", [account_id]);
      const a = (await c.query(`SELECT ${ACCOUNT}, a.login_locked AS "loginLocked" FROM account a WHERE a.id = $1`, [account_id])).rows[0];
      const p = (await c.query('SELECT id AS "personId", name, roles, section, $2::uuid AS "clubId" FROM person WHERE id = $1', [person_id, club])).rows[0];
      const ms = canLogin(p.roles) ? [p] : [];
      if (a.emailVerified) await audit(c, { id: p.personId }, "mail", "email.confirmed");
      else if (email) await sendVerifyLink(c, cfg.publicUrl, { id: p.personId }, account_id, email, "Du hast dein Passwort für GeTu.club gesetzt. Bestätige diese Adresse über diesen Link, damit du dich später damit anmelden kannst.");
      await startSession(c, a, ms, st, reply);
      return userOf(a, ms, p);
    });
    return u ? me(db, u) : reply.status(204).send();
  });

  if (v2) {
    // Self-registration (ADR 0026).
    const HOUR = 3600_000;
    const stillValid = () => new Date(+now() - REGISTRATION_MS);
    const opened = async () => {
      const s = await registrationOpen(db);
      if (!s) throw new HttpError(403, "registration_closed");
      return s;
    };
    api.post("/auth/registrations", { preValidation: ipLimit, schema: { body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 1, maxLength: 200 } } } } }, async (req, reply) => {
      await opened();
      const email = cleanEmail((req.body as { email: string }).email);
      const t = newToken();
      // Limits and the row are the same for known and unknown addresses; the lock keeps parallel requests from both passing them.
      const send = await tx(db, async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(hashtext('registration'))");
        const at = now();
        const n = (await c.query("SELECT count(*)::int AS total, min(created_at) AS oldest, count(*) FILTER (WHERE email = $2)::int AS mine, count(*) FILTER (WHERE email = $2 AND created_at > $3)::int AS recent FROM registration WHERE created_at > $1", [new Date(+at - HOUR), email, new Date(+at - 60_000)])).rows[0];
        if (n.total >= 60) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil((+n.oldest + HOUR - +at) / 1000) });
        if (n.mine >= 5 || n.recent) return false;
        await c.query("INSERT INTO registration (token_hash, email, created_at) VALUES ($1, $2, $3)", [sha256(t), email, at]);
        return true;
      });
      // The answer leaves before the account lookup, so neither it nor the time taken tells whether the address exists.
      reply.status(202).send();
      if (send) await sendRegistration(email, t).catch((e) => req.log.error({ errClass: e?.constructor?.name }));
      return reply;
    });
    const sendRegistration = async (email: string, t: string) => {
      const known = (await db.query("SELECT 1 FROM account WHERE lower(email) = $1", [email])).rowCount;
      await queueMail(db, linkMail(known
        ? { kind: "registration_known", to: email, subject: "Du hast schon ein Login bei GeTu.club", intro: "Mit dieser Adresse wollte sich jemand neu registrieren. Du hast schon ein Login, melde dich damit an:", button: "Anmelden", link: `${cfg.publicUrl}/login`, outro: `Passwort vergessen? ${cfg.publicUrl}/passwort-vergessen\nWarst du das nicht? Dann ignoriere diese E-Mail.` }
        : { kind: "registration", to: email, subject: "Registriere deinen Verein bei GeTu.club", intro: "Über diesen Link legst du dein Login und deinen Verein an:", button: "Verein registrieren", link: `${cfg.publicUrl}/registrieren/${t}`, outro: "Gültig für 24 Stunden und nur einmal.\nWarst du das nicht? Dann ignoriere diese E-Mail." }));
    };

    api.get("/auth/registrations/:token", { schema: { params: token } }, async (req) => {
      const s = await opened();
      const row = (await db.query('SELECT email, created_at AS "createdAt" FROM registration WHERE token_hash = $1 AND created_at > $2', [sha256((req.params as any).token), stillValid()])).rows[0];
      if (!row) throw invalid();
      return { email: row.email, expiresAt: new Date(+row.createdAt + REGISTRATION_MS), passwordMinLength: (await getSettings(db)).passwordMinLength, privacyVersion: s.privacyVersion, clubTermsVersion: s.clubTermsVersion };
    });

    const short = { type: "string", minLength: 1, maxLength: 100 };
    const version = { type: "string", minLength: 1, maxLength: 40 };
    api.post("/auth/registrations/:token", { preValidation: ipLimit, schema: { params: token, body: { type: "object", additionalProperties: false, required: ["password", "firstName", "lastName", "clubName", "clubSlug", "privacyVersion", "clubTermsVersion"], properties: { password: verifierSchema, firstName: short, lastName: short, clubName: short, clubSlug: { type: "string", pattern: "^[a-z0-9-]{2,40}$" }, privacyVersion: version, clubTermsVersion: version } } } }, async (req, reply) => {
      const s = await opened();
      const b = req.body as { password: Parameters<typeof verifierOf>[0]; firstName: string; lastName: string; clubName: string; clubSlug: string; privacyVersion: string; clubTermsVersion: string };
      const [firstName, lastName, clubName] = [namePart(b.firstName), namePart(b.lastName), namePart(b.clubName)];
      const v = await verifierOf(b.password);
      const st = await getSettings(db);
      const channel = /^(web|android|ios)\//.exec(String(req.headers["x-client"] ?? ""))?.[1] ?? "unknown";
      const clubId = randomUUID();
      // One transaction: any refusal rolls back the deletion of the link, so it stays usable.
      const u = await tx(db, async (c) => {
        const link = (await c.query("DELETE FROM registration WHERE token_hash = $1 AND created_at > $2 RETURNING email", [sha256((req.params as any).token), stillValid()])).rows[0];
        if (!link) throw invalid();
        const email = link.email as string;
        if (b.privacyVersion !== s.privacyVersion || b.clubTermsVersion !== s.clubTermsVersion) throw new HttpError(409, "privacy_version_stale");
        await c.query("DELETE FROM registration WHERE email = $1", [email]);
        let accountId: string;
        try {
          accountId = (await c.query("INSERT INTO account (email, email_verified_at, password_hash, pw_salt) VALUES ($1, now(), $2, $3) RETURNING id", [email, v.hash, v.salt])).rows[0].id;
        } catch (e: any) {
          throw e.code === "23505" ? new HttpError(409, "email_taken") : e;
        }
        await c.query("INSERT INTO privacy_acceptance (account_id, version, channel) VALUES ($1, $2, $3)", [accountId, b.privacyVersion, channel]);
        // `pw: true` and `send: false`: the account has its password already, so no invite and no mail.
        const m = await insertClub(c, { id: clubId, slug: b.clubSlug, name: clubName, features: FEATURES.filter((f) => f !== "contests"), publicUrl: cfg.publicUrl, admin: { email, known: { id: accountId, pw: true, name: null, first: null, last: null, clubs: [] }, send: false, firstName, lastName }, by: { accountId: null, name: "Registrierung" } });
        await c.query("UPDATE club SET terms_version = $2, terms_accepted_at = $3, terms_accepted_by = $4 WHERE id = $1", [clubId, b.clubTermsVersion, now(), accountId]);
        const a = (await c.query(`SELECT ${ACCOUNT}, a.login_locked AS "loginLocked" FROM account a WHERE a.id = $1`, [accountId])).rows[0];
        const p = (await c.query('SELECT id AS "personId", name, roles, section, $2::uuid AS "clubId" FROM person WHERE id = $1', [m.personId, clubId])).rows[0];
        await startSession(c, a, [p], st, reply);
        return userOf(a, [p], p);
      }, { clubId });
      return me(db, u);
    });

    // The e-mail and the answer are never logged (the request log has route patterns only). Stored salts are random and stored parameters are always the defaults (`verifierOf`), so an unknown e-mail gets a known-shaped answer.
    api.post("/auth/prelogin", { preValidation: ipLimit, schema: { body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 3, maxLength: 254 } } } } }, async (req) => {
      const email = (req.body as { email: string }).email.trim().toLowerCase();
      const a = (await db.query("SELECT pw_salt, pw_ops, pw_mem FROM account WHERE lower(email) = $1 AND email_verified_at IS NOT NULL", [email])).rows[0];
      return a ? { salt: a.pw_salt.toString("base64url"), opsLimit: a.pw_ops, memLimit: a.pw_mem } : { salt: Buffer.from((await getSodium()).crypto_generichash(16, email, cfg.preloginSecret)).toString("base64url"), ...KDF };
    });
  }

  const isAdmin = (u: User) => u.roles.includes("club_admin");
  // Admin view of a person; `where` is SQL over p.
  const ADMIN_SQL = (where: string) => `SELECT p.id, p.name, p.first_name AS "firstName", p.last_name AS "lastName", p.roles, p.section, a.password_hash IS NOT NULL AS "hasLogin", p.account_id AS "accountId", (SELECT group_id FROM participation WHERE person_id = p.id) AS "gymnastGroupId", p.js_number AS "jsNumber", p.coach_function AS "coachFunction"${ctCols("p.first_name_ct", "p.last_name_ct", "p.js_number_ct", "p.coach_function_ct")}, a.email,
    CASE WHEN a.email IS NULL THEN 'missing' WHEN a.email_verified_at IS NOT NULL THEN 'verified' ELSE 'suggested' END AS "emailState",
    CASE WHEN a.login_locked THEN 'locked' WHEN a.password_hash IS NOT NULL THEN 'active' WHEN i.exp IS NOT NULL THEN 'invited' ELSE 'none' END AS "loginState",
    i.exp AS "inviteExpiresAt", a.last_login_at AS "lastLoginAt"
    FROM person p LEFT JOIN account a ON a.id = p.account_id LEFT JOIN (SELECT person_id, max(expires_at) AS exp FROM invite WHERE used_at IS NULL AND expires_at > now() AND purpose <> 'verify_email' GROUP BY person_id) i ON i.person_id = p.id WHERE ${where}`;
  // The J+S number is for J+S coaches only: null for everybody else. Roles are in their v1 spelling.
  const wire = (u: User) => <T extends { jsNumber: string | null; jsNumberCt?: string | null; roles: string[]; section: string; gymnastGroupId: string | null; firstName: string; lastName: string; accountId?: string | null }>(r: T) => {
    const { firstName, lastName, accountId, ...base } = r; // The name parts and the account id exist only in v2.
    const w = { ...base, roles: rolesToV1(r.roles), ...(isJs(u) ? {} : { jsNumber: null, ...(isV2() && { jsNumberCt: null }) }) };
    if (!isV2()) return w;
    const { section, gymnastGroupId, ...rest } = { ...w, firstName, lastName, ...(accountId !== undefined && { accountId }) }; // v2 has no section and lists a participant's groups.
    return { ...rest, groupIds: gymnastGroupId ? [gymnastGroupId] : [] };
  };
  const adminPerson = async (q: Q, id: string, u: User) => {
    const r = (await q.query(ADMIN_SQL("p.id = $1"), [id])).rows[0];
    if (!r) throw new HttpError(404, "not_found");
    return wire(u)(r);
  };
  const roles = { type: "array", minItems: 1, items: { type: "string", enum: ["coach", "head_coach", "club_admin", "js_coach", "gymnast"] } };
  const name = { type: "string", minLength: 1 };
  const names = v2 ? { firstName: { type: "string", minLength: 1, maxLength: 100 }, lastName: { type: "string", minLength: 1, maxLength: 100 } } : { name };
  const nameCts = v2 ? { firstNameCt: ctProp, lastNameCt: ctProp } : {};
  const email = { type: "string", minLength: 3, maxLength: 200 };
  const admin = { preValidation: auth(db, "club_admin") };

  api.get("/people", { preValidation: auth(db, "coach") }, async (req) =>
    // Sorted in JavaScript: the database collation may be bytewise, which misplaces umlauts.
    (await db.query(isAdmin(req.user!) ? ADMIN_SQL("true") : `SELECT p.id, p.name, p.first_name AS "firstName", p.last_name AS "lastName", p.roles, p.section, a.password_hash IS NOT NULL AS "hasLogin", p.js_number AS "jsNumber", p.coach_function AS "coachFunction"${ctCols("p.first_name_ct", "p.last_name_ct", "p.js_number_ct", "p.coach_function_ct")}, (SELECT group_id FROM participation WHERE person_id = p.id) AS "gymnastGroupId" FROM person p LEFT JOIN account a ON a.id = p.account_id`)).rows.map(wire(req.user!)).sort((a, b) => a.name.localeCompare(b.name, "de")),
  );

  api.post("/people", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: [...(v2 ? ["firstName", "lastName"] : ["name"]), "roles"], properties: { ...names, ...nameCts, ...(v2 && { id: { type: "string", format: "uuid" } }), roles, email } } } }, async (req, reply) => {
    const b = req.body as { id?: string; firstNameCt?: Buffer; lastNameCt?: Buffer; name?: string; firstName?: string; lastName?: string; roles: string[]; email?: string };
    // v2 sends both name parts; v1 sends one name, which a database trigger splits.
    const [first, last] = v2 ? [namePart(b.firstName!), namePart(b.lastName!)] : [undefined, undefined];
    b.roles = rolesFromV1(b.roles);
    const addr = b.email === undefined ? null : cleanEmail(b.email);
    if (b.roles.includes("js_coach") && !b.roles.some((r) => LEADER_ROLES.includes(r))) throw new HttpError(400, "validation");
    try {
      const person = await tx(db, async (c) => {
        await lockNames(c); // person_names before club_keys, the order removePerson takes them in.
        // The address belongs to the account: one account per address, shared by all clubs.
        const o: typeof b = { ...b, firstName: first, lastName: last }; // The trimmed parts, so the check sees what is stored.
        await sealedBody(c, o, [["firstName", "firstNameCt", "person.first_name"], ["lastName", "lastNameCt", "person.last_name"]], true);
        const acc = addr ? (await c.query("INSERT INTO account (email) VALUES ($1) RETURNING id", [addr])).rows[0].id : null;
        const { rows } = await idTaken(() => c.query("INSERT INTO person (id, name, first_name, first_name_ct, last_name, last_name_ct, roles, section, account_id) VALUES (COALESCE($6::uuid, gen_random_uuid()), $1, $2, $7, $3, $8, $4, 'Tu', $5) RETURNING id", [first ?? b.name, first ?? "", last ?? "", b.roles, acc, o.id ?? null, o.firstNameCt ?? null, o.lastNameCt ?? null]));
        await audit(c, req.user!, "people", "person.create", { personId: rows[0].id, roles: b.roles });
        return adminPerson(c, rows[0].id, req.user!);
      });
      reply.status(201);
      return person;
    } catch (e) {
      throw taken(e);
    }
  });

  api.patch("/people/:id", { ...admin, schema: { body: { type: "object", additionalProperties: false, properties: { ...names, ...nameCts, ...(v2 && { coachFunctionCt: ctProp, jsNumberCt: ctProp, jsNumberBidx: bidxProp }), email, roles, loginLocked: { type: "boolean" }, jsNumber: { type: ["string", "null"], pattern: "^\\d{4,10}$" }, coachFunction: { type: "string", enum: ["leiter", "hilfsleiter"] } } } } }, async (req) => {
    const id = (req.params as any).id;
    const b = req.body as { name?: string; firstName?: string; lastName?: string; email?: string; roles?: string[]; loginLocked?: boolean; jsNumber?: string | null; coachFunction?: string };
    if (b.firstName !== undefined) b.firstName = namePart(b.firstName);
    if (b.lastName !== undefined) b.lastName = namePart(b.lastName);
    if (b.roles) b.roles = rolesFromV1(b.roles);
    if (b.jsNumber !== undefined && !isJs(req.user!)) throw new HttpError(403, "forbidden");
    const addr = b.email === undefined ? undefined : cleanEmail(b.email);
    return tx(db, async (c) => {
      // A role change may rotate scopes (exclusive lock, `dropLostScopes`): take it first, so the shared lock of a `Ct` check cannot upgrade into a deadlock.
      if (b.roles) await lockNames(c);
      if (b.roles) await c.query("SELECT pg_advisory_xact_lock(hashtext('club_keys:' || current_setting('app.club_id')))");
      await sealedPerson(c, b);
      await updatePerson(c, id, { ...b, email: addr }, req.user!, req.user!.id);
      return adminPerson(c, id, req.user!);
    });
  });

  api.delete("/people/:id", admin, async (req, reply) => {
    await tx(db, (c) => removePerson(c, (req.params as any).id, req.user!, "delete"));
    return reply.status(204).send();
  });

  api.delete("/people/:id/invite", admin, async (req, reply) => {
    const id = (req.params as any).id;
    await tx(db, async (c) => {
      const p = (await c.query("SELECT 1 FROM person WHERE id = $1", [id])).rows[0];
      if (!p) throw new HttpError(404, "not_found");
      if ((await c.query("DELETE FROM invite WHERE person_id = $1 AND used_at IS NULL", [id])).rowCount) await audit(c, req.user!, "people", "invite.revoke", { personId: id });
    });
    return reply.status(204).send();
  });

  api.post("/people/:id/invite", { ...admin, schema: { body: { type: ["object", "null"], additionalProperties: false, properties: { send: { type: "boolean" } } } } }, async (req) => {
    const intro = `Ein Vereinsadmin hat dir ein Login für GeTu.club eingerichtet, die Plattform für Leitungen im Geräteturnen.\nSetze dein Passwort über diesen Link. Danach meldest du dich mit dieser E-Mail-Adresse an.`;
    return tx(db, (c) => invitePerson(c, cfg.publicUrl, (req.params as any).id, { by: req.user!, send: (req.body as { send?: boolean } | null)?.send, intro }));
  });

  // shortcut: in-memory like ipLimit (one API instance, reset on restart), upgrade to a shared store with more than one instance.
  const resetHits = new Map<string, number[]>();
  /** The mail of «Passwort vergessen» for a normalised address: limited per address, silent when it is unknown, locked or has no password (a legacy hash counts as one). An unconfirmed address gets the confirmation link, which also sets a new password. */
  const requestReset = async (email: string) => {
    const now = Date.now();
    if (resetHits.size > 1000) for (const [k, v] of resetHits) if (v[v.length - 1] < now - 3600_000) resetHits.delete(k);
    const h = (resetHits.get(email) ?? []).filter((t) => t > now - 3600_000);
    // One mail per 60 seconds and five per hour per address; a limited request gets the same 202 answer and is not counted, so spamming cannot extend the block.
    const limited = h.length >= 5 || (h.length > 0 && now - h[h.length - 1] < 60_000);
    if (!limited) h.push(now);
    resetHits.set(email, h);
    // The lookup runs for every request, so the answer takes about the same time either way.
    const [st, found] = await Promise.all([getSettings(db), db.query("SELECT id, email, email_verified_at IS NOT NULL AS verified, password_hash IS NOT NULL AS pw, login_locked, last_club_id FROM account WHERE lower(email) = $1", [email])]);
    const a = found.rows[0];
    if (!limited && a?.pw && !a.login_locked && st.passwordResetEnabled && mailReady()) {
      // The mail and its audit entry belong to a club of the account: the last opened one, else the first.
      const ms = await withAccount(db, a.id, (c) => memberships(c, a.id));
      const m = ms.find((x) => x.clubId === a.last_club_id) ?? ms[0];
      if (m && !a.verified) await withClub(db, m.clubId, async (c) => {
        await lockNames(c); // Before any row, the order of `acceptInvite`.
        await sendVerifyLink(c, cfg.publicUrl, { id: m.personId }, a.id, a.email, "Für dein Login wurde ein neues Passwort angefordert. Deine Adresse ist noch nicht bestätigt, bestätige sie über diesen Link.");
      });
      else if (m) {
        const t = newToken();
        await withClub(db, m.clubId, async (c) => {
          await c.query("DELETE FROM invite WHERE account_id = $1 AND used_at IS NULL AND purpose = 'reset'", [a.id]);
          await c.query(`INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at) VALUES ($1, $2, $3, ${CLUB}, 'reset', $4, now() + make_interval(mins => $5))`, [sha256(t), m.personId, a.id, a.email, st.resetMinutes]);
          await queueMail(c, linkMail({ kind: "reset", to: a.email, subject: "Neues Passwort für GeTu.club", intro: "Für dein Login wurde ein neues Passwort angefordert. Über diesen Link setzt du es:", button: "Neues Passwort setzen", link: `${cfg.publicUrl}/einladung/${t}`, outro: `Gültig für ${st.resetMinutes} Minuten und nur einmal.\nWarst du das nicht? Dann ignoriere diese E-Mail, dein Passwort bleibt wie es ist. Angefordert am ${when(new Date())}.` }));
          await audit(c, { id: m.personId }, "mail", "password_reset.requested", { personId: m.personId });
        });
      }
    }
  };
  api.post("/auth/password-reset", { preValidation: ipLimit, schema: { body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 1, maxLength: 200 } } } } }, async (req, reply) => {
    // The answer leaves first, so the time taken does not tell whether the address exists.
    const email = (req.body as { email: string }).email.trim().toLowerCase();
    reply.status(202).send();
    await requestReset(email).catch((e) => req.log.error({ errClass: e?.constructor?.name }));
    return reply;
  });
}
