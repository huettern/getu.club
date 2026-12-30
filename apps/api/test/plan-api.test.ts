import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, isoWeekday } from "../src/plan.js";
import { purgeParticipantAbsences } from "../src/reminders.js";
import { as, NOW, setup, ymd, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
let training: { id: string; times: { id: string }[] };
let group: { id: string };
let hall: { id: string; name: string };
const newHall = async (name: string) => { const h = (await lea("POST", "/halls", { name })).json(); return { id: h.id as string, name: h.name as string }; };
const count = async (table: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea");
  // only our own training generates: everything seeded is archived
  await s.db.query("UPDATE training SET archived = true");
  await s.db.query("DELETE FROM calendar_entry"); // the seeded holidays would block the dates under test
  hall = await newHall("H");
  const t = (await lea("POST", "/trainings", { name: "Plan Test" })).json();
  const time = (await lea("POST", `/trainings/${t.id}/times`, { weekday: isoWeekday(ymd(3)), startTime: "18:00", endTime: "19:00", hallId: hall.id })).json();
  group = (await lea("POST", `/trainings/${t.id}/groups`, { name: "PT 1", level: "x", coachesNeeded: 1, rotation: ["Ba", "Re", "Bo", "SR", "Sp"], perSession: 3 })).json();
  const marco = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'")).rows[0].id;
  await lea("PUT", `/groups/${group.id}/regular-coaches`, [{ timeId: time.id, personId: marco }]);
  training = { id: t.id, times: [time] };
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const range = () => ({ from: ymd(1), to: ymd(30) });
const generate = async () => {
  const p = (await lea("POST", "/plan/preview", range())).json();
  expect((await lea("POST", "/plan/generate", { ...range(), token: p.token })).statusCode).toBe(200);
};

describe("preview and generate", () => {
  it("preview writes nothing; generate applies exactly the previewed diff; a second run creates nothing", async () => {
    const before = await count("session");
    const p = (await lea("POST", "/plan/preview", range())).json();
    expect(await count("session")).toBe(before);
    expect(p.summary).toMatchObject({ create: 4, update: 0, remove: 0, clashes: 0 });
    expect(p.items[0]).toMatchObject({ action: "create", training: "Plan Test", startTime: "18:00", endTime: "19:00", color: "petrol", hall, groups: [{ group: "PT 1", action: "create", before: null, disciplines: ["Ba", "Re", "Bo"], coaches: [{ name: "Marco" }] }] });
    expect(p.items.map((i: any) => i.date)).toEqual([...p.items.map((i: any) => i.date)].sort());

    const g = await lea("POST", "/plan/generate", { ...range(), token: p.token });
    expect(g.statusCode).toBe(200);
    expect(g.json()).toEqual(p.summary);
    expect(await count("session")).toBe(before + 4);
    expect((await s.db.query("SELECT edited, training_time_id FROM session WHERE training_id = $1 LIMIT 1", [training.id])).rows[0]).toEqual({ edited: false, training_time_id: training.times[0].id });

    const again = (await lea("POST", "/plan/preview", range())).json();
    expect(again.summary).toEqual({ create: 0, update: 0, unchanged: 4, remove: 0, kept: 0, conflicts: 0, clashes: 0 });
    expect(again.items.map((i: any) => i.action)).toEqual(["unchanged", "unchanged", "unchanged", "unchanged"]);
    expect((await lea("POST", "/plan/generate", { ...range(), token: again.token })).json().create).toBe(0);
    expect(await count("session")).toBe(before + 4);
  });

  it("the second run continues the rotation from the existing rows", async () => {
    await generate();
    const r = { from: ymd(31), to: ymd(40) };
    const p = (await lea("POST", "/plan/preview", r)).json();
    expect(p.items[0].groups[0].disciplines).toEqual(["Bo", "SR", "Sp"]); // 4 sessions of 3 went before and ended on Re
    await lea("POST", "/plan/generate", { ...r, token: p.token });
  });

  it("a stale token changes nothing and gives 409 preview_stale", async () => {
    const r = { from: ymd(60), to: ymd(90) };
    const p = (await lea("POST", "/plan/preview", r)).json();
    expect(p.summary.create).toBeGreaterThan(0);
    await lea("PATCH", `/groups/${group.id}`, { coachesNeeded: 2 }); // the rules changed after the preview
    const before = await count("session");
    const res = await lea("POST", "/plan/generate", { ...r, token: p.token });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "preview_stale", status: 409 });
    expect(await count("session")).toBe(before);
    await lea("PATCH", `/groups/${group.id}`, { coachesNeeded: 1 });
  });

  it("rebuild updates generated rows to the new rules and keeps edited ones", async () => {
    await generate();
    const r = range();
    const sessions = (await s.db.query("SELECT id FROM session WHERE training_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date", [training.id, r.from, r.to])).rows;
    const [vonHand, neu] = [await newHall("Von Hand"), await newHall("Neue Halle")];
    await lea("PATCH", `/sessions/${sessions[0].id}`, { hallId: vonHand.id }); // edited
    await lea("PATCH", `/training-times/${training.times[0].id}`, { hallId: neu.id });
    const fill = (await lea("POST", "/plan/preview", r)).json();
    expect(fill.summary.update).toBe(0); // fill never changes existing rows
    const p = (await lea("POST", "/plan/preview", { ...r, mode: "rebuild" })).json();
    expect(p.summary).toMatchObject({ update: 3, kept: 1 });
    expect((await lea("POST", "/plan/generate", { ...r, mode: "rebuild", token: p.token })).statusCode).toBe(200);
    const halls = (await s.db.query("SELECT h.name AS hall FROM session x JOIN facility h ON h.id = x.facility_id WHERE x.training_id = $1 AND x.date BETWEEN $2 AND $3 ORDER BY x.date", [training.id, r.from, r.to])).rows.map((x) => x.hall);
    expect(halls).toEqual(["Von Hand", "Neue Halle", "Neue Halle", "Neue Halle"]);
  });

  it("rejects a range in the past or longer than 366 days", async () => {
    expect((await lea("POST", "/plan/preview", { from: ymd(-1), to: ymd(5) })).json().code).toBe("validation");
    expect((await lea("POST", "/plan/preview", { from: ymd(1), to: ymd(368) })).json().code).toBe("validation");
    expect((await lea("POST", "/plan/preview", { from: ymd(1), to: ymd(5), mode: "nope" })).json().code).toBe("validation");
    expect((await lea("POST", "/plan/generate", { from: ymd(1), to: ymd(5) })).json().code).toBe("validation"); // token missing
  });
});

