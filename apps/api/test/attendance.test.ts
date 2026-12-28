import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { as, joinGroup, makeTraining, setup, ymd, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>, urs: Awaited<ReturnType<typeof as>>;
const gid = async (name: string) => (await s.db.query("SELECT id FROM training_group WHERE name = $1", [name])).rows[0].id as string;
const pid = async (name: string) => (await s.db.query("SELECT id FROM person WHERE name = $1", [name])).rows[0].id as string;
const NONE = "2020-03-03"; // no sessions
const put = (call: typeof marco, date: string, groups: object[], extra: object = {}) => call("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups, ...extra });
const grp = (day: any, name: string) => day.groups.find((g: any) => g.group.name === name);
const present = (day: any, name: string) => grp(day, name).members.filter((m: any) => m.present).map((m: any) => m.name);

beforeAll(async () => {
  s = await setup();
  [marco, lea, urs] = [await as(s.app, "marco"), await as(s.app, "lea"), await as(s.app, "urs")];
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("attendance", () => {
  it("shows all non-archived groups on a day without plan, defaults and no recording", async () => {
    const d = (await marco("GET", `/attendance?date=${NONE}`)).json();
    expect(d).toMatchObject({ date: NONE, kind: "Training", durationMin: null, recorded: false, drivers: [], log: [] });
    expect(d.groups).toHaveLength(8);
    expect(grp(d, "Tu 2")).toMatchObject({ startTime: null, endTime: null, recordedBy: null, recordedAt: null, mine: false });
    expect(grp(d, "Tu 2").members.map((m: any) => m.name)).toEqual(["Andreas", "Beat", "Gabriel", "Marcel", "Nils", "Simon"]);
  });

  it("shows only planned groups on a planned day, with times, mine first, and leaders prefilled from coach slots", async () => {
    const date = ymd(-200);
    const a = await makeTraining(s.db, date, "18:00", ["marco"]);
    const b = await makeTraining(s.db, date, "17:00", [null]);
    const d = (await marco("GET", `/attendance?date=${date}`)).json();
    expect(d.groups).toHaveLength(2);
    expect(d.groups.map((g: any) => g.startTime)).toEqual(["18:00", "17:00"]); // mine before earlier
    expect(d.groups.map((g: any) => g.mine)).toEqual([true, false]);
    expect(d.groups.map((g: any) => g.leaders.map((l: any) => l.name))).toEqual([["Marco"], []]);
    expect(d.groups.map((g: any) => [g.leadersPrefilled, g.openSlots])).toEqual([[true, 0], [false, 1]]);
    expect(d.groups[0].leaders[0].function).toBe("leiter");
    expect((await lea("GET", `/attendance?date=${date}`)).json().groups.map((g: any) => g.startTime)).toEqual(["17:00", "18:00"]);
    expect(a.sessionId && b.sessionId).toBeTruthy();
  });

  it("mine falls back to the caller's own group as gymnast when they hold no slot", async () => {
    const d = (await urs("GET", `/attendance?date=${NONE}`)).json();
    const own = (await s.db.query("SELECT g.name FROM person p JOIN participation x ON x.person_id = p.id JOIN training_group g ON g.id = x.group_id WHERE p.name = 'Urs'")).rows[0].name;
    expect(d.groups.filter((g: any) => g.mine).map((g: any) => g.group.name)).toEqual([own]);
    expect(d.groups[0].group.name).toBe(own);
  });

  it("mine ignores the old group of a person who lost the role", async () => {
    await s.db.query("UPDATE person SET roles = array_remove(roles, 'participant') WHERE name = 'Urs'");
    try {
      expect((await urs("GET", `/attendance?date=${NONE}`)).json().groups.filter((g: any) => g.mine)).toEqual([]);
    } finally {
      await s.db.query("UPDATE person SET roles = array_append(roles, 'participant') WHERE name = 'Urs'");
    }
  });

  it("a plain coach records; log text, recordedBy, kind and leaders", async () => {
    const [tu2, marcel, simon, andreas] = [await gid("Tu 2"), await pid("Marcel"), await pid("Simon"), await pid("Andreas")];
    const r = await put(marco, NONE, [{ groupId: tu2, added: [marcel, simon, andreas], removed: [], leaders: [await pid("Marco")] }], { kind: "Wettkampf" });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d).toMatchObject({ kind: "Wettkampf", durationMin: null, recorded: true });
    expect(grp(d, "Tu 2")).toMatchObject({ leaders: [{ name: "Marco", function: "leiter" }], leadersPrefilled: false, openSlots: 0 });
    expect(present(d, "Tu 2")).toEqual(["Andreas", "Marcel", "Simon"]);
    expect(grp(d, "Tu 2")).toMatchObject({ recordedBy: { name: "Marco" } });
    expect(grp(d, "Tu 2").recordedAt).toBeTruthy();
    expect(d.log).toMatchObject([{ by: { name: "Marco" }, group: { name: "Tu 2" }, text: "Marco · Tu 2: 3 anwesend, Leitung Marco", entryKind: "group", added: [], removed: [], empty: false, leaders: ["Marco"] }]);
    const d2 = (await put(marco, NONE, [{ groupId: tu2, added: [], removed: [andreas], leaders: [await pid("Marco")] }], { kind: "Wettkampf" })).json();
    expect(d2.log[0].text).toBe("Marco · Tu 2: 2 anwesend");
    expect(present(d2, "Tu 2")).toEqual(["Marcel", "Simon"]);
  });

  it("a save without effective change writes nothing", async () => {
    const date = "2020-03-04";
    const [tu2, marcel] = [await gid("Tu 2"), await pid("Marcel")];
    const r = (await put(lea, date, [{ groupId: tu2, added: [], removed: [marcel] }])).json();
    expect(r).toMatchObject({ recorded: false, log: [] });
    expect((await s.db.query("SELECT (SELECT count(*) FROM attendance_day WHERE date = $1) + (SELECT count(*) FROM attendance_log WHERE date = $1) + (SELECT count(*) FROM attendance_group WHERE date = $1) AS n", [date])).rows[0].n).toBe("0");
    await put(lea, date, [{ groupId: tu2, added: [marcel], removed: [] }]);
    const again = (await put(lea, date, [{ groupId: tu2, added: [marcel], removed: [] }])).json();
    expect(again.log).toHaveLength(1);
  });

  it("deltas from two callers merge, also when simultaneous", async () => {
    const date = "2020-03-05";
    const tu3 = await gid("Tu 3");
    const members = (await marco("GET", `/attendance?date=${date}`)).json().groups.find((g: any) => g.group.id === tu3).members.map((m: any) => m.id);
    const [h1, h2] = [members.slice(0, 2), members.slice(2, 4)];
    const rs = await Promise.all([put(marco, date, [{ groupId: tu3, added: h1, removed: [] }]), put(lea, date, [{ groupId: tu3, added: h2, removed: [] }])]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    const d = (await marco("GET", `/attendance?date=${date}`)).json();
    expect(grp(d, "Tu 3").members.filter((m: any) => m.present).map((m: any) => m.id).sort()).toEqual(members.slice(0, 4).sort());
    expect(d.log).toHaveLength(2);
  });

  it("moves a person between groups, logging both sides", async () => {
    const date = "2020-03-06";
    const [tu1, tu2, marcel] = [await gid("Tu 1"), await gid("Tu 2"), await pid("Marcel")];
    await put(marco, date, [{ groupId: tu2, added: [marcel], removed: [] }]);
    const d = (await put(lea, date, [{ groupId: tu1, added: [marcel], removed: [] }])).json();
    expect(present(d, "Tu 2")).toEqual([]); // Marcel is now in Tu 1, shown there (moved)
    expect(grp(d, "Tu 1").members.find((m: any) => m.name === "Marcel")).toMatchObject({ present: true, moved: true });
    expect(d.log.slice(0, 2).map((l: any) => l.text).sort()).toEqual(["Lea · Tu 1: 1 anwesend", "Lea · Tu 2: Erfassung aufgehoben"]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND person_id = $2", [date, marcel])).rows[0].n).toBe(1);
  });

  it("shows archived gymnasts with a row as moved, and no longer lists them otherwise", async () => {
    const date = "2020-03-07";
    const [tu2, beat] = [await gid("Tu 2"), await pid("Beat")];
    await put(marco, date, [{ groupId: tu2, added: [beat], removed: [] }]);
    expect((await lea("PATCH", `/gymnasts/${beat}`, { groupId: tu2, archived: true })).statusCode).toBe(200);
    const d = (await marco("GET", `/attendance?date=${date}`)).json();
    expect(grp(d, "Tu 2").members.find((m: any) => m.name === "Beat")).toMatchObject({ present: true, moved: true });
    expect((await marco("GET", `/attendance?date=${NONE}`)).json().groups.flatMap((g: any) => g.members).some((m: any) => m.name === "Beat")).toBe(false);
    await lea("PATCH", `/gymnasts/${beat}`, { groupId: tu2, archived: false });
  });

  it("rejects future dates, unknown or non-gymnast people, unknown groups, bad leaders; and needs a coach", async () => {
    const [tu2, marcel] = [await gid("Tu 2"), await pid("Marcel")];
    const nil = "00000000-0000-4000-8000-000000000000";
    expect((await put(marco, ymd(1), [{ groupId: tu2, added: [marcel], removed: [] }])).statusCode).toBe(400);
    expect((await put(marco, ymd(0), [])).statusCode).toBe(200);
    for (const groups of [[{ groupId: tu2, added: [nil], removed: [] }], [{ groupId: tu2, added: [await pid("Lea")], removed: [] }], [{ groupId: nil, added: [], removed: [] }], [{ groupId: tu2, added: [], removed: [nil] }]])
      expect((await put(marco, NONE, groups)).statusCode, JSON.stringify(groups)).toBe(400);
    expect((await put(marco, NONE, [{ groupId: tu2, added: [], removed: [], leaders: [marcel] }])).statusCode).toBe(400);
    expect((await s.db.query("SELECT count(*)::int AS n FROM attendance_log WHERE date = $1", [ymd(1)])).rows[0].n).toBe(0);
    const anon = await s.app.inject({ method: "GET", url: `/api/v1/attendance?date=${NONE}` });
    expect(anon.statusCode).toBe(401);
  });
});

describe("Leitung per group, Dauer and Fahrt", () => {
  const day = (call: typeof marco, date: string) => call("GET", `/attendance?date=${date}`).then((r) => r.json());
  const names = (g: any) => g.leaders.map((l: any) => l.name);
  const gname = async (id: string) => (await s.db.query("SELECT name FROM training_group WHERE id = $1", [id])).rows[0].name as string;

  it("prefills each group from its own filled slots, saving replaces that group's list and snapshots the function", async () => {
    const date = ymd(-210);
    const a = await makeTraining(s.db, date, "17:00", ["marco", "ueli"]);
    const b = await makeTraining(s.db, date, "17:00", ["marco"]);
    const [ga, gb] = await Promise.all([a, b].map(async (x) => (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [x.groupSessionId])).rows[0].group_id as string));
    const d0 = await day(lea, date);
    expect(names(d0.groups.find((g: any) => g.group.id === ga))).toEqual(["Marco", "Ueli"]);
    expect(names(d0.groups.find((g: any) => g.group.id === gb))).toEqual(["Marco"]);
    const [marcoId, ueliId, leaId] = [await pid("Marco"), await pid("Ueli"), await pid("Lea")];
    await s.db.query("UPDATE person SET coach_function = 'hilfsleiter' WHERE id = $1", [ueliId]);
    const r = await put(marco, date, [{ groupId: ga, added: [], removed: [], leaders: [marcoId, ueliId] }, { groupId: gb, added: [], removed: [], leaders: [marcoId] }]);
    expect(r.statusCode).toBe(200);
    const d1 = r.json();
    const g1 = d1.groups.find((g: any) => g.group.id === ga);
    expect(g1).toMatchObject({ leadersPrefilled: false, openSlots: 0, leaders: [{ name: "Marco", function: "leiter" }, { name: "Ueli", function: "hilfsleiter" }] });
    expect(g1.recordedAt).toBeNull(); // a leader change alone does not record the group
    expect(d1.log.map((l: any) => l.text).sort()).toEqual([`Marco · ${await gname(ga)}: Leitung Marco, Ueli`, `Marco · ${await gname(gb)}: Leitung Marco`].sort());
    // a later change of the function does not touch the saved row; replacing the list keeps whoever stays and logs the change
    await s.db.query("UPDATE person SET coach_function = 'leiter' WHERE id = $1", [ueliId]);
    const d2 = (await put(marco, date, [{ groupId: ga, added: [], removed: [], leaders: [ueliId, leaId] }, { groupId: gb, added: [], removed: [] }])).json();
    expect(d2.groups.find((g: any) => g.group.id === ga).leaders).toMatchObject([{ name: "Lea", function: "leiter" }, { name: "Ueli", function: "hilfsleiter" }]);
    expect(names(d2.groups.find((g: any) => g.group.id === gb))).toEqual(["Marco"]); // omitted = unchanged
    expect(d2.log[0].text).toMatch(/: Leitung Lea, Ueli$/);
    // the same list again is no change; an emptied list shows the plan again
    expect((await put(marco, date, [{ groupId: ga, added: [], removed: [], leaders: [ueliId, leaId] }])).json().log).toHaveLength(d2.log.length);
    const d3 = (await put(marco, date, [{ groupId: ga, added: [], removed: [], leaders: [] }])).json();
    expect(d3.log[0].text).toMatch(/: Leitung entfernt$/);
    expect(d3.groups.find((g: any) => g.group.id === ga)).toMatchObject({ leadersPrefilled: true });
  });

  it("a leader carries the end of their Leitung from the slot, saved or prefilled", async () => {
    const date = ymd(-220);
    const a = await makeTraining(s.db, date, "17:00", ["marco", "ueli"]);
    const ga = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [a.groupSessionId])).rows[0].group_id as string;
    const [marcoId, ueliId] = [await pid("Marco"), await pid("Ueli")];
    await s.db.query("UPDATE coach_slot SET until_time = '17:30' WHERE group_session_id = $1 AND person_id = $2", [a.groupSessionId, marcoId]);
    const untils = (d: any) => d.groups.find((g: any) => g.group.id === ga).leaders.map((l: any) => [l.name, l.until]);
    expect(untils(await day(marco, date))).toEqual([["Marco", "17:30"], ["Ueli", null]]);
    const saved = (await put(marco, date, [{ groupId: ga, added: [], removed: [], leaders: [marcoId, ueliId] }])).json();
    expect(untils(saved)).toEqual([["Marco", "17:30"], ["Ueli", null]]);
  });

  it("a person may lead two groups; only coaches may lead", async () => {
    const date = ymd(-211);
    const [tu1, tu2, marcoId, marcel] = [await gid("Tu 1"), await gid("Tu 2"), await pid("Marco"), await pid("Marcel")];
    const d = (await put(marco, date, [{ groupId: tu1, added: [], removed: [], leaders: [marcoId] }, { groupId: tu2, added: [], removed: [], leaders: [marcoId] }])).json();
    expect([names(grp(d, "Tu 1")), names(grp(d, "Tu 2"))]).toEqual([["Marco"], ["Marco"]]);
    expect((await put(marco, date, [{ groupId: tu1, added: [], removed: [], leaders: [marcel] }])).statusCode).toBe(400);
  });

  it("Dauer follows the Tätigkeit", async () => {
    const date = ymd(-212);
    const ok = async (kind: string, durationMin: number | null) => (await put(marco, date, [], { kind, durationMin })).statusCode;
    expect([await ok("Training", null), await ok("Training", 90), await ok("Lagertag", null), await ok("Lagertag", 240)]).toEqual([200, 400, 200, 400]);
    expect([await ok("Trainingstag", null), await ok("Trainingstag", 180), await ok("Trainingstag", 240), await ok("Trainingstag", 300)]).toEqual([400, 400, 200, 200]);
    expect([await ok("Wettkampf", null), await ok("Wettkampf", 45), await ok("Wettkampf", 61), await ok("Wettkampf", 180)]).toEqual([200, 400, 400, 200]);
    expect(await day(marco, date)).toMatchObject({ kind: "Wettkampf", durationMin: 180 });
    expect((await put(marco, date, [], { kind: "Lagertag", durationMin: null })).json()).toMatchObject({ kind: "Lagertag", durationMin: null });
  });

  it("Fahrt: a leader who comes only from the plan may drive, a non-leader may not", async () => {
    const date = ymd(-214);
    await makeTraining(s.db, date, "17:00", ["marco"]);
    const [marcoId, leaId] = [await pid("Marco"), await pid("Lea")];
    const ok = (await put(marco, date, [], { kind: "Wettkampf", durationMin: 120, drivers: [marcoId] })).json();
    expect(ok.drivers).toEqual([{ id: marcoId, name: "Marco" }]);
    expect((await put(marco, date, [], { kind: "Wettkampf", durationMin: 120, drivers: [leaId] })).statusCode).toBe(400);
  });

  it("Fahrt: Wettkampf only, only for that day's leaders, cleared with the Tätigkeit, logged", async () => {
    const date = ymd(-213);
    const [tu1, marcoId, leaId] = [await gid("Tu 1"), await pid("Marco"), await pid("Lea")];
    const groups = [{ groupId: tu1, added: [], removed: [], leaders: [marcoId] }];
    expect((await put(marco, date, groups, { kind: "Training", drivers: [marcoId] })).statusCode).toBe(400); // not a Wettkampf day
    expect((await put(marco, date, groups, { kind: "Wettkampf", durationMin: 120, drivers: [leaId] })).statusCode).toBe(400); // Lea leads nobody
    const d = (await put(marco, date, groups, { kind: "Wettkampf", durationMin: 120, drivers: [marcoId] })).json();
    expect(d.drivers).toEqual([{ id: marcoId, name: "Marco" }]);
    expect(d.log.map((l: any) => l.text)).toContain("Marco · Fahrt: Marco");
    const back = (await put(marco, date, [], { kind: "Training", drivers: [] })).json();
    expect(back).toMatchObject({ kind: "Training", durationMin: null, drivers: [] });
    expect(back.log[0].text).toBe("Marco · Fahrt: niemand");
    expect(back.log[0]).toMatchObject({ entryKind: "drivers", group: null, added: [], removed: [], drivers: [] });
    expect(d.log.find((l: any) => l.text === "Marco · Fahrt: Marco")).toMatchObject({ entryKind: "drivers", drivers: ["Marco"] });
    // dropping the last group of a driver is refused
    expect((await put(marco, date, [{ groupId: tu1, added: [], removed: [], leaders: [] }], { kind: "Wettkampf", drivers: [marcoId] })).statusCode).toBe(400);
  });
});

describe("a group left with nobody", () => {
  it("is not recorded again unless marked «Kein Training»; its Leitung stays", async () => {
    const date = ymd(-320);
    const t = await makeTraining(s.db, date, "17:00", ["marco"]);
    const ga = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [t.groupSessionId])).rows[0].group_id as string;
    const [marcoId, marcel] = [await pid("Marco"), await pid("Marcel")];
    await joinGroup(s.db, marcel, ga);
    const cal = async () => (await marco("GET", `/attendance/calendar?from=${date}&to=${date}`)).json().days[0];
    const g = (d: any) => d.groups.find((x: any) => x.group.id === ga);
    const on = (await put(marco, date, [{ groupId: ga, added: [marcel], removed: [], leaders: [marcoId] }])).json();
    expect(g(on).recordedAt).toBeTruthy();
    expect(await cal()).toMatchObject({ open: 0, recorded: 1 });
    const off = (await put(marco, date, [{ groupId: ga, added: [], removed: [marcel] }])).json();
    expect(g(off)).toMatchObject({ recordedBy: null, recordedAt: null, empty: false, leaders: [{ name: "Marco" }], leadersPrefilled: false });
    expect(off).toMatchObject({ recorded: false });
    expect(off.log.map((l: any) => l.text)).toContain("Marco · " + g(off).group.name + ": Erfassung aufgehoben");
    expect(await cal()).toMatchObject({ open: 1, recorded: 0 });
    expect((await put(marco, date, [{ groupId: ga, added: [], removed: [], empty: true }])).json().groups.find((x: any) => x.group.id === ga)).toMatchObject({ empty: true });
    expect(await cal()).toMatchObject({ open: 0, recorded: 1 });
  });
});

