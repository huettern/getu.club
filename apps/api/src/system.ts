import type { FastifyInstance, FastifyRequest } from "fastify";
import { listBackups, openBackup, recentDump, runBackup } from "./backup.js";
import { audit, platformAudit } from "./audit.js";
import { auth, COOKIE, platformAuth, registrationOpen } from "./auth.js";
import { isV2 } from "./codes.js";
import { HttpError } from "./errors.js";
import type { Config } from "./app.js";
import { tx, type Db } from "./db.js";
import { queueMail, sendNow, wrapHtml } from "./mail.js";
import { sha256 } from "./password.js";
import { isV2Api } from "./edge.js";
import { getClientMinimums, getSettings, PLATFORM_KEYS, SETTING_PROPS, storePlatform, type Settings } from "./settings.js";

const MAX_LOGO = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Registers the raw image body parsers of the logo routes on `r` (an own plugin scope). Auth runs first (onRequest), so nobody anonymous makes the server read a body. */
export function imageBodies(r: FastifyInstance) {
  r.removeAllContentTypeParsers();
  for (const t of ["image/png", "image/svg+xml"]) r.addContentTypeParser(t, { parseAs: "buffer" }, (_req, body, done) => done(null, body));
}

/** The checked logo of a PUT request. A comment in the pattern cannot run past its own end, which would let a small file backtrack for minutes. An SVG (scalable vector graphics) may carry script: it is served with a content security policy (CSP) and nosniff (GET /club/logo), which keeps it inert even when opened on its own. */
export function readLogo(req: FastifyRequest) {
  const body = req.body as Buffer;
  const type = req.headers["content-type"]!.split(";")[0].trim();
  const ok = type === "image/png" ? body.subarray(0, 8).equals(PNG) : /^(﻿)?\s*(<\?xml[^>]*\?>\s*)?(<!--(?:(?!-->)[\s\S])*-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(body.toString("utf8", 0, 2048));
  if (body.length > MAX_LOGO) throw new HttpError(413, "validation"); // Checked here, not by Fastify's bodyLimit, which would answer 400 like every other oversize body.
  if (!body.length || !ok) throw new HttpError(400, "validation");
  return { body, type };
}
export const LOGO_BODY_LIMIT = 8 * MAX_LOGO;
const filters = {
  type: "object",
  properties: { area: { type: "string", enum: ["plan", "calendar", "people", "system", "auth", "mail", "elements", "settings", "pay"] }, personId: { type: "string", format: "uuid" }, from: { type: "string", format: "date" }, to: { type: "string", format: "date" } },
};
const AUDIT_SQL = `SELECT id::text, at, person_id AS "personId", actor, area, action, text, detail FROM audit_log
  WHERE ($1::text IS NULL OR area = $1) AND ($2::uuid IS NULL OR person_id = $2)
    AND ($3::date IS NULL OR at >= $3::date::timestamp AT TIME ZONE 'Europe/Zurich')
    AND ($4::date IS NULL OR at < ($4::date + 1)::timestamp AT TIME ZONE 'Europe/Zurich')
    AND ($5::bigint IS NULL OR id < $5) ORDER BY audit_log.id DESC LIMIT $6`;
// A leading =, +, - or @ would run as a formula in a spreadsheet.
export const csv = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;

export function systemRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const admin = { preValidation: auth(db, "club_admin") };
  // Backups and the status are platform-wide: platform admins only, no club needed.
  // The mail transport is platform-wide: a platform admin needs no club, and a club admin works in their own.
  const mail = { preValidation: async (req: FastifyRequest) => {
    await auth(db, undefined, "optional")(req);
    if (!req.user!.platformAdmin && !req.user!.roles.includes("club_admin")) throw new HttpError(403, "forbidden");
  } };
  const platform = { preValidation: platformAuth(db) };
  // Public: platform data only, never a club, since nothing before login may reveal which clubs exist.
  api.get("/public/login-page", async () => {
    const s = await getSettings(db);
    return { privacyUrl: s.privacyUrl, env: cfg.appEnv, passwordResetEnabled: s.passwordResetEnabled && cfg.mailEnabled, usernameLoginUntil: s.usernameLoginUntil, ...(isV2() && { passwordMinLength: s.passwordMinLength, registrationEnabled: !!(await registrationOpen(db)) }) };
  });

  // Behind a login, unlike the login page: a link can name a club.
  if (isV2Api(api)) api.get("/app-links", { preValidation: auth(db, undefined, false) }, async () => {
    const { androidTestGroupUrl, androidTestUrl, iosTestUrl } = await getClientMinimums(db);
    return { androidTestGroupUrl, androidTestUrl, iosTestUrl };
  });

  // Own scope: raw image bodies. Auth runs first (onRequest), so nobody anonymous makes the server read a body.
  api.register(async (r) => {
    imageBodies(r);
    const clubId = "nullif(current_setting('app.club_id', true), '')::uuid";

    r.get("/club/logo", { onRequest: auth(db) }, async (req, reply) => {
      const row = (await db.query(`SELECT logo, logo_type FROM club WHERE id = ${clubId}`)).rows[0];
      if (!row?.logo) throw new HttpError(404, "not_found");
      // An SVG may carry script: the CSP and nosniff keep it inert even when opened on its own.
      if (row.logo_type === "image/svg+xml") reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
      return reply.header("X-Content-Type-Options", "nosniff").type(row.logo_type).send(row.logo);
    });

    r.put("/club/logo", { onRequest: auth(db, "club_admin"), bodyLimit: LOGO_BODY_LIMIT }, async (req, reply) => {
      const { body, type } = readLogo(req);
      await tx(db, async (c) => {
        await c.query(`UPDATE club SET logo = $1, logo_type = $2 WHERE id = ${clubId}`, [body, type]);
        await audit(c, req.user!, "system", "club.logo_set", { type, bytes: body.length });
      });
      return reply.code(204).send();
    });

    r.delete("/club/logo", { onRequest: auth(db, "club_admin") }, async (req, reply) => {
      await tx(db, async (c) => {
        if ((await c.query(`UPDATE club SET logo = NULL, logo_type = NULL WHERE id = ${clubId} AND logo IS NOT NULL`)).rowCount)
          await audit(c, req.user!, "system", "club.logo_delete");
      });
      return reply.code(204).send();
    });
  });

  api.get("/settings", admin, async () => getSettings(db));

  api.patch("/settings", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["usernameLoginUntil"], properties: SETTING_PROPS } } }, async (req) => {
    const b = req.body as Partial<Settings>;
    return tx(db, async (c) => {
      const old = await getSettings(c);
      const changed = Object.entries(b).filter(([k, v]) => v !== old[k as keyof Settings]) as [keyof Settings, string | number | boolean | null][];
      const isPlatform = ([k]: (typeof changed)[number]) => PLATFORM_KEYS.includes(k);
      // Login rules and backups apply to every club.
      if (changed.some(isPlatform) && !req.user!.platformAdmin) throw new HttpError(403, "forbidden");
      if (changed.length) {
        const store = (table: string, rows: typeof changed, conflict: string) => rows.length && c.query(`INSERT INTO ${table} (key, value) SELECT key, value FROM jsonb_each($1::jsonb) ON CONFLICT (${conflict}) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(Object.fromEntries(rows))]);
        await storePlatform(c, changed.filter(isPlatform));
        await store("setting", changed.filter((e) => !isPlatform(e) && e[0] !== "clubName"), "club_id, key");
        const name = changed.find(([k]) => k === "clubName");
        if (name) await c.query("UPDATE club SET name = $1 WHERE id = nullif(current_setting('app.club_id', true), '')::uuid", [name[1]]);
        await audit(c, req.user!, "system", "settings.update", { keys: changed.map(([k]) => k) });
      }
      return getSettings(c);
    });
  });

  api.get("/system/mail", mail, async () => {
    const one = async (where: string) => (await db.query(`SELECT last_attempt_at AS at, last_error AS text FROM mail_outbox WHERE ${where} ORDER BY last_attempt_at DESC LIMIT 1`)).rows[0];
    const newest = await one("last_attempt_at IS NOT NULL"); // A success clears last_error, so a failing newest attempt means the state is "error".
    const failed = await one("last_error IS NOT NULL");
    const sentToday = (await db.query("SELECT count(*)::int AS n FROM mail_outbox WHERE status = 'sent' AND sent_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') AT TIME ZONE 'Europe/Zurich'")).rows[0].n;
    return {
      state: !cfg.mailEnabled ? "off" : newest?.text ? "error" : "ready",
      host: cfg.mailEnabled ? cfg.smtpHost : null, from: cfg.mailFrom || null, sentToday, dailyLimit: 300, lastError: failed ?? null,
    };
  });

  api.post("/system/mail/test", mail, async (req, reply) => {
    const to = (await db.query("SELECT email FROM account WHERE id = $1 AND email_verified_at IS NOT NULL", [req.user!.accountId])).rows[0]?.email;
    if (!cfg.mailEnabled || !to) throw new HttpError(400, "validation");
    const text = "Diese Test-E-Mail zeigt, dass der Mailversand von GeTu.club funktioniert.";
    const mail = { kind: "test", to, subject: "Test-E-Mail von GeTu.club", text, html: wrapHtml(`<p>${text}</p>`) };
    if (req.user!.clubId) await queueMail(db, mail);
    else await sendNow(cfg.mailFrom, mail).catch((e) => { req.log.error({ errClass: e?.constructor?.name }); throw new HttpError(502, "mail_failed"); });
    return reply.status(202).send();
  });

  api.delete("/auth/sessions", admin, async (req) =>
    tx(db, async (c) => {
      const removed = (await c.query("DELETE FROM login_session WHERE club_id = nullif(current_setting('app.club_id', true), '')::uuid AND token_hash <> $1", [sha256(req.cookies[COOKIE]!)])).rowCount ?? 0;
      await audit(c, req.user!, "auth", "sessions.logout_all", { removed });
      return { removed };
    }),
  );

  api.get("/admin/status", platform, async () => {
    const one = async (sql: string) => (await db.query(sql).then((r) => r.rows[0]).catch(() => null)) as Record<string, any> | null;
    const mig = await one("SELECT max(name) AS n FROM schema_migration");
    return {
      env: cfg.appEnv, version: cfg.version, buildDate: cfg.buildDate, publicUrl: cfg.publicUrl,
      database: { reachable: mig !== null, migration: mig?.n ?? null },
      lastBackup: (await one("SELECT value FROM platform_setting WHERE key = 'lastBackup'"))?.value ?? null,
      sessions: Number((await one("SELECT count(*) AS n FROM login_session WHERE expires_at > now() AND key_id IS NULL"))?.n ?? 0),
    };
  });

  api.get("/backups", platform, async () => listBackups(db, cfg));

  api.post("/backups", platform, async (req, reply) => {
    const recent = await recentDump(db, cfg, "manual");
    if (recent) return reply.status(201).send(recent);
    const b = await runBackup(db, cfg, "manual", req.user!.accountId);
    await platformAudit(db, { accountId: req.user!.accountId, name: req.user!.name }, "backup", "backup.create", `Datensicherung von Hand erstellt (${b.name})`, null, { name: b.name });
    return reply.status(201).send(b);
  });

  api.get("/backups/:name", platform, async (req, reply) => {
    const name = (req.params as { name: string }).name;
    if (!(await listBackups(db, cfg)).some((b) => b.name === name)) throw new HttpError(404, "not_found");
    return reply.header("Content-Disposition", `attachment; filename="${name}"`).type("application/octet-stream").send(openBackup(cfg, name));
  });

  const args = (q: { area?: string; personId?: string; from?: string; to?: string }, cursor: string | null, limit: number) => [q.area ?? null, q.personId ?? null, q.from ?? null, q.to ?? null, cursor, limit];

  api.get("/audit", { ...admin, schema: { querystring: { ...filters, properties: { ...filters.properties, cursor: { type: "string", pattern: "^\\d{1,18}$" } } } } }, async (req) => {
    const q = req.query as Parameters<typeof args>[0] & { cursor?: string };
    const rows = (await db.query(AUDIT_SQL, args(q, q.cursor ?? null, 51))).rows;
    const items = rows.slice(0, 50);
    return { items, nextCursor: rows.length > 50 ? items[49].id : null };
  });

  api.get("/audit.csv", { ...admin, schema: { querystring: filters } }, async (req, reply) => {
    const rows = (await db.query(AUDIT_SQL, args(req.query as object, null, 1_000_000))).rows;
    const lines = [["Zeit", "Person", "Bereich", "Aktion", "Was"].map(csv).join(",")];
    for (const r of rows) lines.push([r.at.toISOString(), r.actor, r.area, r.action, r.text].map(csv).join(","));
    reply.header("Content-Disposition", 'attachment; filename="protokoll.csv"').type("text/csv; charset=utf-8");
    return lines.join("\r\n") + "\r\n";
  });
}