describe("discipline clashes", () => {
  it("generate is refused with 409 discipline_clash unless allowClashes, PATCH and /plan report them", async () => {
    // a second training in the same hall and time with the same rotation clashes with "Plan Test"
    const t2 = (await lea("POST", "/trainings", { name: "Clash Test" })).json();
    const day = isoWeekday(ymd(3)) === 1 ? "2031-03-04" : "2031-03-03"; // after the seeded sheet; not the weekday of the time "Plan Test" already has (a second time on it would double its sessions)
    await lea("POST", `/trainings/${t2.id}/times`, { weekday: isoWeekday(day), startTime: "18:00", endTime: "19:00", hallId: hall.id });
    await lea("POST", `/trainings/${t2.id}/groups`, { name: "CT 1", level: "x", coachesNeeded: 1, rotation: ["Ba"], perSession: 1 });
    await lea("PATCH", `/groups/${group.id}`, { rotation: ["Ba"], perSession: 1 });
    await lea("POST", `/trainings/${training.id}/times`, { weekday: isoWeekday(day), startTime: "18:00", endTime: "19:00", hallId: hall.id });
    const r = { from: day, to: day };
    const p = (await lea("POST", "/plan/preview", r)).json();
    expect(p.summary.clashes).toBeGreaterThan(0);
    expect(p.clashes[0]).toMatchObject({ date: day, hall, capacity: 1 });
    const before = await count("session");
    const refused = await lea("POST", "/plan/generate", { ...r, token: p.token });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe("discipline_clash");
    expect(await count("session")).toBe(before);
    expect((await lea("POST", "/plan/generate", { ...r, token: p.token, allowClashes: true })).statusCode).toBe(200);
    expect(await count("session")).toBe(before + 2);

    const days = (await lea("GET", `/plan?from=${day}&to=${day}`)).json();
    expect(days[0].clashes.length).toBe(p.summary.clashes);
    const x = days[0].sessions[0];
    const patched = await lea("PATCH", `/sessions/${x.id}`, { hallId: (await newHall("Woanders")).id });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().groups).toBeDefined();
    expect(patched.json().clashes.length).toBeLessThan(p.summary.clashes);
    const g = await lea("PATCH", `/group-sessions/${x.groups[0].id}`, { disciplines: ["SR"] });
    expect(g.json()).toMatchObject({ disciplines: ["SR"], clashes: expect.any(Array) });
    const one = await lea("POST", "/sessions", { trainingId: t2.id, date: "2031-03-04", startTime: "10:00", endTime: "11:00", hallId: hall.id });
    expect(one.json().clashes).toEqual([]);
    await lea("PATCH", `/trainings/${t2.id}`, { archived: true });
  });
});

