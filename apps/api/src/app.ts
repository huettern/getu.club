import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import { apiKeyRoutes } from "./apiKeys.js";
import { attendanceRoutes } from "./attendance.js";
import { calendarFeedRoutes } from "./calendarFeeds.js";
import { audit } from "./audit.js";
import { reminderRoutes } from "./reminders.js";
import { authRoutes } from "./auth.js";
import { boardRoutes } from "./board.js";
import { clientHook } from "./clients.js";
import { contestRoutes } from "./contests.js";
import { cryptoRoutes } from "./crypto.js";
import { isV2Api, v1Edge, v2Edge } from "./edge.js";
import { getuGroupRoutes } from "./getuGroups.js";
import { requestScope, scoped, tx, type Db, logErr } from "./db.js";
import { feedbackRoutes } from "./feedback.js";
import { elementListRoutes } from "./elementLists.js";
import { elementRoutes } from "./elements.js";
import { gymnastRoutes } from "./gymnasts.js";
import { HttpError } from "./errors.js";
import { guardFeatures } from "./features.js";
import { joinRoutes } from "./join.js";
import { jsRoutes } from "./js.js";
import { ndsRoutes } from "./nds.js";
import { planRoutes } from "./planning.js";
import { platformRoutes } from "./platform.js";
import { rulesRoutes } from "./rules.js";
import { scheduleRoutes } from "./schedule.js";
import { payRoutes } from "./pay.js";
import { seasonRoutes } from "./season.js";
import { supportHooks, supportRoutes } from "./support.js";
import { systemRoutes } from "./system.js";

/** `dump` is the full `pg_dump` command (PostgreSQL's dump tool, custom format, to stdout); `backupDir` is where dumps are kept. */
export type Config = {
  appEnv: string; publicUrl: string; version: string; buildDate: string; backupDir: string; dump: string[];
  /** age public keys; with any, every dump is encrypted to them. */
  backupRecipients?: string[];
  /** The one peer address whose X-Forwarded-For header is believed (the Caddy reverse proxy); empty trusts nobody. */
  trustProxy: string;
  /** Keys the salt of `POST /auth/prelogin` for an unknown e-mail (16 to 64 bytes). */
  preloginSecret: string;
  /** Hex of the support team's X25519 public key (`SUPPORT_PK`); empty refuses every grant. */
  supportPk?: string;
  /** Hex of the feedback sealing key (`FEEDBACK_PK`); empty stores feedback in plaintext. */
  feedbackPk?: string;
  /** Where the request log goes instead of stdout (a test reads it). */
  logStream?: NodeJS.WritableStream;
  mailEnabled: boolean; smtpHost: string; smtpPort: number; smtpUser: string; smtpPassword: string; mailFrom: string;
};

const TITLES: Record<string, string> = { feature_off: "Feature switched off", club_suspended: "Club suspended", unauthenticated: "Not logged in", forbidden: "Forbidden", not_found: "Not found", validation: "Invalid input", preview_stale: "Preview is stale", discipline_clash: "Discipline clash", login_locked: "Too many failed logins", rate_limited: "Too many requests", mass_withdrawal: "Mass withdrawal", list_stale: "List changed meanwhile", club_required: "No club chosen", client_outdated: "Client outdated", key_missing: "No account key", key_exists: "Account key exists", password_upgrade_required: "Password upgrade required", unlock_exists: "Unlock method exists", last_fallback: "Last fallback unlock", roster_stale: "Roster changed meanwhile", wraps_incomplete: "Key wraps incomplete", key_epoch_stale: "Key epoch stale", privacy_version_stale: "Privacy version stale", privacy_acceptance_required: "Privacy agreement not accepted", account_shared: "Account belongs to other clubs", js_place_missing: "Course has no place", support_inactive: "Support access ended", contest_not_live: "Contest is not live", acting_ended: "Acting has ended", registration_closed: "Registration is closed", grades_exist: "Grades would be deleted", feed_limit: "Too many subscribed calendars", feed_not_allowed: "Link not allowed", feed_unreachable: "Link not reachable", feed_http_status: "The source answered with an error", feed_too_large: "File too large", feed_not_ics: "Not a calendar file", feed_empty: "Calendar without events", feed_too_many: "Too many events" };

/** Request log fields as Fastify's default, but with the route pattern instead of the URL, because invite, reset, registration and device tokens sit in paths. */
export const logReq = (req: any) => ({
  method: req.method,
  // Unmatched routes have no pattern, so strip the query and the token segments by hand.
  // shortcut: only the first /invites, /registrations, /join-links or /devices segment is stripped and malformed separators such as `;` are not, upgrade when a route puts a secret elsewhere in its path.
  // A new route with a secret in its path must be added to this regex.
  url: req.routeOptions?.url ?? String(req.url).split("?")[0].replace(/\/(invites|registrations|join-links|devices)\/[^/]+/, "/$1/:token"),
  version: req.headers?.["accept-version"],
  host: req.host,
  remoteAddress: req.ip,
  remotePort: req.socket?.remotePort,
});

/** pino takes an error's message as the line's message when none is given; a database error gets a fixed one. */
function logMethod(this: any, args: any[], method: (...a: any[]) => void) {
  const err = args[0] instanceof Error ? args[0] : args[0]?.err;
  if (!err) return method.apply(this, args);
  method.call(this, args[0] === err ? { err } : args[0], err.severity ? "database error" : (args[1] ?? err.message));
}

