import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { buildPayCsv, computePay, count, einsaetze, total, type Fn, type LeaderRow } from "../src/pay.js";
import { addLogin, as, makeTraining, setup, ymd, keepData } from "./helpers.js";

const row = (o: Partial<LeaderRow>): LeaderRow => ({ date: "2026-11-02", personId: "p1", name: "Marco", groupId: "g1", groupName: "Tu 1", function: "leiter", time: "17:15", kind: "Training", durationMin: 90, ...o });
const RATES = { leiter: 30, hilfsleiter: 20, fahrt: 15 };

describe("einsaetze (pure)", () => {
  it("two groups at the same time are one Einsatz, two times in one evening are two", () => {
    expect(einsaetze([row({}), row({ groupId: "g2", groupName: "Tu 2" })], [])).toHaveLength(1);
    expect(einsaetze([row({}), row({ groupId: "g2", groupName: "Tu 2" })], [])[0].groups.map((g) => g.name)).toEqual(["Tu 1", "Tu 2"]);
    expect(einsaetze([row({}), row({ groupId: "g2", groupName: "Tu 2", time: "18:00" })], [])).toHaveLength(2);
    expect(einsaetze([row({}), row({ date: "2026-11-09" })], [])).toHaveLength(2);
  });

  it("counts a non-Training day once per person and date, whatever the groups", () => {
    const es = einsaetze([row({ kind: "Trainingstag", time: "17:15", durationMin: 240 }), row({ kind: "Trainingstag", groupId: "g2", time: "18:00", durationMin: 240 })], []);
    expect(es).toHaveLength(1);
    expect(es[0]).toMatchObject({ kind: "Trainingstag", time: null, durationMin: 240 });
  });

  it("groups without a planned session share one Einsatz per date", () => {
    expect(einsaetze([row({ time: null }), row({ groupId: "g2", time: null })], [])).toHaveLength(1);
  });

  it("counts with the stored function, leiter winning inside one Einsatz", () => {
    const es = einsaetze([row({ function: "hilfsleiter" }), row({ date: "2026-11-09", function: "leiter" }), row({ date: "2026-11-16", function: "hilfsleiter" }), row({ date: "2026-11-16", groupId: "g2", function: "leiter" })], []);
    expect(es.map((e) => e.function)).toEqual(["hilfsleiter", "leiter", "leiter"]);
    expect(count(es)).toEqual({ leiter: 2, hilfsleiter: 1, fahrten: 0 });
  });

  it("a Fahrt counts only on a Wettkampf day with a leader row", () => {
    const w = row({ kind: "Wettkampf", date: "2026-11-21" });
    const es = einsaetze([w, row({ personId: "p2", name: "Lea", date: "2026-11-21", kind: "Wettkampf" }), row({})], [{ date: "2026-11-21", personId: "p1" }, { date: "2026-11-02", personId: "p1" }, { date: "2026-11-21", personId: "p9" }]);
    expect(es.map((e) => [e.name, e.date, e.drove])).toEqual([["Lea", "2026-11-21", false], ["Marco", "2026-11-02", false], ["Marco", "2026-11-21", true]]);
    expect(count(es).fahrten).toBe(1);
  });

  it("rounds in cents and sums the rows", () => {
    const es = einsaetze([row({}), row({ date: "2026-11-09" }), row({ date: "2026-11-16" })], []);
    expect(total(count(es), { leiter: 0.07, hilfsleiter: 0, fahrt: 0 })).toBe(0.21);
    const { rows, sum } = computePay([...es, ...einsaetze([row({ personId: "p2", name: "Anna", function: "hilfsleiter" })], [])], RATES);
    expect(rows.map((r) => [r.person.name, r.leiter, r.hilfsleiter, r.total])).toEqual([["Anna", 0, 1, 20], ["Marco", 3, 0, 90]]);
    expect(sum).toEqual({ leiter: 3, hilfsleiter: 1, fahrten: 0, total: 110 });
  });

  it("writes a CSV with BOM, CRLF, plain amounts and quoted fields", () => {
    const es = einsaetze([row({ name: "Marco; \"M\"" }), row({ name: "Marco; \"M\"", kind: "Wettkampf", date: "2026-11-21" })], [{ date: "2026-11-21", personId: "p1" }]);
    const csv = buildPayCsv(es, { leiter: 1000, hilfsleiter: 20, fahrt: 2000.5 }, "2026-08-01", "2026-11-27");
    const lines = csv.split("\r\n");
    expect(csv.startsWith("﻿Abrechnung 2026-08-01 bis 2026-11-27\r\n\r\nName;Einsätze Leiter/in;")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(lines[3]).toBe('"Marco; ""M""";2;1000.00;0;20.00;1;2000.50;4000.50');
    expect(lines[4]).toBe("Total;2;1000.00;0;20.00;1;2000.50;4000.50");
    expect(lines.slice(6, 9)).toEqual(["Name;Datum;Tätigkeit;Gruppen;Zeit;Dauer;Als;Fahrt", '"Marco; ""M""";2026-11-02;Training;Tu 1;17:15;90;Leiter/in;', '"Marco; ""M""";2026-11-21;Wettkampf;Tu 1;;90;Leiter/in;ja']);
  });
});

let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>, head: Awaited<ReturnType<typeof as>>;
const pid = async (name: string) => (await s.db.query("SELECT id FROM person WHERE name = $1", [name])).rows[0].id as string;
const lead = (date: string, gsid: string, person: string, fn: Fn = "leiter") =>
  s.db.query("INSERT INTO attendance_leader (date, group_id, person_id, function) SELECT $1, group_id, $3, $4 FROM group_session WHERE id = $2", [date, gsid, person, fn]);

beforeAll(async () => {
  s = await setup();
  await addLogin(s.db, { username: "kopf", roles: "{coach,head_coach}" });
  [marco, lea, head] = [await as(s.app, "marco"), await as(s.app, "lea"), await as(s.app, "kopf")];
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("pay routes", () => {
  it("rates default to 0, only a club admin reads or changes them, a change is audited", async () => {
    expect((await lea("GET", "/pay/rates")).json()).toEqual({ leiter: 0, hilfsleiter: 0, fahrt: 0 });
    for (const call of [marco, head]) {
      expect((await call("GET", "/pay/rates")).statusCode).toBe(403);
      expect((await call("PUT", "/pay/rates", RATES)).statusCode).toBe(403);
      expect((await call("GET", `/pay?from=${ymd(-5)}&to=${ymd(0)}`)).statusCode).toBe(403);
      expect((await call("GET", `/pay.csv?from=${ymd(-5)}&to=${ymd(0)}`)).statusCode).toBe(403);
      expect((await call("GET", `/pay/${await pid("Marco")}?from=${ymd(-5)}&to=${ymd(0)}`)).statusCode).toBe(403);
    }
    for (const bad of [{ ...RATES, leiter: -1 }, { ...RATES, fahrt: 1.005 }, { ...RATES, leiter: 1e9 }, { leiter: 1, hilfsleiter: 1 }, { ...RATES, extra: 1 }])
      expect((await lea("PUT", "/pay/rates", bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect((await lea("PUT", "/pay/rates", { leiter: 30, hilfsleiter: 20, fahrt: 15.5 })).json()).toEqual({ leiter: 30, hilfsleiter: 20, fahrt: 15.5 });
    await lea("PUT", "/pay/rates", { leiter: 30, hilfsleiter: 20, fahrt: 15.5 }); // unchanged: no second line
    expect((await s.db.query("SELECT area, action, detail FROM audit_log WHERE area = 'pay'")).rows).toEqual([
      { area: "pay", action: "pay.rates", detail: { fields: ["leiter", "hilfsleiter", "fahrt"] } }, // never an amount
    ]);
    expect((await lea("GET", "/audit?area=pay")).json().items.map((e: any) => e.area)).toEqual(["pay"]);
    await lea("PUT", "/pay/rates", RATES);
  });

  it("computes the table and a person's Einsätze from saved Leitung; Marco sees his own without money", async () => {
    expect((await lea("PUT", "/pay/rates", { leiter: 30, hilfsleiter: 20, fahrt: 15 })).statusCode).toBe(200);
    const [m, l] = [await pid("Marco"), await pid("Lea")];
    const [d1, d2, d3] = [ymd(-30), ymd(-23), ymd(-16)];
    const a = await makeTraining(s.db, d1, "17:15", []), b = await makeTraining(s.db, d1, "17:15", []), c = await makeTraining(s.db, d1, "18:30", []);
    await lead(d1, a.groupSessionId, m); await lead(d1, b.groupSessionId, m); await lead(d1, c.groupSessionId, m, "hilfsleiter"); // 17:15 once, 18:30 once
    await lead(d1, b.groupSessionId, l, "hilfsleiter");
    const w = await makeTraining(s.db, d2, "10:00", []);
    await lead(d2, w.groupSessionId, m);
    await s.db.query("INSERT INTO attendance_day (date, kind, duration_min) VALUES ($1, 'Wettkampf', 180)", [d2]);
    await s.db.query("INSERT INTO attendance_driver (date, person_id) VALUES ($1, $2)", [d2, m]);
    const e = await makeTraining(s.db, d3, "17:15", []); // marked «niemand da»: no Einsatz
    await lead(d3, e.groupSessionId, m);
    await s.db.query("INSERT INTO attendance_group (date, group_id, empty) SELECT $1, group_id, true FROM group_session WHERE id = $2", [d3, e.groupSessionId]);

    const range = `from=${ymd(-40)}&to=${ymd(0)}`;
    const pay = (await lea("GET", `/pay?${range}`)).json();
    expect(pay.rates).toEqual(RATES);
    expect(pay.rows).toEqual([
      { person: { id: l, name: "Lea" }, leiter: 0, hilfsleiter: 1, fahrten: 0, total: 20 },
      { person: { id: m, name: "Marco" }, leiter: 2, hilfsleiter: 1, fahrten: 1, total: 2 * 30 + 20 + 15 },
    ]);
    expect(pay.sum).toEqual({ leiter: 2, hilfsleiter: 2, fahrten: 1, total: 115 });
    expect((await lea("GET", `/pay?from=${ymd(-5)}&to=${ymd(-6)}`)).statusCode).toBe(400);
    expect((await lea("GET", `/pay?from=${ymd(-500)}&to=${ymd(0)}`)).statusCode).toBe(400);

    const one = (await lea("GET", `/pay/${m}?${range}`)).json();
    expect(one.counts).toEqual({ leiter: 2, hilfsleiter: 1, fahrten: 1 });
    expect(one.total).toBe(95);
    expect(one.rows.map((r: any) => [r.date, r.kind, r.time, r.function, r.drove, r.groups.length])).toEqual([[d1, "Training", "17:15", "leiter", false, 2], [d1, "Training", "18:30", "hilfsleiter", false, 1], [d2, "Wettkampf", null, "leiter", true, 1]]);
    expect(one.rows[2].durationMin).toBe(180);
    expect((await lea("GET", `/pay/${crypto.randomUUID()}?${range}`)).statusCode).toBe(404);

    const mine = (await marco("GET", `/me/einsaetze?${range}`)).json();
    expect(mine.counts).toEqual(one.counts);
    expect(mine.rows).toEqual(one.rows);
    expect(JSON.stringify(mine)).not.toMatch(/total|rates|CHF/);
    expect((await head("GET", `/me/einsaetze?${range}`)).json().rows).toEqual([]);

    const csv = await lea("GET", `/pay.csv?${range}`);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain(`abrechnung-${ymd(-40)}-${ymd(0)}.csv`);
    expect(csv.body).toContain("Marco;2;30.00;1;20.00;1;15.00;95.00");
  });
});

describe("pay with two people of one first name", () => {
  it("shows the display name in /pay and the full name in both tables of the CSV", async () => {
    const [m, z] = await Promise.all([["Anna", "Meier"], ["Anna", "Zeller"]].map(async ([f, l]) => (await s.db.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ($1, $1, $2, '{coach}', 'Tu') RETURNING id", [f, l])).rows[0].id as string));
    const d = ymd(-70);
    const t = await makeTraining(s.db, d, "17:15", []);
    await lead(d, t.groupSessionId, m);
    await lead(d, t.groupSessionId, z);
    const range = `from=${ymd(-72)}&to=${ymd(-68)}`;
    expect((await lea("GET", `/pay?${range}`)).json().rows.map((r: any) => r.person.name)).toEqual(["Anna M.", "Anna Z."]);
    const lines = (await lea("GET", `/pay.csv?${range}`)).body.split("\r\n");
    expect(lines.filter((l: string) => l.startsWith("Anna Meier;") || l.startsWith("Anna Zeller;"))).toHaveLength(4); // summary and Einsätze, both people
    expect(lines.some((l: string) => /^Anna [MZ]\.;/.test(l))).toBe(false);
  });
});

describe("pay and «nicht erfasst»", () => {
  it("a saved Leitung on a skipped group is an Einsatz, on a «niemand da» group it is not", async () => {
    const [m, d] = [await pid("Marco"), "2020-05-09"];
    const [a, b] = [await makeTraining(s.db, d, "17:15", []), await makeTraining(s.db, d, "18:30", [])];
    await lead(d, a.groupSessionId, m); await lead(d, b.groupSessionId, m);
    await s.db.query("INSERT INTO attendance_group (date, group_id, skipped) SELECT $1, group_id, true FROM group_session WHERE id = $2", [d, a.groupSessionId]);
    await s.db.query("INSERT INTO attendance_group (date, group_id, empty) SELECT $1, group_id, true FROM group_session WHERE id = $2", [d, b.groupSessionId]);
    const pay = (await lea("GET", `/pay?from=${d}&to=${d}`)).json();
    expect(pay.rows.map((r: any) => [r.person.name, r.leiter])).toEqual([["Marco", 1]]);
  });
});

describe("pay per session (ADR 0015 decision 1)", () => {
  /** One group with two planned sessions on `d` (17:00 and 19:00); the Leitung rows are written by the test. */
  const twoSessions = async (d: string) => {
    const t = await makeTraining(s.db, d, "17:00", [], "18:00");
    const x = (await s.db.query("SELECT training_id, facility_id FROM session WHERE id = $1", [t.sessionId])).rows[0];
    const gid = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [t.groupSessionId])).rows[0].group_id as string;
    const s2 = (await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '19:00', '20:00', $3) RETURNING id", [x.training_id, d, x.facility_id])).rows[0].id as string;
    await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [s2, gid]);
    return { gid, s1: t.sessionId, s2 };
  };
  const leadIn = (d: string, sessionId: string | null, gid: string, person: string) => s.db.query("INSERT INTO attendance_leader (date, session_id, group_id, person_id) VALUES ($1, $2, $3, $4)", [d, sessionId, gid, person]);
  const mine = async (d: string) => (await marco("GET", `/me/einsaetze?from=${d}&to=${d}`)).json();

  it("a leader of two sessions of one group at different start times has two Einsätze", async () => {
    const [m, d] = [await pid("Marco"), "2019-09-02"];
    const a = await twoSessions(d);
    await leadIn(d, a.s1, a.gid, m); await leadIn(d, a.s2, a.gid, m);
    const r = await mine(d);
    expect([r.counts.leiter, r.rows.map((x: any) => x.time)]).toEqual([2, ["17:00", "19:00"]]);
  });

  it("v2 /me/einsaetze gives one leaderFunctions item per merged Leitung row; v1 and /pay give none", async () => {
    const [m, d] = [await pid("Marco"), "2019-09-09"];
    const a = await twoSessions(d), b = await twoSessions(d);
    await leadIn(d, a.s1, a.gid, m); await leadIn(d, b.s1, b.gid, m); await leadIn(d, a.s2, a.gid, m);
    const id = async (sessionId: string, gid: string) => (await s.db.query("SELECT id FROM attendance_leader WHERE session_id = $1 AND group_id = $2", [sessionId, gid])).rows[0].id as string;
    const v2 = await as(s.app, "marco", "v2");
    const rows = (await v2("GET", `/me/einsaetze?from=${d}&to=${d}`)).json().rows;
    expect(rows.map((x: any) => x.leaderFunctions.map((f: any) => f.rowId).sort())).toEqual([[await id(a.s1, a.gid), await id(b.s1, b.gid)].sort(), [await id(a.s2, a.gid)]]);
    expect(rows[1].leaderFunctions[0].functionCt).toBeNull();
    expect(JSON.stringify(await mine(d))).not.toContain("leaderFunctions");
    expect((await lea("GET", `/pay/${m}?from=${d}&to=${d}`)).body).not.toContain("leaderFunctions");
  });

  it("a Leitung row of a cancelled session counts as a day row: the group's earliest planned start time", async () => {
    const [m, d] = [await pid("Marco"), "2019-09-03"];
    const a = await twoSessions(d);
    await leadIn(d, a.s1, a.gid, m); await leadIn(d, a.s2, a.gid, m);
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [a.s2]);
    const r = await mine(d);
    expect([r.counts.leiter, r.rows.map((x: any) => x.time)]).toEqual([1, ["17:00"]]);
  });

  it("migrated rows (the earliest planned session) give the same Einsätze as day rows did before", async () => {
    const [m, d] = [await pid("Marco"), "2019-09-04"];
    const a = await twoSessions(d);
    await leadIn(d, null, a.gid, m);
    const before = await mine(d);
    await s.db.query("UPDATE attendance_leader SET session_id = $1 WHERE date = $2", [a.s1, d]);
    expect(await mine(d)).toEqual(before);
    expect(before.rows.map((x: any) => x.time)).toEqual(["17:00"]);
  });
});

describe("v2 feeds by ids", () => {
  it("/pay/leaders returns the Einsatz inputs of the period, only to a club admin", async () => {
    const [m, d] = [await pid("Marco"), ymd(-9)];
    const t = await makeTraining(s.db, d, "17:15", []);
    await lead(d, t.groupSessionId, m, "hilfsleiter");
    await s.db.query("INSERT INTO attendance_driver (date, person_id) VALUES ($1, $2)", [d, m]);
    const range = `from=${d}&to=${d}`, [l2, marco2] = [await as(s.app, "lea", "v2"), await as(s.app, "marco", "v2")];
    expect((await marco2("GET", `/pay/leaders?${range}`)).statusCode).toBe(403);
    expect((await l2("GET", `/pay/leaders?from=${d}&to=${ymd(-10)}`)).statusCode).toBe(400);
    const r = (await l2("GET", `/pay/leaders?${range}`)).json();
    const gid = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [t.groupSessionId])).rows[0].group_id;
    expect(r).toMatchObject({ from: d, to: d, drivers: [{ date: d, personId: m }] });
    expect(r.leaders).toEqual([expect.objectContaining({ date: d, personId: m, groupId: gid, sessionId: null, function: "hilfsleiter", functionCt: null, time: "17:15", kind: "Training" })]);
    expect(JSON.stringify(r)).not.toContain("Marco");
  });

  it("/attendance/period returns the inputs of the AWK and the sheet", async () => {
    const [m, l, d] = [await pid("Marco"), await pid("Lea"), ymd(-8)];
    const t = await makeTraining(s.db, d, "18:00", [], "19:30");
    const gid = (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [t.groupSessionId])).rows[0].group_id;
    await s.db.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)", [d, t.sessionId, m, gid]);
    await s.db.query("INSERT INTO attendance_group (date, session_id, group_id, recorded_at) VALUES ($1, $2, $3, now())", [d, t.sessionId, gid]);
    await s.db.query("INSERT INTO attendance_leader (date, session_id, group_id, person_id, function) VALUES ($1, $2, $3, $4, 'leiter')", [d, t.sessionId, gid, l]);
    const tid = (await s.db.query("SELECT training_id FROM session WHERE id = $1", [t.sessionId])).rows[0].training_id;
    const course = (await s.db.query("INSERT INTO js_course (name, date_from, date_to) VALUES ('K', $1, $1) RETURNING id", [d])).rows[0].id;
    await s.db.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) SELECT $1, $2, extract(isodow FROM date), start_time FROM session WHERE id = $3", [course, tid, t.sessionId]);
    const [l2, marco2] = [await as(s.app, "lea", "v2"), await as(s.app, "marco", "v2")];
    expect((await marco2("GET", `/attendance/period?from=${d}&to=${d}`)).statusCode).toBe(403);
    expect((await l2("GET", `/attendance/period?from=${d}&to=${ymd(-400)}`)).statusCode).toBe(400);
    const r = (await l2("GET", `/attendance/period?from=${d}&to=${d}`)).json();
    expect(r.entries).toEqual([{
      date: d, groupId: gid, sessionId: t.sessionId, trainingId: tid, dayKind: "Training", empty: false, skipped: false, groupSessionId: t.groupSessionId,
      facilityId: expect.any(String), start: "18:00", end: "19:30", plannedMinutes: 90, cancelled: false, courseIds: [course], presentIds: [m], rowId: expect.any(String), presentCt: null,
      leaders: [{ personId: l, rowId: expect.any(String), function: "leiter", functionCt: null }],
    }]);
    expect(r.roster).toEqual(expect.any(Array));
  });
});