describe("rotation start", () => {
  it("a cancelled group session before the range is skipped for the starting point", async () => {
    const t = (await lea("POST", "/trainings", { name: "Rot Test" })).json();
    const day = "2031-05-05";
    await lea("POST", `/trainings/${t.id}/times`, { weekday: isoWeekday(day), startTime: "18:00", endTime: "19:00", hallId: (await newHall("Rot")).id });
    const g = (await lea("POST", `/trainings/${t.id}/groups`, { name: "RT 1", level: "x", coachesNeeded: 1, rotation: ["Ba", "Re", "Bo", "SR", "Sp"], perSession: 3 })).json();
    const first = (await lea("POST", "/plan/preview", { from: day, to: day })).json();
    await lea("POST", "/plan/generate", { from: day, to: day, token: first.token, allowClashes: true }); // Ba Re Bo
    const gs = (await s.db.query("SELECT gs.id FROM group_session gs WHERE gs.group_id = $1", [g.id])).rows[0].id;
    await lea("PATCH", `/group-sessions/${gs}`, { status: "cancelled" });
    const next = "2031-05-12";
    expect((await lea("POST", "/plan/preview", { from: next, to: next })).json().items.find((i: any) => i.training === "Rot Test").groups[0].disciplines).toEqual(["Ba", "Re", "Bo"]);
    await lea("PATCH", `/group-sessions/${gs}`, { status: "planned" });
    expect((await lea("POST", "/plan/preview", { from: next, to: next })).json().items.find((i: any) => i.training === "Rot Test").groups[0].disciplines).toEqual(["SR", "Sp", "Ba"]);
    await lea("PATCH", `/trainings/${t.id}`, { archived: true });
  });
});

describe("rules", () => {
  it("validates regular coaches: times of the group's training, people with the coach role", async () => {
    const other = (await lea("POST", "/trainings", { name: "Anderes" })).json();
    const otherTime = (await lea("POST", `/trainings/${other.id}/times`, { weekday: 2, startTime: "10:00", endTime: "11:00", hallId: hall.id })).json();
    const max = (await s.db.query("SELECT id FROM person WHERE name = 'Max'")).rows[0].id; // a gymnast
    const marco = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'")).rows[0].id;
    expect((await lea("PUT", `/groups/${group.id}/regular-coaches`, [{ timeId: otherTime.id, personId: marco }])).json().code).toBe("validation");
    expect((await lea("PUT", `/groups/${group.id}/regular-coaches`, [{ timeId: training.times[0].id, personId: max }])).json().code).toBe("validation");
    const ok = await lea("PUT", `/groups/${group.id}/regular-coaches`, []);
    expect(ok.json().regularCoaches).toEqual([]);
    await lea("PUT", `/groups/${group.id}/regular-coaches`, [{ timeId: training.times[0].id, personId: marco }]);
  });

  it("rejects a duplicate name and perSession above the rotation, archives instead of deleting, deletes a time", async () => {
    expect((await lea("POST", "/trainings", { name: "Plan Test" })).json().code).toBe("validation");
    expect((await lea("PATCH", `/groups/${group.id}`, { perSession: 9 })).json().code).toBe("validation");
    expect((await lea("PATCH", `/trainings/${training.id}`, { archived: true })).json().archived).toBe(true);
    expect((await lea("PATCH", `/trainings/${training.id}`, { archived: false })).json().archived).toBe(false);
    await generate();
    const before = await count("session");
    expect((await lea("DELETE", `/training-times/${training.times[0].id}`)).statusCode).toBe(204);
    expect(await count("session")).toBeLessThan(before); // untouched future sessions go with their time
    expect((await s.db.query("SELECT count(*)::int AS n FROM session WHERE training_time_id = $1", [training.times[0].id])).rows[0].n).toBe(0);
    expect((await lea("DELETE", `/training-times/${training.times[0].id}`)).statusCode).toBe(404);
  });

  it("creates, changes and deletes calendar entries", async () => {
    const c = (await lea("POST", "/calendar", { from: "2032-01-10", to: "2032-01-12", label: "Lager", noTraining: true })).json();
    expect(c).toMatchObject({ from: "2032-01-10", to: "2032-01-12", label: "Lager", noTraining: true, trainingId: null, hallId: null, kind: "event" });
    expect((await lea("PATCH", `/calendar/${c.id}`, { to: "2032-01-09", trainingId: null, hallId: null })).json().code).toBe("validation");
    expect((await lea("PATCH", `/calendar/${c.id}`, { label: "Lager 2", trainingId: null, hallId: null })).json().label).toBe("Lager 2");
    expect((await lea("GET", "/calendar?from=2032-01-12&to=2032-01-20")).json()).toHaveLength(1);
    expect((await lea("DELETE", `/calendar/${c.id}`)).statusCode).toBe(204);
    expect((await lea("DELETE", `/calendar/${c.id}`)).statusCode).toBe(404);
  });
});

