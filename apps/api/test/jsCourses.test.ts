import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { coveredBy } from "../src/jsScope.js";
import { addLogin, addTime, as, joinGroup, makeTraining, setup, ymd } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>, marco: Awaited<ReturnType<typeof as>>, jsOnly: Awaited<ReturnType<typeof as>>;
const pid = async (name: string) => (await s.db.query("SELECT id FROM person WHERE name = $1", [name])).rows[0].id as string;
const D1 = ymd(-6), D2 = ymd(-5), MISSED = ymd(-3);
let ga: string, gb: string, gc: string, noel: string, moritz: string, marcoId: string;
let course: { id: string };

const gidOf = async (x: { groupSessionId: string }) => (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [x.groupSessionId])).rows[0].group_id as string;

beforeAll(async () => {
  s = await setup();
  await addLogin(s.db, { username: "jsc", roles: "{coach,js_coach}" });
  [lea, marco, jsOnly] = [await as(s.app, "lea"), await as(s.app, "marco"), await as(s.app, "jsc")];
  [noel, moritz, marcoId] = await Promise.all(["Noel", "Moritz", "Marco"].map(pid));
  await s.db.query("UPDATE person SET js_number = '1000001' WHERE id = $1", [noel]);
  await s.db.query("UPDATE person SET js_number = '2000001' WHERE id = $1", [marcoId]);
  // A and B are in the course, C is not; Moritz has no number; D1 is Training with Leitung Marco in A; B has no Leitung; D2 is a Wettkampf in A
  const a = await makeTraining(s.db, D1, "18:30", [], "20:00");
  const b = await makeTraining(s.db, D1, "20:30", [], "21:30");
  const c = await makeTraining(s.db, D1, "21:30", [], "22:30");
  const a2 = await makeTraining(s.db, D2, "18:30", [], "20:00");
  const missed = await makeTraining(s.db, MISSED, "18:30", [], "20:00");
  [ga, gb, gc] = [await gidOf(a), await gidOf(b), await gidOf(c)];
  await s.db.query("UPDATE group_session SET group_id = $1 WHERE id = $2", [ga, a2.groupSessionId]); // same group, a second day
  await s.db.query("UPDATE group_session SET group_id = $1 WHERE id = $2", [ga, missed.groupSessionId]);
  // Each training has one time. A's other two sessions are linked to A's time, so they are covered whatever their weekday.
  const ta = await addTime(s.db, a.sessionId);
  await addTime(s.db, b.sessionId);
  await addTime(s.db, c.sessionId);
  await s.db.query("UPDATE session SET training_id = (SELECT training_id FROM session WHERE id = $1), training_time_id = $2 WHERE id = ANY($3)", [a.sessionId, ta, [a2.sessionId, missed.sessionId]]);
  await joinGroup(s.db, noel, ga);
  await joinGroup(s.db, moritz, gb);
  const save = (date: string, kind: string, durationMin: number | null, groups: object[]) => lea("PUT", `/attendance/${date}`, { kind, durationMin, drivers: [], groups });
  expect((await save(D1, "Training", null, [
    { groupId: ga, added: [noel], removed: [], leaders: [marcoId] }, { groupId: gb, added: [moritz], removed: [], leaders: [] }, { groupId: gc, added: [], removed: [], empty: true },
  ])).statusCode).toBe(200);
  expect((await save(D2, "Wettkampf", null, [{ groupId: ga, added: [noel], removed: [], leaders: [marcoId] }])).statusCode).toBe(200);
});
afterAll(() => s.close());

const body = (over: object = {}) => ({ name: "Jugend 2026/27", ndsNumber: " 12345 ", from: ymd(-30), to: ymd(300), groupIds: [ga, gb], ...over });

/** The course of the beforeAll data, with no other course beside it. */
const freshCourse = async () => {
  await s.db.query("DELETE FROM js_course");
  course = (await jsOnly("POST", "/js/courses", body())).json();
};

