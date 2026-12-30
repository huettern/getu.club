import { describe, expect, it } from "vitest";
import { computeDiff, isDue, type Existing, type ExistingSession, type Rules } from "../src/plan.js";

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

describe("computeDiff: fill", () => {
  it("treats stored times with the same weekday and start as one, with the regular coaches of both", () => {
    const r = rules({
      times: [...rules().times, { id: "M2", trainingId: "T1", weekday: 1, start: "18:00", end: "19:00", hall: H2 }],
      regular: [{ groupId: "G1", timeId: "M1", personId: "P1" }, { groupId: "G1", timeId: "M2", personId: "P1" }, { groupId: "G1", timeId: "M2", personId: "P2" }],
    });
    const d = run(r, none, "2030-01-07", "2030-01-07");
    expect(d.ops).toMatchObject([{ op: "createSession", timeId: "M1", groups: [{ slots: ["P1", "P2"] }] }]);
    expect(run(r, { sessions: [existing("2030-01-07", { timeId: "M2", end: "19:00", hall: H2 })], lastDisciplines: {} }, "2030-01-07", "2030-01-07", "rebuild").ops.every((o) => o.op !== "createSession" && o.op !== "updateSession")).toBe(true);
  });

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

describe("recurring regular coaches (ADR 0029)", () => {
  const due = (dates: string[], rule: Parameters<typeof isDue>[0]) => dates.filter((d) => isDue(rule, d));

  it("counts weeks from the week of startsOn, also over the 53 weeks of 2026", () => {
    const mondaysOf = ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"];
    expect(due(mondaysOf, { everyWeeks: 2, startsOn: "2026-12-21" })).toEqual(["2026-12-21", "2027-01-04"]);
    expect(due(mondaysOf, { everyWeeks: 2, startsOn: "2026-12-28" })).toEqual(["2026-12-28", "2027-01-11"]);
    expect(isDue({ everyWeeks: 2, startsOn: "2026-12-23" }, "2027-01-08")).toBe(true); // a Friday two weeks after that Wednesday's week
  });

  it("keeps a rule between startsOn and endsOn, both included", () => {
    expect(due(mondays(5), { everyWeeks: 1, startsOn: "2030-01-14", endsOn: "2030-01-28" })).toEqual(["2030-01-14", "2030-01-21", "2030-01-28"]);
    expect(due(mondays(3), {})).toEqual(mondays(3));
  });

  it("alternates two pairs beside a weekly coach, unshifted by a closed week, and leaves an open slot when nobody is due", () => {
    const rule = (personId: string, over: object = {}) => ({ groupId: "G1", timeId: "M1", personId, ...over });
    const r = rules({
      groups: [{ ...rules().groups[0], coachesNeeded: 2 }],
      regular: [rule("P1", { everyWeeks: 2, startsOn: "2030-01-07" }), rule("P2", { everyWeeks: 2, startsOn: "2030-01-14" }), rule("P3", { endsOn: "2030-01-21" })],
      calendar: [{ from: "2030-01-14", to: "2030-01-14", label: "Ferien", noTraining: true, trainingId: null, hallId: null }],
    });
    const d = run(r, none, "2030-01-07", "2030-01-28");
    expect(d.items.map((i) => i.groups[0].coaches.map((c) => c.name))).toEqual([["Anna", "P3"], ["Anna", "P3"], ["Berta", null]]);
  });

  it("rebuild follows the rule and keeps claimed and assigned slots", () => {
    const r = rules({ regular: [{ groupId: "G1", timeId: "M1", personId: "P1", everyWeeks: 2, startsOn: "2030-01-14" }] });
    const slot = (personId: string, origin: string) => ({ slots: [{ id: "s" + origin, personId, origin }] });
    const turn = [["Ba", "Re", "Bo"], ["SR", "Sp", "Ba"], ["Re", "Bo", "SR"]]; // as the rotation would have them
    const e: Existing = { sessions: [["2030-01-07", "P1", "regular"], ["2030-01-14", "P2", "claimed"], ["2030-01-21", "P2", "assigned"]].map(([date, p, origin], i) => existing(date, {}, { disciplines: turn[i], ...slot(p, origin) })), lastDisciplines: {} };
    const d = run(r, e, "2030-01-07", "2030-01-21", "rebuild");
    expect(d.ops).toMatchObject([{ op: "updateGroupSession", id: "S2030-01-07", slots: { deleteIds: ["sregular"], add: [null] } }, { op: "updateGroupSession", id: "S2030-01-14", slots: { add: ["P1"] } }]);
    expect(d.items.map((i) => i.action)).toEqual(["update", "update", "kept"]);
    expect(run(r, e, "2030-01-07", "2030-01-21").ops).toEqual([]);
  });
});

describe("calendar entries for single groups (ADR 0029)", () => {
  const G2 = { id: "G2", trainingId: "T1", name: "Tu 2", coachesNeeded: 1, rotation: ROT, perSession: 3, pos: 1, archived: false };
  const two = (groupIds: string[], over: Partial<Rules> = {}) => rules({
    groups: [...rules().groups, G2],
    calendar: [{ from: "2030-01-14", to: "2030-01-14", label: "Kurs", noTraining: true, trainingId: null, hallId: null, groupIds }],
    ...over,
  });
  const withG2 = (date: string, gs: Partial<ExistingSession["groups"][number]> = {}) => {
    const x = existing(date);
    x.groups.push({ ...x.groups[0], id: "S2" + date, groupId: "G2", ...gs });
    return x;
  };

  it("skips only the named group: no row, no slot, no rotation advance, in both modes", () => {
    for (const mode of ["fill", "rebuild"] as const) {
      const d = run(two(["G2"]), none, "2030-01-07", "2030-01-21", mode);
      expect(d.items.map((i) => i.groups.map((g) => g.group))).toEqual([["Tu 1", "Tu 2"], ["Tu 1"], ["Tu 1", "Tu 2"]]);
      expect(d.items[2].groups[1].disciplines).toEqual(["SR", "Sp", "Ba"]); // the second turn of Tu 2, not the third
      expect(d.ops[1]).toMatchObject({ op: "createSession", groups: [{ groupId: "G1" }] });
      expect(d.skipped).toEqual([{ date: "2030-01-14", training: "Tu", label: "Kurs" }]);
    }
  });

  it("closes the training when all its active groups are skipped, as a closure does", () => {
    const d = run(two(["G1", "G2"]), none, "2030-01-14", "2030-01-14");
    expect([d.items, d.ops, d.skipped.length]).toEqual([[], [], 1]);
    const e: Existing = { sessions: [withG2("2030-01-14")], lastDisciplines: {} };
    expect(run(two(["G1", "G2"]), e, "2030-01-14", "2030-01-14", "rebuild").ops).toEqual([{ op: "removeSession", id: "X2030-01-14" }]);
    expect(run(two(["G1", "G2"]), e, "2030-01-14", "2030-01-14").ops).toEqual([]);
  });

  it("rebuild removes an untouched group session and keeps a touched one; fill changes nothing", () => {
    const e: Existing = { sessions: [withG2("2030-01-14")], lastDisciplines: {} };
    const d = run(two(["G2"]), e, "2030-01-14", "2030-01-21", "rebuild");
    expect(d.ops[0]).toEqual({ op: "removeGroupSession", id: "S22030-01-14" });
    expect(d.items[0]).toMatchObject({ action: "update", groups: [{ group: "Tu 1" }, { group: "Tu 2", action: "remove", before: { disciplines: ["Ba", "Re", "Bo"] } }] });
    expect(d.summary).toMatchObject({ remove: 1 });
    expect(d.items[1].groups[1].disciplines).toEqual(["Ba", "Re", "Bo"]); // the skipped row did not advance the rotation

    const fill = run(two(["G2"]), e, "2030-01-14", "2030-01-21");
    expect(fill.items[0].groups.map((g) => g.action)).toEqual(["unchanged", "unchanged"]);
    expect(fill.items[1].groups[1].disciplines).toEqual(["Ba", "Re", "Bo"]);

    for (const gs of [{ edited: true }, { slots: [{ id: "c", personId: "P1", origin: "claimed" }] }, { slots: [{ id: "a", personId: "P1", origin: "assigned" }] }]) {
      const held = run(two(["G2"]), { sessions: [withG2("2030-01-14", gs)], lastDisciplines: {} }, "2030-01-14", "2030-01-14", "rebuild");
      expect(held.ops.some((o) => o.op === "removeGroupSession")).toBe(false);
      expect(held.items[0].groups[1].action).toBe("kept");
    }
  });

  it("has no clash for a skipped or removed group", () => {
    const d = run(two(["G2"]), none, "2030-01-14", "2030-01-14");
    expect(d.clashes).toEqual([]);
    expect(run(two(["G2"]), { sessions: [withG2("2030-01-14")], lastDisciplines: {} }, "2030-01-14", "2030-01-14", "rebuild").clashes).toEqual([]);
    expect(run(two([]), none, "2030-01-14", "2030-01-14").items).toEqual([]); // without groups the entry is unscoped
  });
});
