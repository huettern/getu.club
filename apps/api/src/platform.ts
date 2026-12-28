import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "./app.js";
import { platformAudit, audit, type PlatformArea } from "./audit.js";
import { cleanEmail, COOKIE, platformAuth } from "./auth.js";
import { accountClubs, accountInfo, accountName, addMember, COACH, createClub, MEMBER_ROLES } from "./clubs.js";
import { tx, withAccount, withClub, withPlatform, type Q } from "./db.js";
import type { Db } from "./db.js";
import { isV2Api } from "./edge.js";
import { HttpError } from "./errors.js";
import { select as feedbackSelect } from "./feedback.js";
import { checkFeatures, FEATURES, PACKET_OF, type Feature } from "./features.js";
import { fullName, invitePerson, namePart, removePerson, updatePerson, roleText } from "./people.js";
import { sha256 } from "./password.js";
import { csv, imageBodies, LOGO_BODY_LIMIT, readLogo } from "./system.js";
import { CLIENT_MINIMUM_LABELS, CLIENT_MINIMUM_PROPS, getClientMinimums, getSettings, LABELS, PLATFORM_KEYS, SETTING_PROPS, storePlatform } from "./settings.js";

const FEATURE_NAME: Record<Feature, string> = { trainingsplan: "Trainingsplan", attendance: "Anwesenheit", elements: "Elemente", lists: "Übungen und Listen", contests: "Wettkämpfe" };
const ROLES = ["coach", "head_coach", "club_admin"] as const;
const COLS = `c.id, c.slug, c.name, c.logo IS NOT NULL AS "hasLogo", c.features, c.status, c.status_reason AS "statusReason", c.created_at AS "createdAt"`;
const MEMBER_SQL = `SELECT p.id AS "personId", a.id AS "accountId", p.name, a.email, p.roles,
  CASE WHEN a.login_locked THEN 'locked' WHEN a.password_hash IS NOT NULL THEN 'active' WHEN i.exp IS NOT NULL THEN 'invited' ELSE 'never' END AS login,
  i.exp AS "inviteExpiresAt", a.last_login_at AS "lastLoginAt"
  FROM person p JOIN account a ON a.id = p.account_id
  LEFT JOIN (SELECT person_id, max(expires_at) AS exp FROM invite WHERE used_at IS NULL AND expires_at > now() AND purpose <> 'verify_email' GROUP BY person_id) i ON i.person_id = p.id
  WHERE p.roles && ${COACH}`;
const AUDIT_SQL = `SELECT p.id::text, p.at, p.actor, p.target_club_id AS "clubId", c.name AS "clubName", p.area, p.action, p.text, p.detail FROM platform_audit p LEFT JOIN club c ON c.id = p.target_club_id
  WHERE ($1::uuid IS NULL OR p.target_club_id = $1) AND ($2::text IS NULL OR p.area = $2)
    AND ($3::date IS NULL OR p.at >= $3::date::timestamp AT TIME ZONE 'Europe/Zurich')
    AND ($4::date IS NULL OR p.at < ($4::date + 1)::timestamp AT TIME ZONE 'Europe/Zurich')
    AND ($5::bigint IS NULL OR p.id < $5) ORDER BY p.id DESC LIMIT $6`;
const auditFilters = { type: "object", properties: { clubId: { type: "string", format: "uuid" }, area: { type: "string", enum: ["clubs", "members", "features", "admins", "system", "backup"] }, from: { type: "string", format: "date" }, to: { type: "string", format: "date" } } };
const name = { type: "string", minLength: 1, maxLength: 100 };
const role = { type: "string", enum: ROLES };
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, "de");
const highest = (roles: string[]) => (roles.includes("club_admin") ? "club_admin" : roles.includes("head_coach") ? "head_coach" : "coach");

