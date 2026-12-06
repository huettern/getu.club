import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// The database stores resource codes upper case (ADR 0001 decision 9), but v1 clients know only their frozen spelling (ADR 0014 decision 4).
const V1: Record<string, string> = { BA: "Ba", RE: "Re", BO: "Bo", SSB: "SSB", SR: "SR", SP: "Sp" };
const STORED = Object.fromEntries(Object.entries(V1).map(([s, v]) => [v, s]));

export const toV1 = (code: string) => V1[code] ?? code;
export const fromV1 = (code: string) => STORED[code] ?? code;
/** A row with an `apparatus` column, the code in its v1 spelling. */
export const rowToV1 = <T extends { apparatus: string | null }>(r: T): T => ({ ...r, apparatus: r.apparatus && toV1(r.apparatus) });
/** The role `participant` is `gymnast` on the v1 wire (ADR 0014 decision 4). */
export const rolesToV1 = (r: string[]) => r.map((x) => (x === "participant" ? "gymnast" : x));
export const rolesFromV1 = (r: string[]) => r.map((x) => (x === "gymnast" ? "participant" : x));
/** A resource count map (`{ BA: 1 }`) with its keys in the other spelling, in jsonb's key order (shorter first, then bytewise), which v1 answers had. */
export const mapKeys = (o: Record<string, number>, f: (c: string) => string) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v] as const).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)));

const manifest = JSON.parse(readFileSync(createRequire(import.meta.url).resolve("@getu/packet-getu/manifest.json"), "utf8"));
const DISCIPLINES = manifest.resourceTypes.map((r: { code: string }) => ({ code: toV1(r.code), name: manifest.terms.de[`resource.${r.code}`] }));

/** Lists the codes and German names of the packet manifest in its order, in v1 spelling, for GET /disciplines. */
export const v1Disciplines = (): { code: string; name: string }[] => DISCIPLINES;