describe("J+S courses", () => {
  beforeEach(freshCourse);

  it("only J+S-Coaches use them: everybody else gets 403", async () => {
    expect((await marco("GET", "/js/courses")).statusCode).toBe(403);
    expect((await marco("POST", "/js/courses", body())).statusCode).toBe(403);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/js/courses" })).statusCode).toBe(401);
    // a club admin who lacks the role is refused as well
    await addLogin(s.db, { username: "adm", roles: "{coach,club_admin}" });
    expect((await (await as(s.app, "adm"))("GET", "/js/courses")).statusCode).toBe(403);
  });

  it("creates a course (trimmed number), lists it with its counts and refuses bad input", async () => {
    await s.db.query("DELETE FROM js_course");
    const r = await jsOnly("POST", "/js/courses", body());
    expect(r.statusCode).toBe(201);
    course = r.json();
    expect(course).toMatchObject({ name: "Jugend 2026/27", ndsNumber: "12345", archived: false, groupIds: [ga, gb].sort(), people: 3, missingNumbers: 1 });
    expect((await lea("GET", "/js/courses")).json().map((c: any) => c.id)).toEqual([course.id]);
    expect((await lea("GET", "/js/courses?archived=true")).json()).toEqual([]);
    for (const bad of [body({ to: ymd(-40) }), body({ groupIds: ["00000000-0000-0000-0000-000000000000"] }), body({ name: "" })])
      expect((await lea("POST", "/js/courses", bad)).statusCode).toBe(400);
  });

  it("a group belongs to one active course per period; archiving frees it", async () => {
    expect((await lea("POST", "/js/courses", body({ name: "Doppelt", groupIds: [gb, gc] }))).statusCode).toBe(400);
    const later = await lea("POST", "/js/courses", body({ name: "Danach", from: ymd(301), to: ymd(600), groupIds: [gb, gc] }));
    expect(later.statusCode).toBe(201); // no overlap in time
    expect((await lea("PATCH", `/js/courses/${later.json().id}`, { from: ymd(100) })).statusCode).toBe(400);
    expect((await lea("PATCH", `/js/courses/${course.id}`, { archived: true })).json().archived).toBe(true);
    expect((await lea("PATCH", `/js/courses/${later.json().id}`, { from: ymd(100) })).statusCode).toBe(200);
    expect((await lea("PATCH", `/js/courses/${course.id}`, { archived: false })).statusCode).toBe(400); // its group is taken now
    await lea("PATCH", `/js/courses/${later.json().id}`, { archived: true });
    expect((await lea("PATCH", `/js/courses/${course.id}`, { archived: false })).json().archived).toBe(false);
    expect((await lea("GET", "/js/courses?archived=true")).json()).toHaveLength(1);
    expect((await lea("PATCH", "/js/courses/00000000-0000-0000-0000-000000000000", { name: "x" })).statusCode).toBe(404);
  });

  it("lists the people: gymnasts and leaders once, a leader with the groups they lead, with the gaps", async () => {
    await s.db.query("UPDATE person SET coach_function = 'hilfsleiter' WHERE id = $1", [marcoId]);
    const people = (await lea("GET", `/js/courses/${course.id}/people`)).json();
    const by = (n: string) => people.find((p: any) => p.name === n);
    expect(by("Noel")).toMatchObject({ inCourseAs: "gymnast", groups: [{ id: ga }], jsNumber: "1000001" });
    expect(by("Moritz")).toMatchObject({ inCourseAs: "gymnast", jsNumber: null });
    expect(by("Marco")).toMatchObject({ inCourseAs: "hilfsleiter", jsNumber: "2000001" });
    expect(people.filter((p: any) => p.name === "Marco")).toHaveLength(1);
    expect(people.find((p: any) => p.groups.some((g: any) => g.id === gc))).toBeUndefined();
    expect((await lea("GET", `/js/courses/${course.id}/people?from=1999-01-01`)).statusCode).toBe(400);
  });

  it("sets a number inline: validates, is unique, clears, is audited", async () => {
    expect((await jsOnly("PUT", `/js/people/${moritz}/number`, { jsNumber: "12" })).statusCode).toBe(400);
    expect((await jsOnly("PUT", `/js/people/${moritz}/number`, { jsNumber: "1000001" })).json()).toMatchObject({ code: "js_number_taken" });
    expect((await marco("PUT", `/js/people/${moritz}/number`, { jsNumber: "1000002" })).statusCode).toBe(403);
    expect((await jsOnly("PUT", `/js/people/${moritz}/number`, { jsNumber: "1000002" })).json()).toEqual({ personId: moritz, jsNumber: "1000002" });
    expect((await lea("GET", "/js/courses")).json()[0].missingNumbers).toBe(0);
    expect((await lea("GET", "/js/missing-numbers")).json()).toEqual({ personIds: [] });
    await jsOnly("PUT", `/js/people/${moritz}/number`, { jsNumber: null });
    expect((await lea("GET", "/js/missing-numbers")).json()).toEqual({ personIds: [moritz] });
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'person.update' AND detail->'fields' = '[\"jsNumber\"]'")).rows[0].n).toBe(2);
  });

  it("previews: counts per kind, and the warnings for a missing number, no Leitung and a day not recorded", async () => {
    const p = (await lea("GET", `/js/courses/${course.id}/export?from=${D1}&to=${ymd(-1)}`)).json();
    expect(p.counts).toEqual({ days: 1, groups: 2, gymnasts: 2, leaders: 1, trainings: 1, competitions: 1, trainingDays: 0, camps: 0 });
    expect(p.rows).toBe(2); // Training D1: Marco as Leiter/in, Noel; Moritz has no number
    const w = (k: string) => p.warnings.filter((x: any) => x.kind === k);
    expect(w("no_number")).toEqual([{ kind: "no_number", dates: [], groupId: null, groupName: null, people: [{ id: moritz, name: "Moritz" }] }]);
    expect(w("no_leader")).toMatchObject([{ groupId: gb, dates: [D1] }]);
    expect(w("not_recorded")).toMatchObject([{ groupId: ga, dates: [MISSED] }]);
    // restricted to the course's groups: C has a recorded empty day only
    expect((await lea("GET", `/js/courses/${course.id}/export?to=${ymd(-1)}`)).json().counts.groups).toBe(2);
  });

  it("refuses periods outside the course, in the future or reversed", async () => {
    for (const q of [`from=${D2}&to=${D1}`, `from=1999-01-01&to=${D1}`, `from=${D1}&to=${ymd(2)}`, `from=${D1}&to=${ymd(500)}`])
      expect((await lea("GET", `/js/courses/${course.id}/export?${q}`)).statusCode, q).toBe(400);
  });

  it("downloads the NDS file and the sheet for the course's groups, and audits it", async () => {
    const nds = await lea("GET", `/js/courses/${course.id}/export.csv?from=${D1}&to=${ymd(-1)}`);
    expect(nds.statusCode).toBe(200);
    expect(nds.headers["content-disposition"]).toBe(`attachment; filename="nds-awk-jugend-2026-27-${D1}-${ymd(-1)}.csv"`);
    expect(nds.body.startsWith("﻿PERSONENNUMMER;FUNKTION;")).toBe(true);
    const lines = nds.body.split("\r\n").slice(1, -1);
    expect(lines.map((l) => l.split(";").slice(0, 2).join(";"))).toEqual(["2000001;Leiter/in", "1000001;Teilnehmer/in"]);
    const sheet = await lea("GET", `/js/courses/${course.id}/export.csv?format=sheet&from=${D1}&to=${ymd(-1)}`);
    expect(sheet.headers["content-disposition"]).toContain("anwesenheit-jugend-2026-27-");
    const gcName = (await s.db.query("SELECT name FROM training_group WHERE id = $1", [gc])).rows[0].name;
    expect(sheet.body.includes(`;${gcName};`)).toBe(false); // group C is not in the course
    expect((await marco("GET", `/js/courses/${course.id}/export.csv`)).statusCode).toBe(403);
    const log = (await s.db.query("SELECT detail FROM audit_log WHERE action = 'js.export' AND detail->>'courseId' = $1 ORDER BY at", [course.id])).rows;
    expect(log).toHaveLength(2);
    expect(log[0].detail).toMatchObject({ courseId: course.id, format: "nds", lines: 2 });
  });
});

