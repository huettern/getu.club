// Fails when the v2 contract leaves the subset all three generators handle (ADR 0002 decision 2, ADR 0014 decision 11):
// no enum, oneOf, anyOf, not or nullable, and no required property whose type admits null (allOf followed).
// Usage: node tools/contract-subset.mjs [file] | --self-test
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const BANNED = ["enum", "oneOf", "anyOf", "not", "nullable"];

export function check(spec) {
  const errors = [];
  const resolve = (s) => {
    for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.slice(2).split("/").reduce((o, k) => o?.[k.replace(/~1/g, "/").replace(/~0/g, "~")], spec);
    return s ?? {};
  };
  const props = (s) => {
    s = resolve(s);
    return Object.assign({}, ...(s.allOf ?? []).map(props), s.properties);
  };
  const admitsNull = (s) => {
    s = resolve(s);
    return s.type === "null" || (Array.isArray(s.type) && s.type.includes("null")) || (s.allOf ?? []).some(admitsNull);
  };
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${path}/${i}`));
    if (!node || typeof node !== "object") return;
    for (const k of BANNED) if (k in node) errors.push(`${path}: ${k}`);
    if (Array.isArray(node.required) && (node.properties || node.allOf)) {
      const p = props(node);
      for (const name of node.required) if (p[name] && admitsNull(p[name])) errors.push(`${path}: required ${name} admits null`);
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === "example" || k === "examples") continue;
      // keys of these maps are names, not keywords; their values are schemas
      if (k === "properties" || k === "patternProperties") for (const [n, s] of Object.entries(v ?? {})) walk(s, `${path}/${k}/${n}`);
      else walk(v, `${path}/${k}`);
    }
  };
  walk(spec, "#");
  return errors;
}

if (process.argv[2] === "--self-test") {
  const good = { components: { schemas: { A: { type: "object", required: ["a"], properties: { a: { type: "string", "x-extensible-enum": ["x"] }, not: { type: ["string", "null"] } } }, B: { allOf: [{ $ref: "#/components/schemas/A" }] } } } };
  const bad = { components: { schemas: { N: { type: ["string", "null"] }, A: { type: "object", properties: { a: { $ref: "#/components/schemas/N" }, e: { enum: ["x"] } } }, B: { required: ["a"], allOf: [{ $ref: "#/components/schemas/A" }] }, C: { oneOf: [{ type: "string" }] } } } };
  assert.deepEqual(check(good), []);
  assert.deepEqual(check(bad), ["#/components/schemas/A/properties/e: enum", "#/components/schemas/B: required a admits null", "#/components/schemas/C: oneOf"]);
  console.log("contract-subset: self-test passed");
} else {
  const file = process.argv[2] ?? "api/v2/openapi.yaml";
  const json = execFileSync("npx", ["--yes", "@redocly/cli@1.34.25", "bundle", file, "--ext", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 });
  const errors = check(JSON.parse(json));
  for (const e of errors) console.error(e);
  console.log(errors.length ? `contract-subset: ${errors.length} violations in ${file}` : `contract-subset: ${file} inside the generator subset`);
  process.exit(errors.length ? 1 : 0);
}