describe("halls and colours", () => {
  it("lists halls to any login, creates with one of each by default, keeps a hall in use by archiving it", async () => {
    const marco = await as(s.app, "marco");
    const turnhalle = (await marco("GET", "/halls")).json().find((h: any) => h.name === "Turnhalle");
    expect(turnhalle).toEqual({ id: expect.any(String), name: "Turnhalle", resources: { Ba: 1, Re: 1, Bo: 1, SSB: 0, SR: 1, Sp: 1 }, archived: false });
    const h = (await lea("POST", "/halls", { name: "Aussen", resources: { Re: 2 } }));
    expect(h.statusCode).toBe(201);
    expect(h.json().resources).toEqual({ Ba: 0, Re: 2, Bo: 0, SSB: 0, SR: 0, Sp: 0 });
    expect((await lea("POST", "/halls", { name: "Aussen" })).json().code).toBe("validation"); // duplicate
    expect((await lea("POST", "/halls", { name: "Y", resources: { Xx: 1 } })).json().code).toBe("validation");
    const p = await lea("PATCH", `/halls/${h.json().id}`, { resources: { Ba: 1, Re: 1, Bo: 1, SR: 1, Sp: 1 }, archived: true, name: "Aussenplatz" });
    expect(p.json()).toMatchObject({ name: "Aussenplatz", archived: true, resources: { Re: 1, Ba: 1 } });
    // SSB: settable, kept when a client that does not know it patches the other counts, clash-checked like any discipline
    expect((await lea("PATCH", `/halls/${h.json().id}`, { resources: { SSB: 2 } })).json().resources.SSB).toBe(2);
    expect((await lea("PATCH", `/halls/${h.json().id}`, { resources: { Ba: 1, Re: 1, Bo: 1, SR: 1, Sp: 1 } })).json().resources).toEqual({ Ba: 1, Re: 1, Bo: 1, SSB: 2, SR: 1, Sp: 1 });
    expect((await lea("PATCH", `/halls/00000000-0000-0000-0000-000000000000`, {})).statusCode).toBe(404);
    expect((await lea("POST", "/sessions", { trainingId: training.id, date: "2031-07-07", startTime: "10:00", endTime: "11:00", hallId: "00000000-0000-0000-0000-000000000000" })).json().code).toBe("validation");
  });

  it("a hall with a resource of 0 makes the plan report a clash; trainings carry a colour", async () => {
    const t = (await lea("POST", "/trainings", { name: "Farbe", color: "plum" })).json();
    expect(t.color).toBe("plum");
    expect((await lea("PATCH", `/trainings/${t.id}`, { color: "slate" })).json().color).toBe("slate");
    expect((await lea("PATCH", `/trainings/${t.id}`, { color: "pink" })).json().code).toBe("validation");
    expect((await lea("POST", "/trainings", { name: "Standard" })).json().color).toBe("petrol");
    const h = await newHall("Ohne Reck");
    await lea("PATCH", `/halls/${h.id}`, { resources: { Ba: 1, Bo: 1, SR: 1, Sp: 1 } });
    const x = (await lea("POST", "/sessions", { trainingId: t.id, date: "2031-08-04", startTime: "10:00", endTime: "11:00", hallId: h.id })).json();
    expect(x.training).toMatchObject({ name: "Farbe", color: "slate" });
    await lea("POST", `/trainings/${t.id}/groups`, { name: "F 1", level: "x", coachesNeeded: 1 }); // after the session: no group session in it yet
    const gs = (await s.db.query("INSERT INTO group_session (session_id, group_id, resources) SELECT $1, id, '{RE}' FROM training_group WHERE training_id = $2 RETURNING id", [x.id, t.id])).rows[0].id;
    const clashes = (await lea("PATCH", `/group-sessions/${gs}`, { disciplines: ["Re"] })).json().clashes;
    expect(clashes).toMatchObject([{ hall: h, discipline: "Re", capacity: 0, from: "10:00", to: "11:00" }]);
    expect((await lea("PATCH", `/group-sessions/${gs}`, { disciplines: ["SSB"] })).json().clashes).toMatchObject([{ discipline: "SSB", capacity: 0 }]); // a new hall has no Schulstufenbarren
    await lea("PATCH", `/trainings/${t.id}`, { archived: true });
  });

  it("the preview lists dates a no_training entry suppresses", async () => {
    const day = "2031-09-01"; // a Monday
    const t = (await lea("POST", "/trainings", { name: "Ferien Test" })).json();
    await lea("POST", `/trainings/${t.id}/times`, { weekday: isoWeekday(day), startTime: "18:00", endTime: "19:00", hallId: hall.id });
    await lea("POST", "/calendar", { from: day, to: day, label: "Betriebsferien", noTraining: true });
    const p = (await lea("POST", "/plan/preview", { from: day, to: day })).json();
    expect(p.items).toEqual([]);
    expect(p.skipped).toEqual([{ date: day, training: null, label: "Betriebsferien" }]);
    await lea("PATCH", `/trainings/${t.id}`, { archived: true });
  });
});