describe("J+S preview per session (ADR 0015 decision 1)", () => {
  const D = "2019-10-07";
  /** A group with two planned sessions on D (17:00 and 19:00). */
  const two = async () => {
    const t = await makeTraining(s.db, D, "17:00", [], "18:00");
    const gid = await gidOf(t);
    const x = (await s.db.query("SELECT training_id, facility_id FROM session WHERE id = $1", [t.sessionId])).rows[0];
    const s2 = (await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '19:00', '20:00', $3) RETURNING id", [x.training_id, D, x.facility_id])).rows[0].id as string;
    await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [s2, gid]);
    await addTime(s.db, t.sessionId);
    await addTime(s.db, s2);
    return { gid, s1: t.sessionId, s2 };
  };
  const record = async (sessionId: string, gid: string, person: string) => {
    await s.db.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)", [D, sessionId, person, gid]);
    await s.db.query("INSERT INTO attendance_group (date, session_id, group_id, recorded_at) VALUES ($1, $2, $3, now())", [D, sessionId, gid]);
  };

  it("misses a group by its v1 session only, once per date, and counts only people of planned sessions", async () => {
    const [recorded, open, cancelled] = [await two(), await two(), await two()];
    await record(recorded.s2, recorded.gid, noel); // only the later session has a record: it is the v1 session
    await record(cancelled.s1, cancelled.gid, moritz);
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [cancelled.s1]);
    const c = (await lea("POST", "/js/courses", body({ name: "Oktober", from: "2019-10-01", to: "2019-10-31", groupIds: [recorded.gid, open.gid, cancelled.gid] }))).json();
    const p = (await lea("GET", `/js/courses/${c.id}/export?from=${D}&to=${D}`)).json();
    const missed = p.warnings.filter((x: any) => x.kind === "not_recorded");
    expect(missed.find((x: any) => x.groupId === open.gid).dates).toEqual([D]);
    expect(p.warnings.some((x: any) => x.kind === "not_recorded" && x.groupId === recorded.gid)).toBe(false);
    expect(p.counts.gymnasts).toBe(1); // Moritz's row is in a cancelled session
    expect([p.counts.days, p.counts.groups, p.counts.trainings]).toEqual([1, 1, 1]); // the cancelled group's record counts for nothing
    expect(p.warnings.filter((x: any) => x.kind === "no_leader").map((x: any) => x.groupId)).toEqual([recorded.gid]);
  });
});

