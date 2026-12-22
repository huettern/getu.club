import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { toV2 } from "../src/edge.js";
import { parseBundle } from "./miniYaml.js";

// No database: the app is built on a stub pool, and what each v2 route validates is compared with the bundle.
const stub: any = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };

describe("v2 contract and served schemas", () => {
  it("agree on request body properties, required properties and query names", async () => {
    const app = buildApp(stub, { appEnv: "test", version: "x", mailEnabled: false } as any);
    const served = new Map<string, any>();
    app.addHook("onRoute", (r) => { for (const m of [r.method].flat()) if (m !== "HEAD" && r.url.startsWith("/api/v2/")) served.set(`${m} ${r.url.slice(7).replace(/:(\w+)/g, "{$1}")}`, r); });
    await app.ready();
    const doc = parseBundle(readFileSync(new URL("../../../api/v2/openapi.yaml", import.meta.url), "utf8"));
    const res = (s: any): any => (s?.$ref ? res(doc.components[s.$ref.split("/")[2]][s.$ref.split("/").pop()]) : s);
    const props = (s: any): string[] => { const x = res(s); return x ? [...Object.keys(x.properties ?? {}), ...(x.allOf ?? []).flatMap(props)] : []; };
    const required = (s: any): string[] => { const x = res(s); return x ? [...(x.required ?? []), ...(x.allOf ?? []).flatMap(required)] : []; };
    const diffs: string[] = [];
    let compared = 0;
    for (const [path, item] of Object.entries<any>(doc.paths)) for (const [m, op] of Object.entries<any>(item)) {
      if (!["get", "post", "put", "patch", "delete"].includes(m)) continue;
      const key = `${m.toUpperCase()} ${path}`;
      const r = served.get(key);
      expect(r, `${key} is not served`).toBeDefined();
      compared++;
      const bundleBody = op.requestBody?.content?.["application/json"]?.schema;
      const body = r.schema?.body;
      if (bundleBody || body) {
        const a = props(bundleBody).sort().join(","), b = Object.keys(body?.properties ?? {}).sort().join(",");
        if (a !== b) diffs.push(`${key} body properties: bundle ${a} | served ${b}`);
        const ra = required(bundleBody).sort().join(","), rb = [...(body?.required ?? [])].sort().join(",");
        if (ra !== rb) diffs.push(`${key} body required: bundle ${ra} | served ${rb}`);
      }
      const q = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(res).filter((p: any) => p.in === "query").map((p: any) => p.name + (p.required === "true" ? "!" : "")).sort().join(",");
      const sq = Object.keys(r.schema?.querystring?.properties ?? {}).map((k) => k + ((r.schema.querystring.required ?? []).includes(k) ? "!" : "")).sort().join(",");
      if (q !== sq) diffs.push(`${key} query: bundle ${q} | served ${sq}`);
    }
    await app.close();
    expect(compared).toBeGreaterThan(100);
    expect(diffs).toEqual([]);
  });
});

describe("toV2", () => {
  it("renames keys at any depth, maps the calendar kind and leaves audit detail and dates alone", () => {
    const at = new Date(0);
    expect(toV2([{ hall: { id: 1 }, disciplines: ["BA"], at, kind: "hall_closed", detail: { hallId: 1 }, gymnastCount: 2, nested: { discipline: "SP" } }])).toEqual([
      { facility: { id: 1 }, resources: ["BA"], at, kind: "facility_closed", detail: { hallId: 1 }, participantCount: 2, nested: { resource: "SP" } },
    ]);
  });
});
