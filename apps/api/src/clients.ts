import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "./db.js";
import { HttpError } from "./errors.js";

// `X-Client: <web|android|ios>/<dotted version>` (decision 3 of ADR 0014, an architecture decision record).
const CLIENT = /^(web|android|ios)\/(\d{1,5}(?:\.\d{1,5}){0,3})/; // A build suffix after the numbers is dropped, so the table stays small.
const MIN_KEY = { android: "minAndroidVersion", ios: "minIosVersion" } as const;

/** The leading platform and numeric version of the header, or null when there is none; the request is served either way. */
const clientOf = (req: FastifyRequest) => {
  const m = CLIENT.exec(String(req.headers["x-client"] ?? ""));
  return m ? { client: `${m[1]}/${m[2]}`, platform: m[1] as "web" | "android" | "ios", version: m[2] } : null;
};

/** True when dotted version `a` is lower than `b`; a missing part counts as 0. */
export const below = (a: string, b: string) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

/** One hook for the header: answers 426 on /api/v2 for an Android or iOS build below its minimum, and counts requests per day, prefix, route and client after the answer has left. */
export function clientHook(app: FastifyInstance, pool: Db) { // Uses the plain pool: the count table has no club.
  const prefixOf = (url: string) => (url.startsWith("/api/v2/") ? "/api/v2" : url.startsWith("/api/v1/") ? "/api/v1" : null);
  const health = (url: string) => url.split("?")[0].endsWith("/healthz");

  app.addHook("onRequest", async (req) => {
    const c = clientOf(req);
    if (prefixOf(req.url) !== "/api/v2" || health(req.url) || !c || c.platform === "web") return;
    const min = (await pool.query("SELECT value #>> '{}' AS v FROM platform_setting WHERE key = $1", [MIN_KEY[c.platform as "android" | "ios"]])).rows[0]?.v;
    if (min && below(c.version, min)) throw new HttpError(426, "client_outdated");
  });

  app.addHook("onResponse", async (req) => {
    const prefix = prefixOf(req.url);
    const pattern = req.routeOptions.url; // Undefined for a path that no route matched.
    if (!prefix || !pattern || health(req.url)) return;
    const route = `${req.method} ${pattern.slice(prefix.length).replace(/:(\w+)/g, "{$1}")}`;
    // Fire and forget: a failed count is logged and never fails or delays the request.
    pool.query(
      `INSERT INTO request_count_day (day, prefix, route, client, count) VALUES ((now() AT TIME ZONE 'Europe/Zurich')::date, $1, $2, $3, 1)
       ON CONFLICT (day, prefix, route, client) DO UPDATE SET count = request_count_day.count + 1`,
      [prefix, route, (req.user && clientOf(req)?.client) || "unknown"], // Without a session the header is not trusted.
    ).catch((e) => req.log.error(e));
  });
}
