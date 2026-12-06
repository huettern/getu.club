import { describe, expect, it } from "vitest";
import { fromV1, mapKeys, toV1, v1Disciplines } from "../src/v1codes.js";

describe("v1 code lookup", () => {
  it("goes both ways between the stored codes and v1's frozen spelling", () => {
    const v1 = ["Ba", "Re", "Bo", "SSB", "SR", "Sp"];
    expect(v1.map(fromV1)).toEqual(["BA", "RE", "BO", "SSB", "SR", "SP"]);
    expect(v1.map(fromV1).map(toV1)).toEqual(v1);
    expect(mapKeys({ BA: 1, SP: 2 }, toV1)).toEqual({ Ba: 1, Sp: 2 });
  });

  it("lists the manifest's disciplines in v1 spelling", () => {
    expect(v1Disciplines()).toEqual([
      { code: "Ba", name: "Barren" }, { code: "Re", name: "Reck" }, { code: "Bo", name: "Boden" },
      { code: "SSB", name: "Schulstufenbarren" }, { code: "SR", name: "Schaukelringe" }, { code: "Sp", name: "Sprung" },
    ]);
  });
});
