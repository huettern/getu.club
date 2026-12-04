import { describe, expect, it } from "vitest";
import { computeDiff, findClashes, nextDisciplines, type ClashInput, type Existing, type ExistingSession, type Rules } from "../src/plan.js";

// 2030-01-07 is a Monday. All rules below are made up for the tests.
const TODAY = "2030-01-07";
const ROT = ["Ba", "Re", "Bo", "SR", "Sp"];
const H = { id: "H1", name: "Halle" };
const H2 = { id: "H2", name: "Andere" };
const ONE = { Ba: 1, Re: 1, Bo: 1, SR: 1, Sp: 1 };
const RES = { H1: ONE, H2: ONE };

const rules = (over: Partial<Rules> = {}): Rules => ({
  trainings: [{ id: "T1", name: "Tu", color: "petrol", pos: 0, archived: false }],
  times: [{ id: "M1", trainingId: "T1", weekday: 1, start: "18:00", end: "20:00", hall: H }],
  groups: [{ id: "G1", trainingId: "T1", name: "Tu 1", coachesNeeded: 1, rotation: ROT, perSession: 3, pos: 0, archived: false }],
  regular: [],
  calendar: [],
  absencesA: [],
  resources: RES,
  people: { P1: "Anna", P2: "Berta" },
  ...over,
});
const none: Existing = { sessions: [], lastDisciplines: {} };
const run = (r: Rules, e: Existing, from: string, to: string, mode: "fill" | "rebuild" = "fill") => computeDiff(r, e, { from, to, mode }, TODAY);
const mondays = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse("2030-01-07T00:00:00Z") + i * 7 * 86400_000).toISOString().slice(0, 10));

const existing = (date: string, over: Partial<ExistingSession> = {}, gs: Partial<ExistingSession["groups"][number]> = {}): ExistingSession => ({
  id: "X" + date, trainingId: "T1", timeId: "M1", date, start: "18:00", end: "20:00", hall: H, status: "planned", edited: false,
  groups: [{ id: "S" + date, groupId: "G1", disciplines: ["Ba", "Re", "Bo"], status: "planned", edited: false, slots: [{ id: "L" + date, personId: null, origin: null }], ...gs }],
  ...over,
});

describe("rotation", () => {
  it("continues the ring like the club's sheet", () => {
    expect(nextDisciplines(ROT, 3, ["Bo", "SR", "Sp"])).toEqual(["Ba", "Re", "Bo"]);
    expect(nextDisciplines(ROT, 3, undefined)).toEqual(["Ba", "Re", "Bo"]);
    expect(nextDisciplines(ROT, 3, ["Ba", "Re", "Bo"])).toEqual(["SR", "Sp", "Ba"]);
    expect(nextDisciplines([], 0, ["Ba"])).toEqual([]);
  });
});