describe("calendar kind, hall and affected sessions", () => {
  it("validates kind and the one-scope rule, and lists affected sessions", async () => {
    const day = ymd(10); // the weekday of the Plan Test time, which is deleted here to add it anew
    expect((await lea("DELETE", `/training-times/${training.times[0].id}`)).statusCode).toBe(204);
    const { id: hallId } = (await s.db.query("SELECT id FROM facility LIMIT 1")).rows[0];
    expect((await lea("POST", `/trainings/${training.id}/times`, { weekday: isoWeekday(day), startTime: "18:00", endTime: "19:00", hallId })).statusCode).toBe(201);
    expect((await lea("POST", "/plan/generate", { ...range(), token: (await lea("POST", "/plan/preview", range())).json().token })).statusCode).toBe(200);
    const hall = { id: (await s.db.query("SELECT facility_id AS id FROM session WHERE training_id = $1 AND date = $2", [training.id, day])).rows[0].id };
    const base = { from: day, to: day, label: "Halle zu", noTraining: true };
    expect((await lea("POST", "/calendar", { ...base, trainingId: training.id, hallId: hall.id })).json().code).toBe("validation");
    expect((await lea("POST", "/calendar", { ...base, kind: "nope" })).json().code).toBe("validation");
    const c = (await lea("POST", "/calendar", { ...base, hallId: hall.id, kind: "hall_closed" })).json();
    expect(c).toMatchObject({ hallId: hall.id, trainingId: null, kind: "hall_closed" });
    expect((await lea("PATCH", `/calendar/${c.id}`, { trainingId: training.id, hallId: hall.id })).json().code).toBe("validation");
    expect((await lea("PATCH", `/calendar/${c.id}`, { trainingId: training.id })).json().code).toBe("validation");
    expect((await lea("PATCH", `/calendar/${c.id}`, { trainingId: training.id, hallId: null })).json()).toMatchObject({ trainingId: training.id, hallId: null });
    await lea("PATCH", `/calendar/${c.id}`, { trainingId: null, hallId: hall.id });
    const aff = (await lea("GET", "/calendar/affected")).json();
    expect(aff).toEqual([{ date: day, training: { id: training.id, name: "Plan Test" }, entry: { id: c.id, label: "Halle zu" } }]);
    const day2 = (await lea("GET", `/plan?from=${day}&to=${day}`)).json()[0];
    expect(day2.calendar).toEqual([{ label: "Halle zu", noTraining: true, trainingId: null, hallId: hall.id }]);
    await s.db.query("UPDATE session SET edited = true WHERE date = $1", [day]);
    expect((await lea("GET", "/calendar/affected")).json()).toEqual([]);
    await lea("DELETE", `/calendar/${c.id}`);
  });
});

describe("roles", () => {
  it("a plain coach gets 403 on every management endpoint, no login gets 401", async () => {
    const marco = await as(s.app, "marco");
    const id = "00000000-0000-0000-0000-000000000000";
    const calls: [string, string, unknown?][] = [
      ["POST", "/plan/preview", range()], ["POST", "/plan/generate", { ...range(), token: "x" }],
      ["POST", "/trainings", { name: "X" }], ["PATCH", `/trainings/${id}`, {}],
      ["POST", `/trainings/${id}/times`, { weekday: 1, startTime: "10:00", endTime: "11:00", hallId: id }],
      ["PATCH", `/training-times/${id}`, {}], ["DELETE", `/training-times/${id}`],
      ["POST", `/trainings/${id}/groups`, { name: "X", level: "x", coachesNeeded: 1 }], ["PATCH", `/groups/${id}`, {}], ["PUT", `/groups/${id}/regular-coaches`, []],
      ["GET", "/calendar/affected"], ["POST", "/calendar", { from: "2030-01-01", to: "2030-01-02", label: "x" }], ["PATCH", `/calendar/${id}`, {}], ["DELETE", `/calendar/${id}`],
      ["POST", "/sessions", { trainingId: id, date: "2030-01-01", startTime: "10:00", endTime: "11:00", hallId: id }], ["PATCH", `/sessions/${id}`, {}],
      ["POST", "/halls", { name: "X" }], ["PATCH", `/halls/${id}`, {}],
      ["PATCH", `/group-sessions/${id}`, {}], ["POST", `/group-sessions/${id}/slots`], ["DELETE", `/coach-slots/${id}`], ["PUT", `/coach-slots/${id}/assignee`, { personId: null }],
    ];
    for (const [m, url, body] of calls) expect([m, url, (await marco(m as any, url, body)).statusCode]).toEqual([m, url, 403]);
    for (const url of ["/trainings", "/calendar?from=2030-01-01&to=2030-01-02"]) expect([url, (await marco("GET", url)).statusCode]).toEqual([url, 200]); // reads only
    const anon = await s.app.inject({ method: "GET", url: "/api/v1/trainings" });
    expect(anon.statusCode).toBe(401);
    expect((await marco("GET", "/groups")).statusCode).toBe(200); // the plain list stays open to coaches
  });
});

describe("group settings in the packet table", () => {
  it("keeps the stored rotation when only perSession is sent, and the default perSession when only rotation is sent", async () => {
    const read = async (id: string) => (await lea("GET", "/groups")).json().find((g: any) => g.id === id);
    await lea("PATCH", `/groups/${group.id}`, { rotation: ["Ba", "Re", "Bo"], perSession: 1 });
    expect((await lea("PATCH", `/groups/${group.id}`, { perSession: 2 })).statusCode).toBe(200);
    expect(await read(group.id)).toMatchObject({ rotation: ["Ba", "Re", "Bo"], perSession: 2 });
    // A group inserted directly in SQL has no packet row yet.
    const bare = (await s.db.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'Bare', 'x', 1, 9) RETURNING id", [training.id])).rows[0].id;
    expect(await read(bare)).toMatchObject({ rotation: [], perSession: 0 });
    expect((await lea("PATCH", `/groups/${bare}`, { rotation: ["Sp", "Ba"] })).statusCode).toBe(200);
    expect(await read(bare)).toMatchObject({ rotation: ["Sp", "Ba"], perSession: 0 });
  });
});

