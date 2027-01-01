import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError } from "./errors.js";

/** Switchable per club (`club.features`). `REQUIRES` is the one place the dependencies live; the migration's CHECK constraint repeats it. */
export const FEATURES = ["trainingsplan", "attendance", "elements", "lists", "contests"] as const;
export type Feature = (typeof FEATURES)[number];
export const REQUIRES: Partial<Record<Feature, Feature>> = { attendance: "trainingsplan", lists: "elements" };

/** The packet whose tables a feature reads; the CHECK `club_packets_features` of migration 032 repeats it for `elements`; `lists` reads the same tables. A feature missing here reads no packet table. */
export const PACKET_OF: Partial<Record<Feature, string>> = { elements: "getu", lists: "getu" };

/** 400 `feature_dependency` for a set that has a feature without its prerequisite. */
export const checkFeatures = (f: readonly string[]) => {
  for (const x of f) if (REQUIRES[x as Feature] && !f.includes(REQUIRES[x as Feature]!)) throw new HttpError(400, "feature_dependency");
};

const on = (f: Feature, ...keys: string[]) => keys.map((k) => [k, f] as const);

/**
 * Every route of the contract, as "METHOD /path" in OpenAPI form, with the feature that must be on for the club, or "core" (always on).
 * A route missing here stops the app at startup (`guardFeatures`), and features.test.ts compares the keys with api/openapi.yaml.
 * The structure stays usable with every feature off: trainings, training times, halls, groups, Turner:innen, people and the club's system are core.
 */
export const FEATURE_OF: Record<string, Feature | "core"> = Object.fromEntries([
  ...on("trainingsplan",
    "GET /plan", "POST /plan/preview", "POST /plan/generate",
    "POST /sessions", "PATCH /sessions/{id}", "PATCH /group-sessions/{id}", "POST /group-sessions/{id}/slots",
    "GET /coach-slots", "DELETE /coach-slots/{id}", "POST /coach-slots/{id}/claim", "POST /coach-slots/{id}/release", "PUT /coach-slots/{id}/assignee", "PUT /coach-slots/{id}/until", "PUT /me/absences",
    "GET /calendar", "POST /calendar", "GET /calendar/affected", "PATCH /calendar/{id}", "DELETE /calendar/{id}",
    "GET /me/absences", "PUT /me/absences/{date}", "DELETE /me/absences/{date}",
    "GET /me/preferences", "PUT /me/preferences", "POST /me/devices"),
  ...on("attendance", "GET /attendance", "GET /attendance/calendar", "PUT /attendance/{date}", "GET /attendance/export", "GET /attendance/export/check", "POST /people/js-numbers/import",
    "GET /js/courses", "POST /js/courses", "PATCH /js/courses/{id}", "GET /js/courses/{id}/people", "GET /js/courses/{id}/export", "GET /js/courses/{id}/export.csv", "GET /js/missing-numbers", "PUT /js/people/{id}/number",
    "GET /me/tasks", "GET /pay/rates", "PUT /pay/rates", "GET /pay", "GET /pay.csv", "GET /pay/{personId}", "GET /me/einsaetze"),
  ...on("elements",
    "GET /elements", "GET /elements/pictograms/{sha256}", "POST /elements/import/preview", "POST /elements/import", "GET /element-imports", "GET /elements/{id}",
    "POST /elements/{id}/hints", "PATCH /element-hints/{id}", "DELETE /element-hints/{id}", "GET /element-abbreviations", "PUT /element-abbreviations"),
  ...on("lists", "GET /element-lists", "POST /element-lists", "GET /element-lists/{id}", "PUT /element-lists/{id}", "DELETE /element-lists/{id}", "POST /element-lists/{id}/items"),
  ...[
    "GET /healthz", "POST /auth/session", "DELETE /auth/session", "DELETE /me/devices/{token}", "GET /me", "GET /auth/invites/{token}", "POST /auth/invites/{token}", "POST /auth/password-reset", "POST /me/email",
    "DELETE /auth/sessions", "GET /public/login-page", "GET /me/clubs", "PUT /me/club", "GET /club/logo", "PUT /club/logo", "DELETE /club/logo",
    "GET /settings", "PATCH /settings", "GET /settings/season", "PUT /settings/season", "GET /system/mail", "POST /system/mail/test", "POST /feedback", "GET /feedback", "PATCH /feedback/{id}", "GET /feedback/{id}/screenshot",
    "GET /audit", "GET /audit.csv", "GET /admin/status", "GET /backups", "POST /backups", "GET /backups/{name}",
    "GET /people", "GET /head-coaches", "POST /people", "PATCH /people/{id}", "DELETE /people/{id}", "DELETE /people/{id}/invite", "POST /people/{id}/invite",
    "GET /gymnasts", "POST /gymnasts", "PATCH /gymnasts/{id}", "GET /groups", "GET /disciplines",
    "GET /halls", "POST /halls", "PATCH /halls/{id}", "GET /trainings", "POST /trainings", "PATCH /trainings/{id}", "POST /trainings/{id}/times", "POST /trainings/{id}/groups",
    "PATCH /training-times/{id}", "DELETE /training-times/{id}", "PATCH /groups/{id}", "PUT /groups/{id}/regular-coaches",
    "GET /platform/clubs", "POST /platform/clubs", "GET /platform/clubs/{id}", "PATCH /platform/clubs/{id}", "PUT /platform/clubs/{id}/logo", "DELETE /platform/clubs/{id}/logo",
    "GET /platform/accounts", "GET /platform/clubs/{id}/members", "POST /platform/clubs/{id}/members", "PATCH /platform/clubs/{id}/members/{personId}",
    "DELETE /platform/clubs/{id}/members/{personId}", "POST /platform/clubs/{id}/members/{personId}/invite",
    "GET /platform/admins", "POST /platform/admins", "DELETE /platform/admins/{accountId}", "GET /platform/settings", "PATCH /platform/settings",
    "POST /platform/sessions/revoke", "GET /platform/audit", "GET /platform/audit.csv", "GET /platform/feedback", "GET /feedback-export", "GET /feedback-export/{id}/screenshot",
  ].map((k) => [k, "core"] as const),
]);