describe("computeDiff: fill", () => {
  it("creates the missing sessions, continuing the rotation across the range and from before it", () => {
    const d = run(rules(), { sessions: [], lastDisciplines: { G1: ["Bo", "SR", "Sp"] } }, "2030-01-07", "2030-01-21");
    expect(d.items.map((i) => [i.action, i.date, i.groups[0].disciplines])).toEqual([
      ["create", "2030-01-07", ["Ba", "Re", "Bo"]],
      ["create", "2030-01-14", ["SR", "Sp", "Ba"]],
      ["create", "2030-01-21", ["Re", "Bo", "SR"]],
    ]);
    expect(d.summary).toEqual({ create: 3, update: 0, unchanged: 0, remove: 0, kept: 0, conflicts: 0, clashes: 0 });
  });

  it("only creates what is missing: existing rows are never changed, they feed the rotation", () => {
    const e: Existing = { sessions: [existing("2030-01-14", { hall: H2, start: "17:00" })], lastDisciplines: {} };
    const d = run(rules(), e, "2030-01-07", "2030-01-21");
    expect(d.items.map((i) => [i.action, i.date])).toEqual([["create", "2030-01-07"], ["unchanged", "2030-01-14"], ["create", "2030-01-21"]]);
    expect(d.items[2].groups[0].disciplines).toEqual(["SR", "Sp", "Ba"]); // after the existing Ba, Re, Bo
    expect(d.ops.some((o) => o.op === "updateSession")).toBe(false);
  });

  it("adds a group session that is missing inside an existing session", () => {
    const r = rules({ groups: [...rules().groups, { id: "G2", trainingId: "T1", name: "Tu 2", coachesNeeded: 1, rotation: [], perSession: 0, pos: 1, archived: false }] });
    const d = run(r, { sessions: [existing("2030-01-07")], lastDisciplines: {} }, "2030-01-07", "2030-01-07");
    expect(d.ops).toMatchObject([{ op: "createGroupSession", sessionId: "X2030-01-07", groupId: "G2", slots: [null] }]);
    expect(d.items).toMatchObject([{ action: "update", groups: [{ group: "Tu 1", action: "unchanged" }, { group: "Tu 2", action: "create", before: null, disciplines: [] }] }]);
  });

  it("is a no-op when everything exists", () => {
    const d = run(rules(), { sessions: mondays(3).map((m) => existing(m)), lastDisciplines: {} }, "2030-01-07", "2030-01-21");
    expect(d.items.map((i) => i.action)).toEqual(["unchanged", "unchanged", "unchanged"]);
    expect(d.summary).toMatchObject({ create: 0, update: 0, unchanged: 3 });
    expect(d.ops).toEqual([]);
  });

  it("a no_training calendar entry suppresses a date, for one training and for all", () => {
    const r = rules({
      trainings: [...rules().trainings, { id: "T2", name: "Ti", color: "plum", pos: 1, archived: false }],
      times: [...rules().times, { id: "M2", trainingId: "T2", weekday: 1, start: "18:00", end: "20:00", hall: H }],
      groups: [...rules().groups, { id: "G2", trainingId: "T2", name: "Ti 1", coachesNeeded: 1, rotation: [], perSession: 0, pos: 0, archived: false }],
      calendar: [
        { from: "2030-01-14", to: "2030-01-14", label: "A", noTraining: true, trainingId: "T1", hallId: null },
        { from: "2030-01-21", to: "2030-01-22", label: "B", noTraining: true, trainingId: null, hallId: null },
        { from: "2030-01-28", to: "2030-01-28", label: "C", noTraining: false, trainingId: null, hallId: null }, // a label only
      ],
    });
    const d = run(r, none, "2030-01-07", "2030-01-28");
    expect(d.items.map((i) => `${i.date} ${i.training}`)).toEqual(["2030-01-07 Tu", "2030-01-07 Ti", "2030-01-14 Ti", "2030-01-28 Tu", "2030-01-28 Ti"]);
    expect(d.skipped).toEqual([{ date: "2030-01-14", training: "Tu", label: "A" }, { date: "2030-01-21", training: null, label: "B" }]); // Tuesday 22nd has no time
  });

  it("a no_training entry with a hall suppresses only the sessions in that hall", () => {
    const r = rules({
      trainings: [...rules().trainings, { id: "T2", name: "Ti", color: "plum", pos: 1, archived: false }],
      times: [...rules().times, { id: "M2", trainingId: "T2", weekday: 1, start: "18:00", end: "20:00", hall: H2 }],
      groups: [...rules().groups, { id: "G2", trainingId: "T2", name: "Ti 1", coachesNeeded: 1, rotation: [], perSession: 0, pos: 0, archived: false }],
      calendar: [{ from: "2030-01-14", to: "2030-01-14", label: "Halle zu", noTraining: true, trainingId: null, hallId: "H1" }],
    });
    const d = run(r, none, "2030-01-14", "2030-01-14");
    expect(d.items.map((i) => i.training)).toEqual(["Ti"]);
    expect(d.skipped).toEqual([{ date: "2030-01-14", training: "Tu", label: "Halle zu" }]);
    // an existing generated session in that hall is no longer produced, so rebuild removes it
    const e = { sessions: [existing("2030-01-14")], lastDisciplines: {} };
    expect(run(r, e, "2030-01-14", "2030-01-14", "rebuild").items.find((i) => i.training === "Tu")?.action).toBe("remove");
  });

  it("a time applies to every date of the range, but archived trainings produce nothing", () => {
    expect(run(rules(), none, "2030-01-07", "2030-01-28").items.map((i) => i.date)).toEqual(mondays(4));
    const archived = rules({ trainings: [{ id: "T1", name: "Tu", color: "petrol", pos: 0, archived: true }] });
    expect(run(archived, none, "2030-01-07", "2030-01-28").items).toEqual([]);
  });

  it("makes regular slots, turns an absent (A) person's slot into an open one, and pads to coaches_needed", () => {
    const r = rules({
      groups: [{ ...rules().groups[0], coachesNeeded: 3 }],
      regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }, { groupId: "G1", timeId: "M2", personId: "P2" }], // M2 is another time: ignored
      absencesA: [{ personId: "P1", date: "2030-01-14" }],
    });
    const d = run(r, none, "2030-01-07", "2030-01-14");
    expect(d.items.map((i) => i.groups[0].coaches)).toEqual([[{ name: "Anna" }, { name: null }, { name: null }], [{ name: null }, { name: null }, { name: null }]]);
    expect(d.ops[0]).toMatchObject({ op: "createSession", groups: [{ slots: ["P1", null, null] }] });
    // more regular coaches than needed: all of them get a slot
    const many = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }, { groupId: "G1", timeId: "M1", personId: "P2" }] });
    expect(run(many, none, "2030-01-07", "2030-01-07").items[0].groups[0].coaches).toEqual([{ name: "Anna" }, { name: "Berta" }]);
  });

  it("rejects a range starting in the past or longer than 366 days", () => {
    expect(() => run(rules(), none, "2030-01-06", "2030-01-20")).toThrow();
    expect(() => run(rules(), none, "2030-01-07", "2031-01-09")).toThrow(); // 367 days
    expect(() => run(rules(), none, "2030-01-10", "2030-01-09")).toThrow();
    expect(() => run(rules(), none, "2030-01-07", "2031-01-08")).not.toThrow(); // 366 days
  });

  it("is deterministic: the token is a hash of the diff", () => {
    const a = run(rules(), none, "2030-01-07", "2030-01-21");
    expect(run(rules(), none, "2030-01-07", "2030-01-21").token).toBe(a.token);
    expect(run(rules(), none, "2030-01-07", "2030-01-14").token).not.toBe(a.token);
  });
});