/** An `error` event without a listener ends the process, as a database restart would raise it on an idle connection or between two queries of a transaction. */
export function guardPool(pool: pg.Pool) {
  const log = (e: Error) => console.error("database connection:", logErr(e));
  pool.on("error", log);
  pool.on("connect", (c) => c.on("error", log));
}

/** Every change made while acting as a person or with an API key gets a log line (ADR 0025 and 0031): the route's own, else this one (route and ids), without the body. A line that cannot be written turns the answer into 500. */
function actingHook(app: FastifyInstance, db: Db) {
  app.addHook("onSend", async (req, reply, payload) => {
    const u = req.user;
    const route = (req.routeOptions.url ?? "").replace(/^\/api\/v2/, "");
    const by = u?.actor ?? u?.apiKey;
    if (!u || !by || by.logged || req.method === "GET" || req.method === "HEAD" || reply.statusCode < 200 || reply.statusCode >= 300 || route.endsWith("/preview")) return payload;
    try {
      await tx(db, (c) => audit(c, u, "auth", u.actor ? "acting.write" : "api_key.write", { method: req.method, route, params: req.params ?? {} }), { clubId: u.clubId! });
    } catch (e) {
      req.log.error(e);
      reply.status(500).removeHeader("content-type");
      return "";
    }
    return payload;
  });
}

export function buildApp(db: Db, cfg: Config) {
  const app = Fastify({
    logger: (cfg.appEnv !== "test" || !!cfg.logStream) && { serializers: { req: logReq, err: logErr }, hooks: { logMethod }, ...(cfg.logStream && { stream: cfg.logStream }) },
    trustProxy: cfg.trustProxy || false, // The client IP comes from the X-Forwarded-For header that Caddy sets, believed only from Caddy's address.
    // Reject unknown properties instead of stripping them silently, and do not coerce types in bodies.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });
  app.register(cookie);
  // Answers hold personal data, and Cloudflare caches by file extension (`.csv`) without looking at the session cookie; a route that may be cached sets its own header.
  app.addHook("onSend", async (_req, reply, payload) => {
    if (!reply.hasHeader("cache-control")) reply.header("Cache-Control", "private, no-store");
    return payload;
  });
  // One scope per request: the auth hook sets its club, and the routes' db runs every query in that club.
  app.addHook("onRequest", (req, _reply, done) => requestScope.run({ v2: req.url.startsWith("/api/v2/") }, done));
  clientHook(app, db); // The plain pool: the request counts have no club.
  db = scoped(db);
  supportHooks(app, db);
  actingHook(app, db);

  app.setErrorHandler((err: any, req, reply) => {
    let status = 500;
    let code = "internal";
    let extra = {};
    if (err instanceof HttpError) {
      ({ status, code, extra } = err);
      if ("retryAfter" in extra) reply.header("Retry-After", String(extra.retryAfter));
    }
    else if (err.statusCode === 413 && (req.routeOptions.config as { tooLarge?: boolean }).tooLarge) [status, code] = [413, "validation"]; // Fastify's body limit, where the contract names 413 (the logo route checks its own).
    else if (err.validation || err.statusCode === 400 || err.statusCode === 413 || err.statusCode === 415 || ["22007", "22008", "23514", "23503", "23505"].includes(err.code)) [status, code] = [400, "validation"];
    else if (err.code === "22P02") [status, code] = [404, "not_found"]; // A malformed UUID in a path means the resource does not exist.
    else req.log.error(err);
    reply.status(status).type("application/problem+json").send({ type: "about:blank", title: TITLES[code] ?? code, status, code, ...extra });
  });
  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).type("application/problem+json").send({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
  });

  for (const prefix of ["/api/v1", "/api/v2"]) {
    app.register(
      async (api) => {
        guardFeatures(api, prefix); // Runs first, so it sees every route registered below.
        if (isV2Api(api)) v2Edge(api); else v1Edge(api);
        api.get("/healthz", async (req) => {
          await db.query("SELECT 1").catch((e) => { req.log.error(e); throw new HttpError(503, "internal"); });
          return { status: "ok", env: cfg.appEnv, version: cfg.version };
        });
        authRoutes(api, db, cfg);
        if (isV2Api(api)) { cryptoRoutes(api, db, cfg); supportRoutes(api, db, cfg); apiKeyRoutes(api, db); joinRoutes(api, db, cfg); calendarFeedRoutes(api, db); }
        systemRoutes(api, db, cfg);
        platformRoutes(api, db, cfg);
        scheduleRoutes(api, db);
        rulesRoutes(api, db);
        planRoutes(api, db, cfg);
        boardRoutes(api, db);
        gymnastRoutes(api, db);
        attendanceRoutes(api, db);
        ndsRoutes(api, db);
        jsRoutes(api, db);
        seasonRoutes(api, db);
        payRoutes(api, db);
        reminderRoutes(api, db);
        feedbackRoutes(api, db, cfg);
        const packet = (p: FastifyInstance) => { elementRoutes(p, db); elementListRoutes(p, db); };
        if (isV2Api(api)) {
          api.register(async (p) => { packet(p); getuGroupRoutes(p, db); }, { prefix: "/packets/getu" });
          contestRoutes(api, db);
        } else packet(api);
      },
      { prefix },
    );
  }
  return app;
}
