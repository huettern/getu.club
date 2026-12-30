import type { FastifyInstance } from "fastify";

/** True inside the plugin that serves `/api/v2`; a route file calls it to pick the v2 path or schema. */
export const isV2Api = (api: FastifyInstance) => api.prefix.startsWith("/api/v2");

// The routes shared with v1 keep the internal names v1 gave them (`hall`, `disciplines`, ...). Version 2 renames them at this edge (decision 12 of ADR 0014, an architecture decision record).
const OUT: Record<string, string> = { hall: "facility", hallId: "facilityId", disciplines: "resources", discipline: "resource", gymnastCount: "participantCount", gymnasts: "participants" };
/** Request body keys per route, v2 name to internal name. */
const IN: Record<string, Record<string, string>> = {
  "POST /sessions": { facilityId: "hallId" }, "PATCH /sessions/{id}": { facilityId: "hallId" },
  "POST /trainings/{id}/times": { facilityId: "hallId" }, "PATCH /training-times/{id}": { facilityId: "hallId" },
  "POST /calendar": { facilityId: "hallId" }, "PATCH /calendar/{id}": { facilityId: "hallId" },
  "PATCH /group-sessions/{id}": { resources: "disciplines" },
};
/** Values of v1 value sets that v2 spells differently; the database keeps the v1 calendar kind while v1 is served. */
const VALUE: Record<string, string> = { Ba: "BA", Re: "RE", Bo: "BO", Sp: "SP", gymnast: "participant", hall_closed: "facility_closed" };
/** PATCH routes whose nullable properties are always replaced, so an absent one clears (the v2 contract says so). */
const REPLACES = new Set(["PATCH /calendar/{id}"]);
/** PUT routes where an absent top-level property is not the same as null (kept value, no expected value), so nothing is filled; their handlers read an absent nested one as null, except `PUT /groups/{id}/regular-coaches`, which keeps the stored recurrence when `everyWeeks` is absent. */
const KEEPS = new Set(["PUT /attendance/{date}", "PUT /groups/{id}/regular-coaches", "PUT /contests/{id}/entries/{personId}/scores/{discipline}"]);

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
const nullable = (s: any) => (Array.isArray(s?.type) ? s.type.includes("null") : Array.isArray(s?.enum) && s.enum.includes(null));
const invert = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a]));

/**
 * The answer in v2 spelling: renamed keys, and the calendar kind `facility_closed`. Audit `detail` is stored history and stays as written.
 * shortcut: these keys are renamed at any depth, so a future v2 property with one of these names would be renamed too, map per route when that happens.
 */
export const toV2 = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(toV2);
  if (!plain(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === "detail") out[key] = value;
    else if (key === "kind" && value === "hall_closed") out[key] = "facility_closed";
    else out[OUT[key] ?? key] = toV2(value);
  }
  return out;
};

/** A v1 request schema as v2 accepts it: nullable properties are never required, value sets use the v2 spelling, and top-level properties carry their v2 names. */
const adapt = (s: any, rename: Record<string, string> = {}): any => {
  if (Array.isArray(s)) return s.map((x) => adapt(x));
  if (!plain(s)) return s;
  const o: any = {};
  for (const [key, value] of Object.entries(s)) o[key] = key === "enum" ? (value as unknown[]).map((x) => VALUE[x as string] ?? x) : adapt(value);
  if (!plain(o.properties)) return o;
  if (Array.isArray(o.required)) o.required = o.required.filter((p: string) => !nullable((s as any).properties[p]));
  const name = (p: string) => rename[p] ?? p;
  o.properties = Object.fromEntries(Object.entries(o.properties).map(([p, x]) => [name(p), x]));
  if (o.required) o.required = o.required.map(name);
  return o;
};

/** Sets every absent nullable property to null: in POST and PUT bodies (except `KEEPS`) absent means null, and the shared handlers expect it written. */
const fill = (s: any, v: any): void => {
  if (Array.isArray(v)) return v.forEach((x) => fill(s?.items, x));
  if (!plain(s?.properties) || !v || typeof v !== "object") return;
  for (const [p, ps] of Object.entries<any>(s.properties)) {
    if (v[p] === undefined && nullable(ps)) v[p] = null;
    else fill(ps, v[p]);
  }
};

/** Makes the plugin of `/api/v2` speak v2 on top of the handlers it shares with v1: adapted request schemas, bodies mapped to the internal names, answers renamed. */
export function v2Edge(api: FastifyInstance) {
  api.addHook("onRoute", (r) => {
    if (!r.schema?.body && !r.schema?.querystring) return;
    if (r.schema.querystring) r.schema.querystring = adapt(r.schema.querystring);
    if (!r.schema.body) return;
    for (const m of [r.method].flat().filter((m) => m !== "HEAD")) {
      const key = `${m} ${r.url.slice("/api/v2".length).replace(/:(\w+)/g, "{$1}")}`;
      const rename = IN[key] ?? {};
      const schema = (r.schema.body = adapt(r.schema.body, invert(rename)));
      const inbound = async (req: { body?: any }) => {
        const b = req.body;
        if (!plain(b) && !Array.isArray(b)) return;
        if (!KEEPS.has(key) && (m === "POST" || m === "PUT" || REPLACES.has(key))) fill(schema, b);
        if (!plain(b)) return;
        for (const [from, to] of Object.entries(rename)) if (from in b) { b[to] = b[from]; delete b[from]; }
        if (b.kind === "facility_closed") b.kind = "hall_closed";
      };
      r.preHandler = [...(r.preHandler ? [r.preHandler].flat() : []), inbound] as typeof r.preHandler;
    }
  });
  // The contest schemas have their own `disciplines` and `discipline`; the renames of the other routes must not reach them.
  api.addHook("preSerialization", async (req, _reply, payload) => (req.routeOptions.url?.startsWith("/api/v2/contests") ? payload : toV2(payload)));
}

/** v1's `Feature` is a closed enum and released Android builds crash on an unknown value: while `/api/v1` is served, no answer of it lists `contests` (ADR 0019 §9). */
const dropContests = (v: any): any => {
  if (Array.isArray(v)) return v.map(dropContests);
  if (!plain(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "features" && Array.isArray(x) ? x.filter((f) => f !== "contests") : dropContests(x)]));
};
export function v1Edge(api: FastifyInstance) {
  api.addHook("preSerialization", async (_req, _reply, payload) => dropContests(payload));
}