describe("rotation and cancelled rows", () => {
  it("an existing cancelled group session or session inside the range does not advance the rotation", () => {
    const e: Existing = { sessions: [existing("2030-01-07", {}, { status: "cancelled" }), existing("2030-01-14", { status: "cancelled" })], lastDisciplines: {} };
    const d = run(rules(), e, "2030-01-07", "2030-01-21");
    expect(d.items.filter((i) => i.action === "create").map((i) => [i.date, i.groups[0].disciplines])).toEqual([["2030-01-21", ["Ba", "Re", "Bo"]]]); // not ["SR", "Sp", "Ba"]
    const planned: Existing = { sessions: [existing("2030-01-07", {}, { disciplines: ["Ba", "Re", "Bo"] })], lastDisciplines: {} };
    expect(run(rules(), planned, "2030-01-07", "2030-01-14").items[1].groups[0].disciplines).toEqual(["SR", "Sp", "Ba"]);
  });
});

describe("computeDiff: rebuild", () => {
  it("updates un-edited rows (time, hall, disciplines, slots) and keeps edited ones", () => {
    const r = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }] });
    const e: Existing = {
      sessions: [
        existing("2030-01-07", { hall: H2, start: "17:00" }, { disciplines: ["Sp"] }),
        existing("2030-01-14", { hall: H2, edited: true }, { disciplines: ["Sp"] }),
        existing("2030-01-21", {}, { edited: true, disciplines: ["Sp"] }),
      ],
      lastDisciplines: {},
    };
    const d = run(r, e, "2030-01-07", "2030-01-21", "rebuild");
    expect(d.ops).toContainEqual({ op: "updateSession", id: "X2030-01-07", start: "18:00", end: "20:00", hallId: "H1" });
    expect(d.ops).toContainEqual({ op: "updateGroupSession", id: "S2030-01-07", disciplines: ["Ba", "Re", "Bo"], slots: { deleteIds: ["L2030-01-07"], add: ["P1"] } });
    expect(d.items.map((i) => [i.date, i.action, i.reason])).toEqual([["2030-01-07", "update", undefined], ["2030-01-14", "kept", "edited"], ["2030-01-21", "kept", "edited"]]);
    expect(d.ops).toHaveLength(2); // only the first session changes
    expect(d.summary).toMatchObject({ update: 1, kept: 2 });
  });

  it("keeps claimed and assigned slots, replaces regular and open ones, without doubling a person", () => {
    const r = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }], groups: [{ ...rules().groups[0], coachesNeeded: 2 }] });
    const slots = [
      { id: "a", personId: "P1", origin: "claimed" },
      { id: "b", personId: "P2", origin: "regular" },
      { id: "c", personId: null, origin: null },
    ];
    const d = run(r, { sessions: [existing("2030-01-07", {}, { slots })], lastDisciplines: {} }, "2030-01-07", "2030-01-07", "rebuild");
    // P1 already holds a kept slot: only an open slot is added to reach 2; the old regular P2 and the open slot are replaced
    expect(d.ops).toEqual([{ op: "updateGroupSession", id: "S2030-01-07", disciplines: ["Ba", "Re", "Bo"], slots: { deleteIds: ["b", "c"], add: [null] } }]);
    expect(d.items[0].groups[0].coaches).toEqual([{ name: "Anna" }, { name: null }]);
  });

  it("leaves a matching row alone", () => {
    const r = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }] });
    const e: Existing = { sessions: [existing("2030-01-07", {}, { slots: [{ id: "a", personId: "P1", origin: "regular" }] })], lastDisciplines: {} };
    const d = run(r, e, "2030-01-07", "2030-01-07", "rebuild");
    expect(d.items.map((i) => i.action)).toEqual(["unchanged"]);
    expect(d.ops).toEqual([]);
  });

  it("a rebuild preview marks every group session: kept, update (with before), create, unchanged", () => {
    const r = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }] });
    const reg = [{ id: "a", personId: "P1", origin: "regular" }];
    const e: Existing = {
      sessions: [
        existing("2030-01-07", {}, { slots: reg }),
        existing("2030-01-14", {}, { edited: true, disciplines: ["Sp"], slots: reg }), // by hand; "Sp" also makes the next row Ba Re Bo
        existing("2030-01-21", {}, { slots: [{ id: "b", personId: null, origin: null }] }), // the regular coach is missing
      ],
      lastDisciplines: {},
    };
    const d = run(r, e, "2030-01-07", "2030-01-28", "rebuild");
    expect(d.items.map((i) => [i.date, i.action, i.groups[0].action, i.groups[0].before])).toEqual([
      ["2030-01-07", "unchanged", "unchanged", null],
      ["2030-01-14", "kept", "kept", null],
      ["2030-01-21", "update", "update", { disciplines: ["Ba", "Re", "Bo"], coaches: [{ name: null }] }],
      ["2030-01-28", "create", "create", null],
    ]);
    expect(d.summary).toMatchObject({ create: 1, update: 1, unchanged: 1, kept: 1, remove: 0, conflicts: 0 });
  });

  it("removes orphaned generated sessions, reports conflicts, never touches one-offs", () => {
    const r = rules({ calendar: [{ from: "2030-01-07", to: "2030-01-28", label: "Ferien", noTraining: true, trainingId: null, hallId: null }] });
    const e: Existing = {
      sessions: [
        existing("2030-01-07"),
        existing("2030-01-14", { edited: true }),
        existing("2030-01-21", {}, { slots: [{ id: "z", personId: "P1", origin: "assigned" }] }),
        existing("2030-01-28", { timeId: null }), // one-off
      ],
      lastDisciplines: {},
    };
    const d = run(r, e, "2030-01-07", "2030-01-28", "rebuild");
    expect(d.items.map((i) => [i.date, i.action])).toEqual([["2030-01-07", "remove"], ["2030-01-14", "conflict"], ["2030-01-21", "conflict"]]);
    expect(d.ops).toEqual([{ op: "removeSession", id: "X2030-01-07" }]);
    expect(d.summary).toEqual({ create: 0, update: 0, unchanged: 0, remove: 1, kept: 0, conflicts: 2, clashes: 0 });
    expect(d.items[0].groups[0]).toMatchObject({ action: "remove", before: { disciplines: ["Ba", "Re", "Bo"], coaches: [{ name: null }] } });
    expect(d.items[1].groups[0]).toMatchObject({ action: "kept", before: null });
  });

  it("a one-off session survives a rebuild even where the rules produce nothing", () => {
    const e: Existing = { sessions: [existing("2030-01-09", { timeId: null, edited: true })], lastDisciplines: {} }; // a Wednesday
    expect(run(rules(), e, "2030-01-07", "2030-01-13", "rebuild").ops.some((o) => o.op === "removeSession")).toBe(false);
  });
});