/** The routes of api/v2/openapi.yaml: the v1 table with the v2 renames (decision 12 of ADR 0014, an architecture decision record) and the two plan-settings routes of the GeTu packet, which belong to the club's structure. */
export const FEATURE_OF_V2: Record<string, Feature | "core"> = {
  ...Object.fromEntries(
    Object.entries(FEATURE_OF).filter(([k]) => k !== "GET /disciplines" && k !== "GET /js/missing-numbers")
      .map(([k, f]) => [k.replace(" /gymnasts", " /participants").replace(" /halls", " /facilities").replace(" /element", " /packets/getu/element"), f]),
  ),
  "PUT /participants/{id}/absences": "trainingsplan", "DELETE /participants/{id}/absences": "trainingsplan",
  "PUT /js/courses/{id}/functions/{personId}": "attendance", "DELETE /js/courses/{id}/functions/{personId}": "attendance",
  "GET /js/course-people": "attendance", "GET /attendance/period": "attendance", "GET /pay/leaders": "attendance", "POST /js/people/numbers": "attendance",
  "GET /app-links": "core",
  ...Object.fromEntries(["GET /calendar/feeds", "POST /calendar/feeds", "PATCH /calendar/feeds/{id}", "DELETE /calendar/feeds/{id}", "POST /calendar/feeds/{id}/sync"].map((k) => [k, "trainingsplan" as const])),
  ...Object.fromEntries(["GET /me/api-keys", "POST /me/api-keys", "DELETE /me/api-keys/{id}", "GET /auth/join-links/{token}", "POST /auth/join-links/{token}", "POST /auth/join-links/{token}/confirm", "GET /join-links", "POST /join-links", "DELETE /join-links/{id}", "GET /join-requests", "POST /join-requests/{id}/approve", "DELETE /join-requests/{id}"].map((k) => [k, "core" as const])), "PUT /me/acting-role": "core", "DELETE /me/acting-role": "core", "GET /me/acting-options": "core", "PUT /me/acting-person": "core", "DELETE /me/acting-person": "core",
  ...Object.fromEntries(["POST /auth/registrations", "GET /auth/registrations/{token}", "POST /auth/registrations/{token}", "POST /auth/prelogin", "GET /account/key", "POST /account/deletion", "PUT /account/key", "PUT /account/password", "PUT /account/unlocks", "DELETE /account/unlocks/{id}", "GET /club/keys", "PUT /club/keys", "GET /club/reseal", "PUT /club/reseal", "GET /club/roster", "POST /club/roster", "PUT /club/escrow", "DELETE /club/escrow", "GET /me/privacy", "PUT /me/privacy", "GET /club/grants", "POST /club/grants", "DELETE /club/grants/{id}", "GET /club/support-log", "GET /support/grants", "GET /support/session", "POST /support/session", "DELETE /support/session"].map((k) => [k, "core" as const])),
  ...Object.fromEntries(["GET /contests", "POST /contests", "GET /contests/{id}", "PATCH /contests/{id}", "DELETE /contests/{id}", "PUT /contests/{id}/entries", "PATCH /contests/{id}/entries", "PUT /contests/{id}/entries/{personId}/scores/{discipline}", "DELETE /contests/{id}/entries/{personId}/scores/{discipline}"].map((k) => [k, "contests" as const])),
  "GET /platform/users": "core", "GET /platform/feedback/{id}/screenshot": "core", "GET /packets/getu/groups": "core", "PUT /packets/getu/groups/{id}": "core",
};