describe("calendar", () => {
  it("lists days with planned groups, how many are still open, and recorded days without a plan", async () => {
    const date = ymd(-300);
    const a = await makeTraining(s.db, date, "17:00", ["marco"]);
    await makeTraining(s.db, date, "18:00", ["marco"]);
    const from = ymd(-301), to = ymd(-299);
    const cal = async () => (await marco("GET", `/attendance/calendar?from=${from}&to=${to}`)).json().days;
    expect(await cal()).toEqual([{ date, planned: 2, open: 2, recorded: 0, openMine: 2, plannedMine: 2 }]);
    const ga = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [a.groupSessionId])).rows[0].group_id as string;
    await put(marco, date, [{ groupId: ga, added: [], removed: [], empty: true }]);
    expect(await cal()).toEqual([{ date, planned: 2, open: 1, recorded: 1, openMine: 1, plannedMine: 2 }]);
    await put(marco, NONE, [{ groupId: await gid("Tu 2"), added: [], removed: [], empty: true }]);
    expect((await lea("GET", `/attendance/calendar?from=${from}&to=${to}`)).json().days).toEqual([{ date, planned: 2, open: 1, recorded: 1, openMine: 0, plannedMine: 0 }]);
    expect((await marco("GET", `/attendance/calendar?from=${NONE}&to=${NONE}`)).json().days).toEqual([{ date: NONE, planned: 0, open: 0, recorded: 1, openMine: 0, plannedMine: 0 }]);
    expect((await marco("GET", `/attendance/calendar?from=${ymd(-400)}&to=${ymd(-300)}`)).statusCode).toBe(400);
    expect((await marco("GET", `/attendance/calendar?from=${to}&to=${from}`)).statusCode).toBe(400);
  });
});