describe("findClashes", () => {
  const gs = (group: string, start: string, end: string, disciplines: string[], over: Partial<ClashInput> = {}): ClashInput =>
    ({ date: "2030-01-07", hall: H, start, end, training: "T", group, disciplines, planned: true, ...over });
  // the sheet's pattern: four groups at 18:00-20:00, starts Bo / Re / Ba / Sp on the ring, 3 per session
  const ring = ["Ba", "Re", "Bo", "SR", "Sp"];
  const pattern = (shift = 0) => ["Bo", "Re", "Ba", "Sp"].map((first, i) => {
    const k = ring.indexOf(first) + (i === 3 ? shift : 0); // the last group moves one step on the ring
    return gs("G" + i, "18:00", "20:00", [0, 1, 2].map((n) => ring[(k + n) % 5]));
  });

  it("the sheet's pattern has no clash, on any of its rotation steps", () => {
    for (let step = 0; step < 5; step++) {
      const day = ["Bo", "Re", "Ba", "Sp"].map((first, i) => gs("G" + i, "18:00", "20:00", [0, 1, 2].map((n) => ring[(ring.indexOf(first) + 3 * step + n) % 5])));
      expect(findClashes(day, RES)).toEqual([]);
    }
  });

  it("shifting one group's start by one produces clashes", () => {
    const c = findClashes(pattern(1), RES);
    expect(c.length).toBeGreaterThan(0);
    expect(c[0]).toMatchObject({ date: "2030-01-07", hall: H, discipline: "Ba", from: "18:00", to: "18:40", capacity: 1 }); // Sp -> Ba meets Ba
  });

  it("blocks that only touch do not clash; real overlap in time does", () => {
    // 17:15-18:45 (30 min blocks) against 18:00-20:00 (40 min blocks)
    const early = gs("E", "17:15", "18:45", ["Ba", "Re", "Bo"]);
    expect(findClashes([early, gs("L", "18:00", "20:00", ["Re", "Ba", "Bo"])], RES)).toEqual([
      { date: "2030-01-07", hall: H, discipline: "Re", from: "18:00", to: "18:15", capacity: 1, groups: [{ training: "T", group: "E" }, { training: "T", group: "L" }] },
    ]);
    expect(findClashes([gs("A", "18:00", "19:00", ["Ba"]), gs("B", "19:00", "20:00", ["Ba"])], RES)).toEqual([]); // 19:00 touches
    expect(findClashes([gs("A", "18:00", "20:00", ["Ba", "Re", "Bo"]), gs("B", "18:00", "18:40", ["Re"])], RES)).toEqual([]); // 18:40 touches
  });

  it("different halls and cancelled sessions never clash", () => {
    const a = gs("A", "18:00", "20:00", ["Ba"]);
    expect(findClashes([a, gs("B", "18:00", "20:00", ["Ba"], { hall: H2 })], RES)).toEqual([]);
    expect(findClashes([a, gs("B", "18:00", "20:00", ["Ba"], { planned: false })], RES)).toEqual([]);
    expect(findClashes([a, gs("B", "18:00", "20:00", [])], RES)).toEqual([]);
  });

  it("capacity: two apparatus take two groups but not three; zero makes any use a clash; one clash per maximal span", () => {
    const two = { H1: { ...ONE, Re: 2 } };
    const re = (g: string, over: Partial<ClashInput> = {}) => gs(g, "18:00", "19:00", ["Re"], over);
    expect(findClashes([re("A"), re("B")], two)).toEqual([]);
    expect(findClashes([re("A"), re("B"), re("C")], two)).toEqual([
      { date: "2030-01-07", hall: H, discipline: "Re", from: "18:00", to: "19:00", capacity: 2, groups: [{ training: "T", group: "A" }, { training: "T", group: "B" }, { training: "T", group: "C" }] },
    ]);
    expect(findClashes([re("A")], { H1: { ...ONE, Re: 0 } })).toMatchObject([{ discipline: "Re", capacity: 0, groups: [{ group: "A" }] }]);
    expect(findClashes([re("A")], { H1: { Ba: 1 } })).toHaveLength(1); // a missing code counts as 0
    // 18:00-19:00 with A, B and 18:30-19:30 with C: demand 2 from 18:30 to 19:00 only
    expect(findClashes([re("A"), gs("C", "18:30", "19:30", ["Re"]), re("B", { hall: H2 })], RES)).toMatchObject([{ from: "18:30", to: "19:00" }]);
  });
});

