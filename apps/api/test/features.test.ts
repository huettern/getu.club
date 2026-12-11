import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkFeatures, FEATURE_OF, FEATURE_OF_V2 } from "../src/features.js";

// every route of the contract (like the route table of hardening.test.ts)
const routesOf = (file: string) => {
  const out: string[] = [];
  let path = "";
  for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split("\n")) {
    if (/^components:/.test(line)) break;
    const p = line.match(/^ {2}(\/\S*):$/);
    if (p) path = p[1];
    const m = line.match(/^ {4}(get|post|put|patch|delete):$/);
    if (m && path) out.push(`${m[1].toUpperCase()} ${path}`);
  }
  return out;
};
const contract = routesOf("../../../api/openapi.yaml");

describe("feature classification", () => {
  it("covers every route of the contract and nothing else", () => {
    expect(contract.length).toBeGreaterThan(100);
    expect(contract.filter((k) => !(k in FEATURE_OF))).toEqual([]);
    expect(Object.keys(FEATURE_OF).filter((k) => !contract.includes(k))).toEqual([]);
  });

  it("classifies exactly the routes of the v2 contract", () => {
    const v2 = routesOf("../../../api/v2/openapi.yaml");
    expect(v2.filter((k) => !(k in FEATURE_OF_V2))).toEqual([]);
    expect(Object.keys(FEATURE_OF_V2).filter((k) => !v2.includes(k))).toEqual([]);
    expect(FEATURE_OF_V2["GET /packets/getu/elements"]).toBe("elements");
  });

  it("puts the routes the spec names under the right feature, and the structure in core", () => {
    expect(FEATURE_OF["GET /coach-slots"]).toBe("trainingsplan");
    expect(FEATURE_OF["POST /plan/generate"]).toBe("trainingsplan");
    expect(FEATURE_OF["GET /calendar"]).toBe("trainingsplan");
    expect(FEATURE_OF["PUT /attendance/{date}"]).toBe("attendance");
    expect(FEATURE_OF["GET /elements"]).toBe("elements");
    expect(FEATURE_OF["PUT /element-abbreviations"]).toBe("elements");
    expect(FEATURE_OF["GET /element-lists/{id}"]).toBe("lists");
    for (const k of ["GET /people", "GET /groups", "POST /trainings", "GET /halls", "GET /gymnasts", "POST /feedback", "GET /platform/clubs", "GET /backups"]) expect(FEATURE_OF[k], k).toBe("core");
  });

  it("a feature needs its prerequisite", () => {
    expect(() => checkFeatures(["trainingsplan", "attendance", "elements", "lists"])).not.toThrow();
    expect(() => checkFeatures([])).not.toThrow();
    expect(() => checkFeatures(["attendance"])).toThrow();
    expect(() => checkFeatures(["lists", "trainingsplan"])).toThrow();
  });
});