describe("a stale attendance screen (v2)", () => {
  it("keeps the kind, duration and drivers it does not send, and checks the day as it becomes", async () => {
    const [a, b] = [await as(s.app, "marco", "v2"), await as(s.app, "lea", "v2")];
    const date = "2020-03-04", marcoId = await pid("Marco"), tu1 = await gid("Tu 1"), tu2 = await gid("Tu 2");
    const save = (who: typeof a, body: object) => who("PUT", `/attendance/${date}`, { groups: [], ...body });
    const leads = { groupId: tu2, added: [], removed: [], leaders: [marcoId] };
    // Nothing saved yet: the defaults of the day view.
    expect((await save(b, { groups: [{ groupId: tu1, added: [await pid("Marcel")], removed: [] }] })).json()).toMatchObject({ kind: "Training", durationMin: null, drivers: [] });
    expect((await save(a, { kind: "Wettkampf", durationMin: 120, drivers: [marcoId], groups: [leads] })).statusCode).toBe(200);
    const day = { kind: "Wettkampf", durationMin: 120, drivers: [{ id: marcoId, name: "Marco" }] };
    const kept = await save(b, { groups: [{ groupId: tu1, added: [await pid("Simon")], removed: [] }] });
    expect(kept.json()).toMatchObject(day);
    // Removing the driver's Leitung without sending drivers does not fail on the saved value.
    expect((await save(b, { groups: [{ ...leads, leaders: [] }] })).json()).toMatchObject(day);
    expect((await save(b, { drivers: [marcoId] })).json()).toMatchObject(day); // the saved driver sent again stays
    expect((await save(b, { drivers: [marcoId, await pid("Lea")] })).statusCode).toBe(400); // a new one must lead
    expect((await save(b, { kind: "Training" })).statusCode).toBe(400); // saved drivers would stay
    expect((await save(b, { durationMin: 90 })).json()).toMatchObject({ kind: "Wettkampf", durationMin: 90 });
    expect((await save(b, { durationMin: null })).json()).toMatchObject({ kind: "Wettkampf", durationMin: null });
    expect((await save(b, { drivers: [] })).json()).toMatchObject({ kind: "Wettkampf", drivers: [] });
    // Installed apps omit `durationMin` instead of sending null: with a `kind` that clears it.
    await save(a, { kind: "Trainingstag", durationMin: 240, drivers: [] });
    expect((await save(b, { kind: "Training", drivers: [] })).json()).toMatchObject({ kind: "Training", durationMin: null });
    // Trips sent from a screen that still showed «Wettkampf».
    expect((await save(b, { drivers: [marcoId], groups: [leads] })).json()).toMatchObject({ status: 409, code: "list_stale" });
  });
});