describe("computeDiff: clashes", () => {
  const two = rules({
    trainings: [...rules().trainings, { id: "T2", name: "Ti", color: "plum", pos: 1, archived: false }],
    times: [...rules().times, { id: "M2", trainingId: "T2", weekday: 1, start: "18:00", end: "20:00", hall: H }],
    groups: [...rules().groups, { id: "G2", trainingId: "T2", name: "Ti 1", coachesNeeded: 1, rotation: ROT, perSession: 3, pos: 0, archived: false }],
  });

  it("reports clashes of the plan as it would be, and counts them", () => {
    const d = run(two, none, "2030-01-07", "2030-01-07");
    expect(d.summary.clashes).toBe(3);
    expect(d.clashes[0]).toMatchObject({ date: "2030-01-07", discipline: "Ba", from: "18:00", to: "18:40", groups: [{ training: "Tu", group: "Tu 1" }, { training: "Ti", group: "Ti 1" }] });
  });

  it("includes existing rows of the range and changes the token", () => {
    const e: Existing = { sessions: [existing("2030-01-07", { trainingId: "T2", timeId: "M2" })], lastDisciplines: {} };
    const d = run(two, e, "2030-01-07", "2030-01-07");
    expect(d.summary.clashes).toBe(3); // existing Ti session with Ba, Re, Bo against the new Tu session
    expect(d.token).not.toBe(run(two, none, "2030-01-07", "2030-01-07").token);
    const cancelled: Existing = { sessions: [existing("2030-01-07", { trainingId: "T2", timeId: "M2", status: "cancelled" })], lastDisciplines: {} };
    expect(run(two, cancelled, "2030-01-07", "2030-01-07").summary.clashes).toBe(0);
  });
});