/** The areas an API key can be given, each as `:read` or `:write` (ADR 0031). */
export const KEY_AREAS = ["people", "structure", "trainingsplan", "attendance", "pay", "js", "elements", "lists"] as const;
/** The core routes a key can reach for `people`; every other core route outside `structure` is closed. */
const KEY_PEOPLE = new Set(["GET /people", "POST /people", "PATCH /people/{id}", "GET /head-coaches", "GET /participants", "POST /participants", "PATCH /participants/{id}"]);

/** The area a key needs for a route of api/v2 ("METHOD /path" as in `FEATURE_OF_V2`), or null when keys cannot reach it: closed unless listed here. */
export const keyArea = (route: string): (typeof KEY_AREAS)[number] | null => {
  const f = FEATURE_OF_V2[route];
  const path = route.slice(route.indexOf(" ") + 1);
  if (!f || /^\/me(\/|$)/.test(path)) return null;
  if (/^\/pay\b/.test(path)) return "pay";
  if (/^\/(js|people\/js-numbers|attendance\/(period|export))\b/.test(path)) return "js";
  if (f !== "core") return f === "contests" ? null : f;
  if (KEY_PEOPLE.has(route)) return "people";
  return /^\/(trainings|training-times|groups|facilities|packets\/getu\/groups)\b/.test(path) ? "structure" : null;
};

/** preValidation after `auth`: 403 `feature_off` when the club of the request lacks the packet. */
export const needsPacket = (id: string) => async (req: FastifyRequest) => {
  if (!req.packets?.includes(id)) throw new HttpError(403, "feature_off");
};

/** preValidation after `auth`: 403 `feature_off` when the club of the request has the feature switched off or lacks its packet. */
export const needsFeature = (f: Feature) => async (req: FastifyRequest) => {
  if (!req.features?.includes(f)) throw new HttpError(403, "feature_off");
  if (PACKET_OF[f]) await needsPacket(PACKET_OF[f]!)(req);
};

/** Appends `needsFeature` to every route that belongs to a feature and refuses to start with a route that is not classified. Call before the routes are registered. */
export function guardFeatures(api: FastifyInstance, prefix = "/api/v1") {
  const table = prefix === "/api/v2" ? FEATURE_OF_V2 : FEATURE_OF;
  api.addHook("onRoute", (r) => {
    const url = r.url.slice(prefix.length).replace(/:(\w+)/g, "{$1}");
    for (const m of [r.method].flat().filter((m) => m !== "HEAD")) {
      const f = table[`${m} ${url}`];
      if (!f) throw new Error(`Route ${m} ${url} is not classified in features.ts`);
      if (f !== "core") r.preValidation = [...(r.preValidation ? [r.preValidation].flat() : []), needsFeature(f)] as typeof r.preValidation;
    }
  });
}