describe("rebuild keeps sessions with attendance (ADR 0015 decision 1)", () => {
  it("reports them as conflicts and deletes nothing; a session whose time was removed stays too", async () => {
    const t = (await lea("POST", "/trainings", { name: "Att Test" })).json();
    const own = await newHall("Att Halle"); // no discipline clash with the other tests
    const time = (await lea("POST", `/trainings/${t.id}/times`, { weekday: 1, startTime: "18:00", endTime: "19:00", hallId: own.id })).json();
    const g = (await lea("POST", `/trainings/${t.id}/groups`, { name: "AT 1", level: "x", coachesNeeded: 0, rotation: ["Ba"], perSession: 1 })).json();
    const r = { from: "2032-03-01", to: "2032-03-15" }; // three Mondays
    const gen = (mode?: string) => lea("POST", "/plan/preview", { ...r, mode }).then(async (p) => lea("POST", "/plan/generate", { ...r, mode, token: p.json().token }));
    expect((await gen()).statusCode).toBe(200);
    const sessions = (await s.db.query("SELECT id, date::text AS date FROM session WHERE training_id = $1 ORDER BY date", [t.id])).rows;
    expect(sessions).toHaveLength(3);
    const person = (await s.db.query("SELECT id FROM person LIMIT 1")).rows[0].id;
    const rows = [
      "INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)",
      "INSERT INTO attendance_group (date, session_id, group_id, recorded_at) SELECT $1, $2, $3, now()",
      "INSERT INTO attendance_leader (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)",
    ];
    for (const [i, sql] of rows.entries()) await s.db.query(sql, i === 1 ? [sessions[i].date, sessions[i].id, g.id] : [sessions[i].date, sessions[i].id, person, g.id]);

    await lea("PATCH", `/training-times/${time.id}`, { weekday: 2 }); // no session of the old weekday is expected any more
    const p = (await lea("POST", "/plan/preview", { ...r, mode: "rebuild" })).json();
    expect(p.summary).toMatchObject({ conflicts: 3, remove: 0 });
    expect((await gen("rebuild")).statusCode).toBe(200);
    expect((await s.db.query("SELECT count(*)::int AS n FROM session WHERE id = ANY($1)", [sessions.map((x) => x.id)])).rows[0].n).toBe(3);

    expect((await lea("DELETE", `/training-times/${time.id}`)).statusCode).toBe(204);
    expect((await gen("rebuild")).statusCode).toBe(200);
    expect((await s.db.query("SELECT count(*)::int AS n FROM session WHERE id = ANY($1)", [sessions.map((x) => x.id)])).rows[0].n).toBe(3);
  });
});

describe("ids on v2 (ADR 0020 decision 6), none on v1", () => {
  it("names the training, group, coach, clash group and suppressed entry by id", async () => {
    const v2 = await as(s.app, "lea", "v2");
    const day = ymd(3);
    const t = (await lea("POST", "/trainings", { name: "Ids Test" })).json();
    await lea("POST", `/trainings/${t.id}/times`, { weekday: isoWeekday(day), startTime: "17:00", endTime: "18:00", hallId: hall.id });
    const g = (await lea("POST", `/trainings/${t.id}/groups`, { name: "IT 1", level: "x", coachesNeeded: 1, rotation: ["Ba"], perSession: 1 })).json();
    const ce = (await s.db.query("INSERT INTO calendar_entry (from_date, to_date, label, no_training, training_id) VALUES ($1, $1, 'Ferien', true, $2) RETURNING id", [day, t.id])).rows[0].id;
    const r = { from: day, to: addDays(day, 7) };
    const p = (await v2("POST", "/plan/preview", r)).json();
    expect(p.skipped).toEqual([{ date: day, calendarEntryId: ce, trainingId: t.id, training: "Ids Test", label: "Ferien", groups: [] }]);
    const item = p.items.find((i: any) => i.trainingId === t.id);
    expect(item.groups[0]).toMatchObject({ groupId: g.id, coaches: [{ personId: null, name: null }] });
    const old = (await lea("POST", "/plan/preview", r)).json();
    expect(old.skipped[0]).not.toHaveProperty("calendarEntryId");
    const oldItem = old.items.find((i: any) => i.training === "Ids Test");
    expect(oldItem).not.toHaveProperty("trainingId");
    expect(oldItem.groups[0]).not.toHaveProperty("groupId");
    expect(oldItem.groups[0].coaches[0]).not.toHaveProperty("personId");
    await s.db.query("DELETE FROM calendar_entry WHERE id = $1", [ce]);
    await lea("PATCH", `/trainings/${t.id}`, { archived: true });

    // a hall without capacity: the clash names both ids
    const h = await newHall("Ohne Reck 2");
    await lea("PATCH", `/halls/${h.id}`, { resources: { Ba: 1, Bo: 1, SR: 1, Sp: 1 } });
    const x = (await lea("POST", "/sessions", { trainingId: training.id, date: "2031-09-01", startTime: "10:00", endTime: "11:00", hallId: h.id })).json();
    await s.db.query("UPDATE group_session SET resources = '{RE}' WHERE session_id = $1 AND group_id = $2", [x.id, group.id]);
    const patched = (await v2("PATCH", `/sessions/${x.id}`, { facilityId: h.id })).json();
    expect(patched.clashes[0].groups).toEqual([{ trainingId: training.id, groupId: group.id, training: "Plan Test", group: "PT 1" }]);
    const patchedV1 = (await lea("PATCH", `/sessions/${x.id}`, { hallId: h.id })).json();
    expect(patchedV1.clashes[0].groups).toEqual([{ training: "Plan Test", group: "PT 1" }]);
  });
});

