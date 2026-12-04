import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clashes, next } from "./plan.js";

// Inputs and expected outputs are recorded in golden/; a changed output is a reviewed diff.
const golden = (name: string) => JSON.parse(readFileSync(new URL(`./golden/${name}.json`, import.meta.url), "utf8"));

describe("next", () => {
  it.each(golden("next"))("matches the golden case %#", ({ input, output }) => {
    expect(next(input.settings, input.last)).toEqual(output);
  });
});

describe("clashes", () => {
  it.each(golden("clashes"))("matches the golden case $name", ({ input, output }) => {
    expect(clashes(input.items, input.capacity)).toEqual(output);
  });
});

describe("manifest", () => {
  const m = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8"));

  it("names every resource code in every language", () => {
    for (const terms of Object.values<Record<string, string>>(m.terms)) for (const r of m.resourceTypes) expect(terms[`resource.${r.code}`]).toBeTruthy();
  });

  it("has the same term keys in every language", () => {
    const keys = Object.values<object>(m.terms).map((t) => Object.keys(t).sort());
    for (const k of keys) expect(k).toEqual(keys[0]);
  });
});