describe("J+S course times (ADR 0015 decisions 2, 3, 5)", () => {
  const P = { from: "2018-01-01", to: "2018-12-31" };
  const MON = "2018-03-05", MON2 = "2018-03-12", WED = "2018-03-14";
  /** A training with one group, one time (Monday, 18:00) and one session on it. */
  const mk = async (date = MON, start = "18:00") => {
    const t = await makeTraining(s.db, date, start, [], "21:00");
    const x = (await s.db.query("SELECT training_id, facility_id FROM session WHERE id = $1", [t.sessionId])).rows[0];
    return { ...t, gid: await gidOf(t), training: x.training_id as string, hall: x.facility_id as string, tt: await addTime(s.db, t.sessionId) };
  };
  const times = async (id: string) => (await s.db.query("SELECT weekday, to_char(start_time, 'HH24:MI') AS start FROM js_course_time WHERE course_id = $1 ORDER BY 1, 2", [id])).rows.map((r) => `${r.weekday} ${r.start}`);
  const covered = async (id: string, sessionId: string) => (await s.db.query(`SELECT ${coveredBy("x", "$1")} AS c FROM session x WHERE x.id = $2`, [id, sessionId])).rows[0].c as boolean;
  const create = async (m: { gid: string }, over: object = {}) => (await lea("POST", "/js/courses", { name: "Z", ...P, groupIds: [m.gid], ...over })).json() as { id: string; groupIds: string[] };
  const session = async (m: { training: string; hall: string }, date: string, start: string, tt: string | null = null) =>
    (await s.db.query("INSERT INTO session (training_id, training_time_id, date, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, '21:00', $5) RETURNING id", [m.training, tt, date, start, m.hall])).rows[0].id as string;

  it("covers a one-off at a covered slot, a moved session and the sessions of a deleted time, and nothing else", async () => {
    const m = await mk();
    const c = await create(m);
    expect(await times(c.id)).toEqual(["1 18:00"]);
    const oneOff = await session(m, MON2, "18:00"), otherStart = await session(m, MON2, "19:00"), moved = await session(m, WED, "19:30", m.tt);
    expect([await covered(c.id, oneOff), await covered(c.id, otherStart), await covered(c.id, moved)]).toEqual([true, false, true]);
    await s.db.query("DELETE FROM training_time WHERE id = $1", [m.tt]); // its sessions keep existing without a time
    expect([await covered(c.id, m.sessionId), await covered(c.id, moved)]).toEqual([true, false]);
    expect(await times(c.id)).toEqual(["1 18:00"]);
    // A session out of the period is never covered.
    expect(await covered(c.id, await session(m, "2019-03-04", "18:00"))).toBe(false);
  });

  it("a course keeps a time that is no longer current; only a changed group list sets the current times again", async () => {
    const m = await mk();
    const c = await create(m);
    await s.db.query("DELETE FROM training_time WHERE id = $1", [m.tt]);
    expect((await lea("PATCH", `/js/courses/${c.id}`, { name: "Neu", groupIds: c.groupIds })).statusCode).toBe(200); // The derived list: the times stay.
    expect(await times(c.id)).toEqual(["1 18:00"]);
    expect((await lea("PATCH", `/js/courses/${c.id}`, { archived: true })).statusCode).toBe(200);
    expect((await lea("PATCH", `/js/courses/${c.id}`, { archived: false, groupIds: [] })).statusCode).toBe(200); // A changed list sets the times again: none are current.
    expect(await times(c.id)).toEqual([]);
  });

  it("a training that is archived has no current time: a course of its group covers nothing", async () => {
    const m = await mk();
    await s.db.query("UPDATE training SET archived = true WHERE id = $1", [m.training]);
    expect(await times((await create(m)).id)).toEqual([]);
  });

  it("another active course with an overlapping period may not cover the same time", async () => {
    const m = await mk();
    await create(m);
    expect((await lea("POST", "/js/courses", { name: "Doppelt", ...P, groupIds: [m.gid] })).statusCode).toBe(400);
    expect(await lea("POST", "/js/courses", { name: "Später", from: "2019-01-01", to: "2019-12-31", groupIds: [m.gid] })).toMatchObject({ statusCode: 201 });
  });

  it("a training time patched to new values moves the course rows; not while another time keeps the old values; and merges onto values the course has", async () => {
    const m = await mk();
    const c = await create(m);
    const patch = (id: string, startTime: string) => lea("PATCH", `/training-times/${id}`, { startTime });
    expect((await patch(m.tt, "19:00")).statusCode).toBe(200);
    expect(await times(c.id)).toEqual(["1 19:00"]);
    // a second time with the same values (older data; the API now refuses one): moving one leaves the course alone
    const second = (await s.db.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) VALUES ($1, 1, '19:00', '21:00', $2) RETURNING id", [m.training, m.hall])).rows[0].id as string;
    expect((await patch(m.tt, "20:00")).statusCode).toBe(200);
    expect(await times(c.id)).toEqual(["1 19:00"]);
    // the other time moves from 19:00 to 20:00, which the course has as well: the 19:00 row goes and no second 20:00 row appears
    await s.db.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) VALUES ($1, $2, 1, '20:00')", [c.id, m.training]);
    await s.db.query("UPDATE training_time SET start_time = '18:00' WHERE id = $1", [m.tt]);
    expect((await patch(second, "20:00")).statusCode).toBe(200);
    expect(await times(c.id)).toEqual(["1 20:00"]);
  });

  it("writes the place as ORT in the course's NDS file, else the facility name", async () => {
    await freshCourse();
    const ort = async () => (await lea("GET", `/js/courses/${course.id}/export.csv?from=${D1}&to=${ymd(-1)}`)).body.split("\r\n").slice(1, -1).map((l) => l.split(";")[6]);
    expect(await ort()).toEqual(["H", "H"]);
    await s.db.query("UPDATE js_course SET place = 'Rüti' WHERE id = $1", [course.id]);
    expect(await ort()).toEqual(["Rüti", "Rüti"]);
    expect((await lea("GET", "/js/courses")).json()[0]).not.toHaveProperty("place"); // v1 shows no place
    await s.db.query("UPDATE js_course SET place = NULL WHERE id = $1", [course.id]);
  });

  it("a saved Leitung gets the function in the active course covering the session, else the person's own", async () => {
    const [d1, d2] = [ymd(-2), ymd(-1)];
    const m = await mk(d1, "18:00"), other = await mk(d2, "18:00");
    const c = await create(m, { from: ymd(-30), to: ymd(-1) });
    await s.db.query("UPDATE person SET coach_function = 'leiter' WHERE id = $1", [marcoId]);
    await s.db.query("INSERT INTO js_course_function (course_id, person_id, function) VALUES ($1, $2, 'hilfsleiter')", [c.id, marcoId]);
    const save = (date: string, gid: string) => lea("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: gid, added: [noel], removed: [], leaders: [marcoId] }] });
    expect((await save(d1, m.gid)).statusCode).toBe(200);
    expect((await save(d2, other.gid)).statusCode).toBe(200);
    const fn = async (gid: string) => (await s.db.query("SELECT function FROM attendance_leader WHERE group_id = $1", [gid])).rows.map((r) => r.function);
    expect([await fn(m.gid), await fn(other.gid)]).toEqual([["hilfsleiter"], ["leiter"]]);
    expect((await lea("GET", `/js/courses/${c.id}/people`)).json().find((p: any) => p.name === "Marco")).toMatchObject({ inCourseAs: "hilfsleiter" });
    // an archived course gives no function, and a saved Leitung keeps the one it was saved with
    await lea("PATCH", `/js/courses/${c.id}`, { archived: true });
    await s.db.query("DELETE FROM attendance_leader WHERE group_id = $1", [m.gid]);
    expect((await save(d1, m.gid)).statusCode).toBe(200);
    expect(await fn(m.gid)).toEqual(["leiter"]);
  });

  it("a training time patched onto a time another overlapping active course covers is refused and nothing moves", async () => {
    const m = await mk();
    const mkCourse = async (name: string, start: string) => {
      const id = (await s.db.query("INSERT INTO js_course (name, date_from, date_to) VALUES ($1, $2, $3) RETURNING id", [name, P.from, P.to])).rows[0].id as string;
      await s.db.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) VALUES ($1, $2, 1, $3)", [id, m.training, start]);
      return id;
    };
    const [a, b] = [await mkCourse("A", "18:00"), await mkCourse("B", "19:00")];
    expect((await lea("PATCH", `/training-times/${m.tt}`, { startTime: "19:00" })).statusCode).toBe(400);
    expect([await times(a), await times(b), (await s.db.query("SELECT to_char(start_time, 'HH24:MI') AS t FROM training_time WHERE id = $1", [m.tt])).rows[0].t]).toEqual([["1 18:00"], ["1 19:00"], "18:00"]);
  });

  it("lists a regular coach only at a covered time", async () => {
    const m = await mk();
    const c = await create(m);
    const other = (await s.db.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) VALUES ($1, 2, '18:00', '19:00', $2) RETURNING id", [m.training, m.hall])).rows[0].id as string;
    const joel = await pid("Joel");
    await s.db.query("INSERT INTO regular_coach (group_id, training_time_id, person_id) VALUES ($1, $2, $3)", [m.gid, other, joel]);
    const names = async () => (await lea("GET", `/js/courses/${c.id}/people`)).json().map((p: any) => p.name);
    expect(await names()).not.toContain("Joel");
    await s.db.query("INSERT INTO regular_coach (group_id, training_time_id, person_id) VALUES ($1, $2, $3)", [m.gid, m.tt, joel]);
    expect(await names()).toContain("Joel");
  });

  it("a patch that moves no course row passes on a training with an older clash", async () => {
    const m = await mk();
    for (const name of ["A", "B"]) {
      const id = (await s.db.query("INSERT INTO js_course (name, date_from, date_to) VALUES ($1, $2, $3) RETURNING id", [name, P.from, P.to])).rows[0].id as string;
      await s.db.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) VALUES ($1, $2, 1, '18:00')", [id, m.training]); // The widening of migration 043 leaves such a pair.
    }
    expect((await lea("PATCH", `/training-times/${m.tt}`, { endTime: "20:00" })).statusCode).toBe(200);
  });
});