describe("recurrence, group entries and planned absences (ADR 0029)", () => {
  const one = async (sql: string, args: unknown[] = []) => (await s.db.query(sql, args)).rows[0];
  const marcoId = async () => (await one("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'")).id as string;
  const second = async () => (await lea("POST", `/trainings/${training.id}/groups`, { name: "PT 2", level: "x", coachesNeeded: 1 })).json().id as string;

  it("stores the recurrence, keeps it for items without everyWeeks (also from v1) and refuses bad ones", async () => {
    const v2 = await as(s.app, "lea", "v2");
    const url = `/groups/${group.id}/regular-coaches`;
    const item = { timeId: training.times[0].id, personId: await marcoId() };
    const rule = { everyWeeks: 2, startsOn: ymd(3), endsOn: ymd(60) };
    const put = await v2("PUT", url, [{ ...item, ...rule }]);
    expect(put.json().regularCoaches[0]).toMatchObject(rule);
    for (const call of [() => v2("PUT", url, [item]), () => lea("PUT", url, [item])]) {
      expect((await call()).statusCode).toBe(200);
      expect((await v2("GET", "/trainings")).json().flatMap((t: any) => t.groups).find((g: any) => g.id === group.id).regularCoaches[0]).toMatchObject(rule);
    }
    expect((await lea("GET", "/trainings")).json().flatMap((t: any) => t.groups).find((g: any) => g.id === group.id).regularCoaches[0]).toEqual({ timeId: item.timeId, person: { id: item.personId, name: "Marco" } });
    for (const bad of [{ everyWeeks: 2 }, { everyWeeks: 53, startsOn: ymd(3) }, { everyWeeks: 1, startsOn: ymd(3), endsOn: ymd(2) }, { startsOn: ymd(3) }, { endsOn: null }]) {
      expect((await v2("PUT", url, [{ ...item, ...bad }])).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await lea("PUT", url, [{ ...item, everyWeeks: 2 }])).statusCode).toBe(400); // v1 has no such field
    // every second week from the first date: the others are open
    const p = (await v2("POST", "/plan/preview", range())).json();
    expect(p.items.map((i: any) => i.groups[0].coaches[0].name)).toEqual(["Marco", null, "Marco", null]);
    expect((await v2("PUT", url, [{ ...item, everyWeeks: 1 }])).json().regularCoaches[0]).toMatchObject({ everyWeeks: 1, startsOn: null, endsOn: null });
  });

  it("validates the scope of an entry and shows groups on v2 only", async () => {
    const v2 = await as(s.app, "lea", "v2");
    const g2 = await second();
    const day = ymd(3);
    const base = { from: day, to: day, label: "Kurs", noTraining: true };
    for (const bad of [{ groupIds: [g2], trainingId: training.id }, { groupIds: [g2], facilityId: hall.id }, { groupIds: ["00000000-0000-0000-0000-000000000000"] }]) {
      expect((await v2("POST", "/calendar", { ...base, ...bad })).statusCode, JSON.stringify(bad)).toBe(400);
    }
    const made = (await v2("POST", "/calendar", { ...base, groupIds: [g2] })).json();
    expect(made.groupIds).toEqual([g2]);
    expect((await lea("GET", `/calendar?from=${day}&to=${day}`)).json()[0]).not.toHaveProperty("groupIds");
    // absent groupIds stay, also through v1, which always sends the other scopes as null
    expect((await v2("PATCH", `/calendar/${made.id}`, { label: "Kurs 2" })).json().groupIds).toEqual([g2]);
    expect((await lea("PATCH", `/calendar/${made.id}`, { trainingId: null, hallId: null })).statusCode).toBe(200);
    expect((await v2("PATCH", `/calendar/${made.id}`, {})).json().groupIds).toEqual([g2]);
    expect((await v2("PATCH", `/calendar/${made.id}`, { groupIds: [g2], trainingId: training.id })).statusCode).toBe(400);
    expect((await v2("PATCH", `/calendar/${made.id}`, { trainingId: training.id })).json()).toMatchObject({ trainingId: training.id, groupIds: [] });
    expect((await v2("PATCH", `/calendar/${made.id}`, { groupIds: [g2, group.id] })).json().groupIds.sort()).toEqual([g2, group.id].sort());
    expect((await v2("PATCH", `/calendar/${made.id}`, { groupIds: [] })).json().groupIds).toEqual([]);
    await v2("PATCH", `/calendar/${made.id}`, { groupIds: [g2] });

    const d2 = (await v2("GET", `/plan?from=${day}&to=${day}`)).json()[0];
    expect(d2.calendar[0]).toMatchObject({ noTraining: true, groups: [{ id: g2, name: "PT 2" }] });
    const d1 = (await lea("GET", `/plan?from=${day}&to=${day}`)).json()[0];
    expect(d1.calendar[0]).toEqual({ label: "Kurs 2", noTraining: false, trainingId: null, hallId: null });
    expect(d1).not.toHaveProperty("participantAbsences");
  });

  it("affected and rebuild take only the group session of the entry", async () => {
    const v2 = await as(s.app, "lea", "v2");
    const g2 = await second();
    await generate();
    const day = ymd(3);
    await v2("POST", "/calendar", { from: day, to: day, label: "Kurs", noTraining: true, groupIds: [g2] });
    expect((await v2("GET", "/calendar/affected")).json()).toMatchObject([{ date: day, groups: [{ id: g2, name: "PT 2" }] }]);
    expect((await lea("GET", "/calendar/affected")).json()[0]).not.toHaveProperty("groups");
    const p = (await v2("POST", "/plan/preview", { ...range(), mode: "rebuild" })).json();
    expect(p.skipped).toMatchObject([{ date: day, groups: [{ id: g2, name: "PT 2" }] }]);
    expect((await v2("POST", "/plan/generate", { ...range(), mode: "rebuild", token: p.token })).statusCode).toBe(200);
    const sessions = (await v2("GET", `/plan?from=${day}&to=${day}`)).json()[0].sessions;
    expect(sessions[0].groups.map((g: any) => g.group.name)).toEqual(["PT 1"]);
    expect((await v2("GET", "/calendar/affected")).json()).toEqual([]);
  });

  it("plans a participant's absence: a hint in plan and attendance, never in counts or exports", async () => {
    const v2 = await as(s.app, "marco", "v2");
    const head = await as(s.app, "lea", "v2");
    const day = ymd(-7);
    const p = await one("SELECT p.id, p.name, x.group_id AS gid FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived ORDER BY p.name LIMIT 1");
    const reports = async () => [
      (await head("GET", `/attendance/calendar?from=${day}&to=${day}`)).json(),
      ...(await Promise.all(["awk", "nds", "sheet"].map(async (f) => (await lea("GET", `/attendance/export?format=${f}&from=${day}&to=${day}`)).body))),
    ];
    const before = await reports();
    const url = `/participants/${p.id}/absences`;
    expect((await v2("PUT", url, { from: day, to: addDays(day, 1), kind: "E" })).json()).toEqual({ days: 2 });
    expect((await v2("PUT", url, { from: day, to: day, kind: "A" })).json()).toEqual({ days: 1 });
    for (const bad of [{ from: day, to: addDays(day, -1), kind: "A" }, { from: day, to: addDays(day, 366), kind: "A" }, { from: day, to: day, kind: "P" }]) {
      expect((await v2("PUT", url, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await v2("PUT", `/participants/${await marcoId()}/absences`, { from: day, to: day, kind: "A" })).statusCode).toBe(404);
    expect((await lea("PUT", url, { from: day, to: day, kind: "A" })).statusCode).toBe(404); // v2 only
    expect(await reports()).toEqual(before);

    const plan = (await v2("GET", `/plan?from=${day}&to=${addDays(day, 1)}`)).json();
    expect(plan.map((d: any) => d.participantAbsences)).toEqual([[{ person: { id: p.id, name: p.name }, groupId: p.gid, kind: "A" }], [{ person: { id: p.id, name: p.name }, groupId: p.gid, kind: "E" }]]);
    expect((await lea("GET", `/plan?from=${day}&to=${addDays(day, 1)}`)).json().some((d: any) => "participantAbsences" in d)).toBe(false);
    const members = async (call: typeof v2) => (await call("GET", `/attendance?date=${day}`)).json().groups.flatMap((g: any) => g.members).filter((m: any) => m.id === p.id);
    expect((await members(v2))[0]).toMatchObject({ present: false, absence: "A" });
    expect((await members(lea))[0]).not.toHaveProperty("absence");

    expect((await v2("DELETE", `${url}?from=${day}&to=${day}`)).statusCode).toBe(204);
    expect((await members(v2))[0]).not.toHaveProperty("absence");

    const n = async () => (await one("SELECT count(*)::int AS n FROM participant_absence")).n;
    await v2("PUT", url, { from: ymd(-91), to: ymd(-90), kind: "A" });
    const left = await n();
    await purgeParticipantAbsences(s.db, NOW);
    expect(await n()).toBe(left - 1);
  });
});
