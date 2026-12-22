import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, as, joinGroup, makeTraining, setup, ymd } from "./helpers.js";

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

describe("J+S courses", () => {
  it("only J+S-Coaches use them: everybody else gets 403", async () => {
    expect((await marco("GET", "/js/courses")).statusCode).toBe(403);
    expect((await marco("POST", "/js/courses", body())).statusCode).toBe(403);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/js/courses" })).statusCode).toBe(401);
    // a club admin who lacks the role is refused as well
    await addLogin(s.db, { username: "adm", roles: "{coach,club_admin}" });
    expect((await (await as(s.app, "adm"))("GET", "/js/courses")).statusCode).toBe(403);
  });

  it("creates a course (trimmed number), lists it with its counts and refuses bad input", async () => {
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
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'person.update' AND text LIKE '%J+S-Nummer'")).rows[0].n).toBe(2);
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
    const log = (await s.db.query("SELECT text, detail FROM audit_log WHERE action = 'js.export' ORDER BY at")).rows;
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
