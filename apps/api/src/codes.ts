import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { requestScope } from "./db.js";

// The database stores resource codes in upper case (decision 9 of ADR 0001, an architecture decision record), but v1 clients know only their frozen spelling (decision 4 of ADR 0014).
const V1: Record<string, string> = { BA: "Ba", RE: "Re", BO: "Bo", SSB: "SSB", SR: "SR", SP: "Sp" };
const STORED = Object.fromEntries(Object.entries(V1).map(([s, v]) => [v, s]));

/** True while a request to `/api/v2` runs: every lookup below then passes values through, because v2 speaks the stored spelling. */
export const isV2 = () => !!requestScope.getStore()?.v2;
export const toV1 = (code: string) => (isV2() ? code : V1[code] ?? code);
export const fromV1 = (code: string) => (isV2() ? code : STORED[code] ?? code);
/** Maps the apparatus code of a row with an `apparatus` column to the spelling of the request's API version. */
export const rowToV1 = <T extends { apparatus: string | null }>(r: T): T => ({ ...r, apparatus: r.apparatus && toV1(r.apparatus) });
/** The role `participant` is `gymnast` on the v1 wire (decision 4 of ADR 0014). */
export const rolesToV1 = (r: string[]) => (isV2() ? r : r.map((x) => (x === "participant" ? "gymnast" : x)));
export const rolesFromV1 = (r: string[]) => (isV2() ? r : r.map((x) => (x === "gymnast" ? "participant" : x)));
/** A resource count map (`{ BA: 1 }`) with its keys in the other spelling, in PostgreSQL's jsonb key order (shorter first, then bytewise), which v1 answers had. */
export const mapKeys = (o: Record<string, number>, f: (c: string) => string) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v] as const).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)));

const manifest = JSON.parse(readFileSync(createRequire(import.meta.url).resolve("@getu/packet-getu/manifest.json"), "utf8"));
/** The packet's resource types in manifest order, each with the count a new facility starts with. */
export const RESOURCES: { code: string; default: number }[] = manifest.resourceTypes;
const DISCIPLINES = manifest.resourceTypes.map((r: { code: string }) => ({ code: toV1(r.code), name: manifest.terms.de[`resource.${r.code}`] }));

/** Lists the codes and German names of the packet manifest in its order, in v1 spelling, for GET /disciplines. */
export const v1Disciplines = (): { code: string; name: string }[] => DISCIPLINES;

/** A group row with its plan settings in v1 spelling and no `color` (ADR 0017, colour per group); v2 keeps `rotation` and `perSession` out of the group, they live under `/packets/getu/groups`. */
export const groupToWire = <T extends { rotation: string[]; perSession: number; color?: unknown }>(g: T): T => {
  if (!isV2()) { const { color, ...rest } = g; return { ...rest, rotation: g.rotation.map(toV1) } as unknown as T; }
  const { rotation, perSession, ...rest } = g;
  return rest as unknown as T; // The cast keeps the removed fields in the type, for callers that still read them.
};