describe("J+S courses on v2 (ADR 0015 decisions 2, 3, 5, 6)", () => {
  const P = { from: "2017-01-01", to: "2017-12-31" };
  const MON = "2017-03-06", MON2 = "2017-03-13";
  let v2: Awaited<ReturnType<typeof as>>, marco2: Awaited<ReturnType<typeof as>>;
  beforeAll(async () => { [v2, marco2] = [await as(s.app, "lea", "v2"), await as(s.app, "marco", "v2")]; });
  /** A training with one group, one time (Monday 18:00) and a session on it. */
  const mk = async (date = MON) => {
    const t = await makeTraining(s.db, date, "18:00", [], "21:00");
    const x = (await s.db.query("SELECT training_id, facility_id FROM session WHERE id = $1", [t.sessionId])).rows[0];
    return { ...t, gid: await gidOf(t), training: x.training_id as string, hall: x.facility_id as string, tt: await addTime(s.db, t.sessionId) };
  };
  const time = (m: { training: string }, startTime = "18:00", weekday = 1) => ({ trainingId: m.training, weekday, startTime });
  const create = async (times: object[], over: object = {}) => v2("POST", "/js/courses", { name: "V2", ...P, times, ...over });

  it("takes and shows times and the place, hides groupIds, and trims or clears the place", async () => {
    const m = await mk();
    const r = await create([time(m), time(m)], { place: "  Rüti " });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ place: "Rüti", times: [time(m)], people: expect.any(Number) });
    expect(r.json()).not.toHaveProperty("groupIds");
    const id = r.json().id as string;
    expect((await v2("PATCH", `/js/courses/${id}`, { place: null })).json()).not.toHaveProperty("place");
    expect((await v2("PATCH", `/js/courses/${id}`, { place: "Wald", name: "Neu" })).json()).toMatchObject({ place: "Wald", name: "Neu", times: [time(m)] });
    expect((await lea("GET", "/js/courses")).json().find((c: any) => c.id === id)).toMatchObject({ groupIds: [m.gid] }); // v1 derives the groups
  });

  it("a time the course adds must be a current training time; kept times pass, archiving checks none, and another active course may not cover it", async () => {
    const m = await mk(), other = await mk();
    expect((await create([time(m, "19:00")])).statusCode).toBe(400); // no such time
    await s.db.query("UPDATE training SET archived = true WHERE id = $1", [other.training]);
    expect((await create([time(other)])).statusCode).toBe(400); // a time of an archived training is not current
    const c = (await create([time(m)])).json();
    expect((await create([time(m)], { name: "Doppelt" })).statusCode).toBe(400);
    await s.db.query("DELETE FROM training_time WHERE id = $1", [m.tt]);
    expect((await v2("PATCH", `/js/courses/${c.id}`, { times: [time(m)], name: "Gleich" })).statusCode).toBe(200); // kept, though no longer current
    expect((await v2("PATCH", `/js/courses/${c.id}`, { times: [time(m), time(m, "20:00")] })).statusCode).toBe(400);
    expect((await v2("PATCH", `/js/courses/${c.id}`, { times: [time(m), time(m, "20:00")], archived: true })).statusCode).toBe(200);
    expect((await v2("PATCH", `/js/courses/${c.id}`, { times: [] })).json().times).toEqual([]);
  });

  it("sets and resets the function of a person: an entry equal to their own is none; members show it on v2 only; audited", async () => {
    const m = await mk(), c = (await create([time(m)])).json();
    await s.db.query("UPDATE person SET coach_function = 'leiter' WHERE id = $1", [marcoId]);
    await s.db.query("INSERT INTO attendance_leader (date, session_id, group_id, person_id, function) VALUES ($1, $2, $3, $4, 'leiter')", [MON, m.sessionId, m.gid, marcoId]);
    const fn = (path = "") => `/js/courses/${c.id}/functions/${marcoId}${path}`;
    const member = async (call: typeof v2) => (await call("GET", `/js/courses/${c.id}/people`)).json().find((p: any) => p.personId === marcoId);
    expect((await v2("PUT", fn(), { function: "hilfsleiter" })).statusCode).toBe(204);
    expect(await member(v2)).toMatchObject({ inCourseAs: "hilfsleiter", courseFunction: "hilfsleiter" });
    expect(await member(lea)).not.toHaveProperty("courseFunction");
    expect((await v2("PUT", fn(), { function: "leiter" })).statusCode).toBe(204); // the own function
    expect(await member(v2)).not.toHaveProperty("courseFunction");
    expect((await v2("PUT", fn(), { function: "hilfsleiter" })).statusCode).toBe(204);
    expect((await v2("DELETE", fn())).statusCode).toBe(204);
    expect((await v2("DELETE", fn())).statusCode).toBe(204);
    expect((await v2("PUT", fn(), { function: "chef" })).statusCode).toBe(400);
    expect((await v2("PUT", `/js/courses/${c.id}/functions/${c.id}`, { function: "leiter" })).statusCode).toBe(404);
    expect((await marco("PUT", fn(), { function: "leiter" })).statusCode).toBe(404); // v1 has no such route
    const audited = (await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'js.course.function' AND detail->>'courseId' = $1", [c.id])).rows[0].n;
    expect(audited).toBe(4); // set, set to own (removes), set, delete; the second delete changed nothing
  });

  it("attendance lists the course functions covering the session; a prefilled leader takes the course function over their own (v2 only)", async () => {
    const m = await mk(), c = (await create([time(m)])).json();
    await s.db.query("UPDATE person SET coach_function = 'leiter' WHERE id = $1", [marcoId]);
    await s.db.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, 'regular')", [m.groupSessionId, marcoId]);
    const day = async (call: typeof v2) => (await call("GET", `/attendance?date=${MON}`)).json().groups.find((g: any) => g.group.id === m.gid);
    expect((await day(v2)).courseFunctions).toEqual([]);
    expect((await day(v2)).leaders[0].function).toBe("leiter");
    expect((await v2("PUT", `/js/courses/${c.id}/functions/${marcoId}`, { function: "hilfsleiter" })).statusCode).toBe(204);
    const row = (await s.db.query("SELECT id FROM js_course_function WHERE course_id = $1", [c.id])).rows[0].id;
    const g = await day(v2);
    expect(g.courseFunctions).toEqual([{ personId: marcoId, rowId: row, function: "hilfsleiter", functionCt: null }]);
    expect(g).toMatchObject({ leadersPrefilled: true, leaders: [{ id: marcoId, function: "hilfsleiter" }] });
    const old = await day(lea);
    expect(old).not.toHaveProperty("courseFunctions");
    expect(old.leaders[0].function).toBe("leiter");
    expect((await v2("GET", "/js/missing-numbers")).statusCode).toBe(404);
  });

  it("the period of a course is audited as js.export; an unknown course is 404 and nothing is written", async () => {
    const m = await mk(), c = (await create([time(m)])).json();
    const q = (id?: string) => `/attendance/period?from=${MON}&to=${MON2}${id ? `&courseId=${id}` : ""}`;
    const n = async () => (await s.db.query("SELECT detail FROM audit_log WHERE action = 'js.export' AND detail->>'courseId' = $1", [c.id])).rows.map((r) => r.detail);
    expect((await v2("GET", q())).statusCode).toBe(200);
    expect(await n()).toEqual([]);
    expect((await v2("GET", q(c.id))).statusCode).toBe(200);
    expect(await n()).toEqual([{ courseId: c.id, from: MON, to: MON2, lines: expect.any(Number) }]);
    expect((await v2("GET", q("00000000-0000-4000-8000-000000000000"))).statusCode).toBe(404);
    expect((await marco2("GET", q(c.id))).statusCode).toBe(403);
  });

  it("the function routes need the J+S role: 403 for others, 401 without a session", async () => {
    const m = await mk(), c = (await create([time(m)])).json();
    const path = `/js/courses/${c.id}/functions/${marcoId}`;
    const marco2 = await as(s.app, "marco", "v2");
    expect([(await marco2("PUT", path, { function: "leiter" })).statusCode, (await marco2("DELETE", path)).statusCode]).toEqual([403, 403]);
    for (const method of ["PUT", "DELETE"] as const) expect((await s.app.inject({ method, url: `/api/v2${path}`, payload: method === "PUT" ? { function: "leiter" } : undefined })).statusCode).toBe(401);
  });

  it("refuses the NDS file of a course without a place (409 js_place_missing) on v2, not the sheet; v1 writes the facility name", async () => {
    const m = await mk(), c = (await create([time(m)], { to: "2017-06-30" })).json();
    const csv = (call: typeof v2, q = "") => call("GET", `/js/courses/${c.id}/export.csv?from=2017-03-01&to=2017-03-31${q}`);
    const r = await csv(v2);
    expect([r.statusCode, r.json().code]).toEqual([409, "js_place_missing"]);
    expect((await csv(v2, "&format=sheet")).statusCode).toBe(200);
    expect((await csv(lea)).statusCode).toBe(200);
    await v2("PATCH", `/js/courses/${c.id}`, { place: "Rüti" });
    expect((await csv(v2)).statusCode).toBe(200);
  });

  it("counts planned sessions no active course covers, only of trainings a course has covered", async () => {
    const m = await mk();
    await mk(MON2); // another training, never covered
    const c = (await create([time(m)])).json();
    const count = async (id: string) => (await v2("GET", `/js/courses/${id}/export?from=2017-03-01&to=2017-03-31`)).json().uncoveredSessions as number;
    expect(await count(c.id)).toBe(0);
    await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '19:00', '21:00', $3)", [m.training, MON2, m.hall]);
    expect(await count(c.id)).toBe(1); // `never` has a planned session too, but no course ever covered its training
    await v2("PATCH", `/js/courses/${c.id}`, { archived: true });
    expect(await count(c.id)).toBe(2); // an archived course covers nothing, its training still counts as covered
    expect((await lea("GET", `/js/courses/${c.id}/export?from=2017-03-01&to=2017-03-31`)).json()).not.toHaveProperty("uncoveredSessions");
  });
});