export const feedbackQuery = { type: "object", properties: { clubId: { type: "string", format: "uuid" }, status: { type: "string", enum: ["new", "done"] } } };
export type FeedbackQuery = { clubId?: string; status?: string };
/** Feedback of all clubs: the club tables are closed to the platform scope, so read each club in its own scope. */
export async function allFeedback(db: Db, q: FeedbackQuery) {
  const clubs = (await withPlatform(db, (c) => c.query('SELECT id, name FROM club WHERE ($1::uuid IS NULL OR id = $1)', [q.clubId ?? null]))).rows;
  const rows = await Promise.all(clubs.map(async (k) => (await withClub(db, k.id, (c) => c.query(`${feedbackSelect()} WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.at DESC, f.id LIMIT 200`, [q.status ?? null]))).rows.map((r) => ({ ...r, clubId: k.id, clubName: k.name }))));
  return rows.flat().sort((a, b) => +b.at - +a.at).slice(0, 200);
}

const KEY = /^gtfk_[A-Za-z0-9_-]{43}$/;
/** preValidation for the feedback feed: only `Authorization: Bearer <key>` of a live feedback key counts (never the cookie), and stamps its last use. */
const keyAuth = (db: Db) => async (req: { headers: { authorization?: string } }) => {
  const t = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!t || !KEY.test(t) || !(await db.query("UPDATE feedback_api_key SET last_used_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [sha256(t)])).rowCount) throw new HttpError(401, "unauthenticated");
};

/** Everything of the platform: clubs, their members with login, platform admins, platform settings, sessions and the platform log. Every route needs a platform admin and no chosen club; club data is only reached inside `withClub(clubId)`, so row-level security still guards it. */
export function platformRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const v2 = isV2Api(api);
  const cols = v2 ? `${COLS}, c.delete_after AS "deleteAfter"` : COLS;
  const pre = { preValidation: platformAuth(db) };
  const actor = (req: { user?: { accountId: string; name: string } }) => ({ accountId: req.user!.accountId, name: req.user!.name });

  const clubRow = async (id: string) => {
    const k = (await withPlatform(db, (c) => c.query(`SELECT ${cols} FROM club c WHERE c.id = $1`, [id]))).rows[0];
    if (!k) throw new HttpError(404, "not_found");
    return k;
  };
  // Person and invite counts live in the club, so read them in its scope.
  const decorate = (k: Awaited<ReturnType<typeof clubRow>>) => withClub(db, k.id, async (c) => {
    const ms = (await c.query(`SELECT p.name, p.roles, a.password_hash IS NOT NULL AS pw, a.last_login_at AS "lastLoginAt" FROM person p JOIN account a ON a.id = p.account_id WHERE p.roles && ${COACH}`)).rows;
    const open = (await c.query(`SELECT count(DISTINCT person_id)::int AS n FROM invite WHERE club_id = $1 AND used_at IS NULL AND expires_at > now() AND purpose <> 'verify_email'`, [k.id])).rows[0].n;
    const last = ms.map((m) => m.lastLoginAt as Date | null).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    return { ...k, memberCount: ms.length, admins: ms.filter((m) => m.roles.includes("club_admin")).sort(byName).map((m) => ({ name: m.name, pending: !m.pw })), openInvites: open, lastLoginAt: last ?? null };
  });
  const platformClub = async (id: string) => decorate(await clubRow(id));

  api.get("/platform/clubs", pre, async () => {
    const clubs = (await withPlatform(db, (c) => c.query(`SELECT ${cols} FROM club c`))).rows.sort(byName);
    return Promise.all(clubs.map(decorate));
  });

  api.post("/platform/clubs", { ...pre, schema: { body: { type: "object", additionalProperties: false, required: ["slug", "name", "adminEmail"], properties: { slug: { type: "string", pattern: "^[a-z0-9-]{2,40}$" }, name, adminEmail: { type: "string", format: "email" }, ...(v2 ? { adminFirstName: name, adminLastName: name } : { adminName: name }), features: { type: "array", uniqueItems: true, items: { type: "string", enum: [...FEATURES] } } } } } }, async (req, reply) => {
    const by = actor(req);
    const r = await createClub(db, req.body as any, cfg.publicUrl, by.name, by.accountId);
    return reply.code(201).send({ ...(await platformClub(r.club.id)), inviteUrl: r.inviteUrl });
  });

  api.get("/platform/clubs/:id", pre, async (req) => platformClub((req.params as any).id));

  api.patch("/platform/clubs/:id", { ...pre, schema: { body: { type: "object", additionalProperties: false, properties: { name, features: { type: "array", uniqueItems: true, items: { type: "string", enum: [...FEATURES] } }, status: { type: "string", enum: ["active", "suspended"] }, statusReason: { type: ["string", "null"], maxLength: 500 } } } } }, async (req) => {
    const id = (req.params as any).id;
    const b = req.body as { name?: string; features?: Feature[]; status?: string; statusReason?: string | null };
    if (b.features) checkFeatures(b.features);
    const by = actor(req);
    await withPlatform(db, async (c) => {
      const old = (await c.query("SELECT name, features, packets, status, status_reason AS reason FROM club WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!old) throw new HttpError(404, "not_found");
      const log = (area: PlatformArea, action: string, text: string, detail: object = {}) => platformAudit(c, by, area, action, text, id, detail);
      if (b.name !== undefined && b.name !== old.name) {
        await c.query("UPDATE club SET name = $2 WHERE id = $1", [id, b.name]);
        await log("clubs", "club.rename", `Verein «${old.name}» umbenannt zu «${b.name}»`);
      }
      if (b.features) {
        // Answer 400 here: the CHECK constraint `club_packets_features` of migration 032 would otherwise fail the UPDATE with a 500.
        if (b.features.some((f) => PACKET_OF[f] && !old.packets.includes(PACKET_OF[f]))) throw new HttpError(400, "feature_dependency");
        const now = FEATURES.filter((f) => b.features!.includes(f)); // Keep the canonical order of FEATURES.
        const on = now.filter((f) => !old.features.includes(f)), off = (old.features as Feature[]).filter((f) => !now.includes(f));
        if (on.length || off.length) {
          await c.query("UPDATE club SET features = $2 WHERE id = $1", [id, now]);
          await log("features", "club.features", `Funktionen von «${b.name ?? old.name}» geändert: ${[...on.map((f) => `${FEATURE_NAME[f]} ein`), ...off.map((f) => `${FEATURE_NAME[f]} aus`)].join(", ")}`, { on, off });
        }
      }
      const status = b.status ?? old.status;
      if (status !== old.status || b.statusReason !== undefined) {
        const reason = status === "active" ? null : b.statusReason !== undefined ? b.statusReason : old.reason;
        await c.query("UPDATE club SET status = $2, status_reason = $3, status_changed_at = CASE WHEN status <> $2 THEN now() ELSE status_changed_at END, delete_after = CASE WHEN $2 = 'active' THEN NULL ELSE delete_after END WHERE id = $1", [id, status, reason]);
        if (status !== old.status) await log("clubs", status === "suspended" ? "club.suspend" : "club.unsuspend", `Verein «${b.name ?? old.name}» ${status === "suspended" ? "gesperrt" : "entsperrt"}${reason ? `: ${reason}` : ""}`);
      }
    });
    return platformClub(id);
  });

  // Raw image bodies are read in their own scope.
  api.register(async (r) => {
    imageBodies(r);
    r.put("/platform/clubs/:id/logo", { onRequest: platformAuth(db), bodyLimit: LOGO_BODY_LIMIT }, async (req, reply) => {
      const { body, type } = readLogo(req);
      await tx(db, async (c) => {
        if (!(await c.query("UPDATE club SET logo = $2, logo_type = $3 WHERE id = $1", [(req.params as any).id, body, type])).rowCount) throw new HttpError(404, "not_found");
        await platformAudit(c, actor(req), "clubs", "club.logo_set", "Vereinslogo geändert", (req.params as any).id, { type, bytes: body.length });
      }, {});
      return reply.code(204).send();
    });
    r.delete("/platform/clubs/:id/logo", { onRequest: platformAuth(db) }, async (req, reply) => {
      await tx(db, async (c) => {
        const id = (req.params as any).id;
        if (!(await c.query("SELECT 1 FROM club WHERE id = $1", [id])).rowCount) throw new HttpError(404, "not_found");
        if ((await c.query("UPDATE club SET logo = NULL, logo_type = NULL WHERE id = $1 AND logo IS NOT NULL", [id])).rowCount) await platformAudit(c, actor(req), "clubs", "club.logo_delete", "Vereinslogo entfernt", id);
      }, {});
      return reply.code(204).send();
    });
  });

  api.get("/platform/accounts", { ...pre, schema: { querystring: { type: "object", required: ["email"], properties: { email: { type: "string", minLength: 3, maxLength: 200 } } } } }, async (req) => {
    const a = await accountInfo(db, (req.query as { email: string }).email.trim().toLowerCase());
    return { exists: !!a, name: a?.name ?? null, clubs: a?.clubs ?? [] };
  });

  // Every account with its coach-role persons; v2 only. Accounts come from the platform scope, persons and invites club by club (as allFeedback does), so row-level security still guards them.
  if (v2) api.get("/platform/users", pre, async (req) => {
    const accounts = (await withPlatform(db, (c) => c.query('SELECT id, email, platform_admin, login_locked, password_hash IS NOT NULL AS has_password FROM account'))).rows;
    const clubs = (await withPlatform(db, (c) => c.query("SELECT id, name FROM club"))).rows;
    const per = (await Promise.all(clubs.map(async (k) => (await withClub(db, k.id, (c) => c.query(
      `SELECT p.id, p.account_id, p.roles, EXISTS (SELECT 1 FROM invite i WHERE i.person_id = p.id AND i.used_at IS NULL AND i.expires_at > now() AND i.purpose <> 'verify_email') AS invited FROM person p WHERE p.account_id IS NOT NULL AND p.roles && ${COACH}`))).rows.map((r) => ({ ...r, clubId: k.id, clubName: k.name as string }))))).flat();
    await platformAudit(db, actor(req), "members", "users.list", "Benutzerliste geöffnet");
    const by = (a: string | null, b: string | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b, "de"));
    return accounts.map((a) => {
      const mine = per.filter((p) => p.account_id === a.id);
      return {
        accountId: a.id, email: a.email, platformAdmin: a.platform_admin,
        login: a.login_locked ? "locked" : a.has_password ? "active" : mine.some((p) => p.invited) ? "invited" : "never",
        clubs: mine.map((p) => ({ clubId: p.clubId, clubName: p.clubName, personId: p.id, role: highest(p.roles) })).sort((x, y) => x.clubName.localeCompare(y.clubName, "de")),
      };
    }).sort((x, y) => by(x.email, y.email) || x.accountId.localeCompare(y.accountId));
  });

  // Members with login: people of the club with an account and a coach role.
  const members = async (clubId: string, personId?: string) => {
    await clubRow(clubId);
    const rows = (await withClub(db, clubId, (c) => c.query(MEMBER_SQL + (personId ? " AND p.id = $1" : ""), personId ? [personId] : []))).rows;
    const out = await Promise.all(rows.map(async ({ roles, ...m }) => ({
      ...m, role: highest(roles),
      // shortcut: one query per member, because the account scope shows only one account's rows; fine for a club's few members, upgrade by joining through a view when lists reach hundreds.
      otherClubs: (await withAccount(db, m.accountId, (c) => c.query(`SELECT count(*)::int AS n FROM person WHERE account_id = $1 AND club_id <> $2 AND roles && ${COACH}`, [m.accountId, clubId]))).rows[0].n as number,
    })));
    return out.sort(byName);
  };
  /** The member in the club's scope, 404 when the person has no login here. */
  const member = async (c: Q, personId: string) => {
    const m = (await c.query(`SELECT COALESCE(a.email, a.username) AS email, p.roles, p.account_id FROM person p JOIN account a ON a.id = p.account_id WHERE p.id = $1 AND p.account_id IS NOT NULL AND p.roles && ${COACH}`, [personId])).rows[0];
    if (!m) throw new HttpError(404, "not_found");
    return m as { email: string; roles: string[]; account_id: string };
  };

  api.get("/platform/clubs/:id/members", pre, async (req) => members((req.params as any).id));

  api.post("/platform/clubs/:id/members", { ...pre, schema: { body: { type: "object", additionalProperties: false, required: ["email", "role", "send"], properties: { email: { type: "string", minLength: 3, maxLength: 200 }, ...(v2 ? { firstName: name, lastName: name } : { name }), role, send: { type: "boolean" } } } } }, async (req, reply) => {
    const id = (req.params as any).id;
    const b = req.body as { email: string; name?: string; firstName?: string; lastName?: string; role: (typeof ROLES)[number]; send: boolean };
    const club = await clubRow(id);
    const email = cleanEmail(b.email);
    const known = await accountInfo(db, email);
    // v2: both name parts or neither; an existing account's person fills in what is missing. v1: one name, which a database trigger splits.
    if ((b.firstName === undefined) !== (b.lastName === undefined)) throw new HttpError(400, "validation");
    const who = b.firstName !== undefined ? { firstName: namePart(b.firstName), lastName: namePart(b.lastName!) } : b.name ? { name: b.name } : known?.first ? { firstName: known.first, lastName: known.last ?? "" } : {};
    const personName = who.firstName ? fullName(who.firstName, who.lastName!) : who.name;
    if (!personName) throw new HttpError(400, "validation"); // A new address needs a name.
    const by = actor(req);
    const intro = `Du wurdest zu «${club.name}» auf GeTu.club hinzugefügt.\nSetze dein Passwort über diesen Link. Danach meldest du dich mit dieser E-Mail-Adresse an.`;
    const m = await withClub(db, id, async (c) => {
      const r = await addMember(c, { email, ...who, roles: MEMBER_ROLES[b.role], known, club: club.name, publicUrl: cfg.publicUrl, send: b.send, by: "platform", intro });
      await audit(c, "platform", "people", "person.create", { personId: r.personId, roles: MEMBER_ROLES[b.role] });
      await platformAudit(c, by, "members", "member.add", `Mitglied ${email} hinzugefügt (${known ? "bestehendes Login" : "neues Login"}, ${{ coach: "Leitung", head_coach: "Hauptleitung", club_admin: "Admin" }[b.role]}) in «${club.name}»`, id, { personId: r.personId });
      return r;
    });
    reply.code(201);
    return { member: (await members(id, m.personId))[0], ...(!b.send && m.url ? { url: m.url } : {}) };
  });

  api.patch("/platform/clubs/:id/members/:personId", { ...pre, schema: { body: { type: "object", additionalProperties: false, properties: { role, loginLocked: { type: "boolean" } } } } }, async (req) => {
    const { id, personId } = req.params as { id: string; personId: string };
    const b = req.body as { role?: (typeof ROLES)[number]; loginLocked?: boolean };
    const by = actor(req);
    const club = await clubRow(id);
    await withClub(db, id, async (c) => {
      const cur = await member(c, personId);
      const self = (await c.query("SELECT id FROM person WHERE account_id = $1", [by.accountId])).rows[0]?.id; // The caller's own person in this club, if they are a member.
      const roles = b.role && [...MEMBER_ROLES[b.role], ...cur.roles.filter((r: string) => r === "participant" || r === "js_coach")]; // The club's own flags (participant and js_coach) stay as they are.
      const done = await updatePerson(c, personId, { roles, loginLocked: b.loginLocked }, "platform", self);
      if (!done) return;
      const what = [done.roles && `Rolle zu ${roleText(done.roles)}`, done.loginLocked !== undefined && (done.loginLocked ? "Login gesperrt" : "Login entsperrt")].filter(Boolean).join(", ");
      await platformAudit(c, by, "members", "member.update", `Mitglied ${cur.email} in «${club.name}» geändert: ${what}`, id, { personId });
    });
    return (await members(id, personId))[0];
  });

  api.delete("/platform/clubs/:id/members/:personId", pre, async (req, reply) => {
    const { id, personId } = req.params as { id: string; personId: string };
    const by = actor(req);
    const club = await clubRow(id);
    await withClub(db, id, async (c) => {
      const { email } = await member(c, personId);
      // Before the removal: an account that goes with it takes its address out of this line too.
      await platformAudit(c, by, "members", "member.remove", `Mitglied ${email} aus «${club.name}» entfernt`, id, { personId });
      await removePerson(c, personId, "platform", "unlink");
    });
    return reply.code(204).send();
  });

  api.post("/platform/clubs/:id/members/:personId/invite", { ...pre, schema: { body: { type: ["object", "null"], additionalProperties: false, properties: { send: { type: "boolean" } } } } }, async (req) => {
    const { id, personId } = req.params as { id: string; personId: string };
    const by = actor(req);
    const club = await clubRow(id);
    return withClub(db, id, async (c) => {
      const { email } = await member(c, personId);
      const intro = `Du wurdest zu «${club.name}» auf GeTu.club hinzugefügt.\nSetze dein Passwort über diesen Link. Danach meldest du dich mit dieser E-Mail-Adresse an.`;
      const r = await invitePerson(c, cfg.publicUrl, personId, { by: "platform", send: (req.body as { send?: boolean } | null)?.send, intro });
      await platformAudit(c, by, "members", "member.invite", `Einmal-Link für ${email} von «${club.name}» erzeugt`, id, { personId });
      return r;
    });
  });

  const admin = async (id: string) => {
    const a = (await withPlatform(db, (c) => c.query('SELECT id AS "accountId", email, created_at AS since FROM account WHERE id = $1 AND platform_admin', [id]))).rows[0];
    if (!a) throw new HttpError(404, "not_found");
    return { ...a, name: await accountName(db, id), clubs: await accountClubs(db, id) };
  };
  api.get("/platform/admins", pre, async () => {
    const ids = (await withPlatform(db, (c) => c.query("SELECT id FROM account WHERE platform_admin"))).rows;
    return (await Promise.all(ids.map((a) => admin(a.id)))).sort(byName);
  });
  api.post("/platform/admins", { ...pre, schema: { body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 3, maxLength: 200 } } } } }, async (req, reply) => {
    const email = cleanEmail((req.body as { email: string }).email);
    const by = actor(req);
    const id = await withPlatform(db, async (c) => {
      // Verified: anyone can put an address they do not read on an account.
      const a = (await c.query("UPDATE account SET platform_admin = true WHERE lower(email) = $1 AND email_verified_at IS NOT NULL RETURNING id, platform_admin", [email])).rows[0];
      if (!a) throw new HttpError(404, "not_found");
      await platformAudit(c, by, "admins", "admin.add", `Plattform-Admin ${email} hinzugefügt`, null, { accountId: a.id });
      return a.id as string;
    });
    reply.code(201);
    return admin(id);
  });
  api.delete("/platform/admins/:accountId", pre, async (req, reply) => {
    const id = (req.params as any).accountId;
    await withPlatform(db, async (c) => {
      const admins = (await c.query("SELECT id, email FROM account WHERE platform_admin FOR UPDATE")).rows;
      const a = admins.find((x) => x.id === id);
      if (!a) throw new HttpError(404, "not_found");
      if (admins.length === 1) throw new HttpError(409, "last_platform_admin");
      await c.query("UPDATE account SET platform_admin = false WHERE id = $1", [id]);
      await c.query("DELETE FROM login_session WHERE account_id = $1 AND support_grant_id IS NOT NULL", [id]);
      await platformAudit(c, actor(req), "admins", "admin.remove", `Plattform-Admin ${a.email ?? id} entfernt`, null, { accountId: id });
    });
    return reply.code(204).send();
  });

  // Platform settings; version 2 adds the minimum client builds.
  const keys: string[] = v2 ? [...PLATFORM_KEYS, ...Object.keys(CLIENT_MINIMUM_PROPS)] : PLATFORM_KEYS;
  const read = async (q: Q) => ({ ...(await getSettings(q)), ...(v2 ? await getClientMinimums(q) : {}) }) as Record<string, string | number | boolean | null>;
  const pick = (s: Record<string, unknown>) => Object.fromEntries(keys.map((k) => [k, s[k]]));
  api.get("/platform/settings", pre, async () => pick(await read(db)));
  api.patch("/platform/settings", { ...pre, schema: { body: { type: "object", additionalProperties: false, properties: Object.fromEntries(keys.map((k) => [k, { ...SETTING_PROPS, ...CLIENT_MINIMUM_PROPS }[k as keyof typeof SETTING_PROPS]])) } } }, async (req) => {
    const b = req.body as Record<string, string | number | boolean | null>;
    return tx(db, async (c) => {
      const old = await read(c);
      const changed = Object.entries(b).filter(([k, v]) => v !== old[k]);
      if (changed.length) {
        await storePlatform(c, changed);
        // Texts can be long, so the audit entry names only the field.
        const label = (k: string) => ({ ...LABELS, ...CLIENT_MINIMUM_LABELS })[k as keyof typeof LABELS];
        const part = ([k, v]: (typeof changed)[number]) => (typeof v === "string" ? label(k) : `${label(k)} ${old[k]} → ${v}`);
        await platformAudit(c, actor(req), "system", "settings.update", `Plattform-Einstellungen geändert: ${changed.map(part).join(", ")}`, null, { keys: changed.map(([k]) => k) });
      }
      return pick(await read(c));
    }, {});
  });

  api.post("/platform/sessions/revoke", pre, async (req) =>
    tx(db, async (c) => {
      const removed = (await c.query("DELETE FROM login_session WHERE token_hash <> $1", [sha256(req.cookies[COOKIE]!)])).rowCount ?? 0;
      await platformAudit(c, actor(req), "system", "sessions.revoke_all", `Alle anderen Sitzungen in allen Vereinen abgemeldet (${removed})`, null, { removed });
      return { removed };
    }, {}),
  );

  api.get("/platform/feedback", { ...pre, schema: { querystring: feedbackQuery } }, async (req) => allFeedback(db, req.query as FeedbackQuery));

  api.get("/feedback-export", { preValidation: keyAuth(db), schema: { querystring: feedbackQuery } }, async (req) => allFeedback(db, req.query as FeedbackQuery));
  const shotSchema = { querystring: { type: "object", required: ["clubId"], properties: { clubId: { type: "string", format: "uuid" } } } };
  const screenshot = async (req: FastifyRequest, reply: FastifyReply) => {
    const row = (await withClub(db, (req.query as { clubId: string }).clubId, (c) => c.query("SELECT screenshot, screenshot_type, screenshot_sealed FROM feedback WHERE id::text = $1", [(req.params as { id: string }).id]))).rows[0];
    if (!row?.screenshot && !row?.screenshot_sealed) throw new HttpError(404, "not_found");
    return reply.header("Content-Security-Policy", "default-src 'none'").header("X-Content-Type-Options", "nosniff").type(row.screenshot ? row.screenshot_type : "application/octet-stream").send(row.screenshot ?? row.screenshot_sealed);
  };
  if (v2) api.get("/platform/feedback/:id/screenshot", { ...pre, schema: shotSchema }, screenshot);
  api.get("/feedback-export/:id/screenshot", { preValidation: keyAuth(db), schema: shotSchema }, screenshot);

  const args = (q: { clubId?: string; area?: string; from?: string; to?: string }, cursor: string | null, limit: number) => [q.clubId ?? null, q.area ?? null, q.from ?? null, q.to ?? null, cursor, limit];
  api.get("/platform/audit", { ...pre, schema: { querystring: { ...auditFilters, properties: { ...auditFilters.properties, cursor: { type: "string", pattern: "^\\d{1,18}$" } } } } }, async (req) => {
    const q = req.query as Parameters<typeof args>[0] & { cursor?: string };
    const rows = (await db.query(AUDIT_SQL, args(q, q.cursor ?? null, 51))).rows;
    const items = rows.slice(0, 50);
    return { items, nextCursor: rows.length > 50 ? items[49].id : null };
  });
  api.get("/platform/audit.csv", { ...pre, schema: { querystring: auditFilters } }, async (req, reply) => {
    const rows = (await db.query(AUDIT_SQL, args(req.query as object, null, 1_000_000))).rows;
    const lines = [["Zeit", "Person", "Verein", "Bereich", "Aktion", "Was"].map(csv).join(",")];
    for (const r of rows) lines.push([r.at.toISOString(), r.actor, r.clubName ?? "", r.area, r.action, r.text].map(csv).join(","));
    reply.header("Content-Disposition", 'attachment; filename="plattform-protokoll.csv"').type("text/csv; charset=utf-8");
    return lines.join("\r\n") + "\r\n";
  });
}
