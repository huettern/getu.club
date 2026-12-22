import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gaps } from "../src/attendance.js";
import { withClub } from "../src/db.js";
import { processReminders, setPushTransport } from "../src/reminders.js";
import { as, makeTraining, setup, ymd } from "./helpers.js";

// Attendance per session (ADR 0015 decision 1 and 6): v1 sees one session per group and date. Every date is fixed and far from the others, the clock is injected.
let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>;
const at = (iso: string) => new Date(iso);
const gym = async (n: number) => (await s.db.query("SELECT p.id FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived ORDER BY p.name OFFSET $1 LIMIT 1", [n])).rows[0].id as string;
const put = (call: typeof marco, date: string, groups: object[]) => call("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups });
const add = (call: typeof marco, date: string, groupId: string, ...people: string[]) => put(call, date, [{ groupId, added: people, removed: [] }]);
const view = async (date: string, groupId: string) => (await marco("GET", `/attendance?date=${date}`)).json().groups.find((g: any) => g.group.id === groupId);
const presentIn = (g: any) => g.members.filter((m: any) => m.present).map((m: any) => m.id);
/** The session id and person of every attendance row of a date and group. */
const rowsOf = async (date: string, groupId: string) => (await s.db.query("SELECT session_id, person_id FROM attendance WHERE date = $1 AND group_id = $2 ORDER BY session_id NULLS FIRST, person_id", [date, groupId])).rows as { session_id: string | null; person_id: string }[];
const gidOf = async (sessionId: string) => (await s.db.query("SELECT group_id FROM group_session WHERE session_id = $1", [sessionId])).rows[0].group_id as string;
const cancel = (sessionId: string) => s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [sessionId]);

/** One group with two planned sessions on `date`: [start, end] each. */
async function twoSessions(date: string, a: [string, string], b: [string, string]) {
  const t = await makeTraining(s.db, date, a[0], [null], a[1]);
  const gid = await gidOf(t.sessionId);
  const x = (await s.db.query("SELECT training_id, facility_id FROM session WHERE id = $1", [t.sessionId])).rows[0];
  const s2 = (await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, $5) RETURNING id", [x.training_id, date, b[0], b[1], x.facility_id])).rows[0].id as string;
  const gs2 = (await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2) RETURNING id", [s2, gid])).rows[0].id as string;
  return { gid, s1: t.sessionId, gs1: t.groupSessionId, s2, gs2 };
}
const record = async (date: string, sessionId: string, gid: string, person: string) => {
  await s.db.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)", [date, sessionId, person, gid]);
  await s.db.query("INSERT INTO attendance_group (date, session_id, group_id, recorded_at) VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING", [date, sessionId, gid]);
};

beforeAll(async () => {
  s = await setup();
  [marco, lea] = [await as(s.app, "marco"), await as(s.app, "lea")];
});
afterAll(() => {
  setPushTransport(null);
  return s.close();
});

describe("the v1 session", () => {
  it("display equals write target: the later session when only it has rows, else the earlier", async () => {
    const D = "2019-01-07", E = "2019-01-08";
    const [p0, p1] = [await gym(0), await gym(1)];
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await record(D, a.s2, a.gid, p0);
    const shown = await view(D, a.gid);
    expect([shown.startTime, presentIn(shown)]).toEqual(["19:00", [p0]]);
    expect((await add(marco, D, a.gid, p1)).statusCode).toBe(200);
    expect((await rowsOf(D, a.gid)).map((r) => [r.session_id, r.person_id])).toEqual([[a.s2, p0], [a.s2, p1]].sort((x, y) => x[1].localeCompare(y[1])));

    const b = await twoSessions(E, ["17:00", "18:00"], ["19:00", "20:00"]);
    expect((await view(E, b.gid)).startTime).toBe("17:00");
    expect((await add(marco, E, b.gid, p0)).statusCode).toBe(200);
    expect(await rowsOf(E, b.gid)).toEqual([{ session_id: b.s1, person_id: p0 }]);
  });

  it("gaps follow it: v1 Tasks, the push reminder and the calendar report a group by its v1 session only, once per date", async () => {
    const D = "2019-02-04", now = at("2019-02-04T21:00:00+01:00");
    const p0 = await gym(0);
    const [laterOnly, none, earlierOnly] = [await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]), await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]), await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"])];
    await record(D, laterOnly.s2, laterOnly.gid, p0);
    await record(D, earlierOnly.s1, earlierOnly.gid, p0);
    const open = await withClub(s.appDb, s.clubId, async (q) => (await gaps(q, now)).filter((g) => g.date === D).map((g) => g.group.id));
    expect(open).toEqual([none.gid]);
    const day = (await marco("GET", `/attendance/calendar?from=${D}&to=${D}`)).json().days[0];
    expect(day).toMatchObject({ planned: 3, open: 1, recorded: 2 });

    const sent: { body: string }[] = [];
    setPushTransport(async (m) => { sent.push(m); return "ok"; });
    const leaId = (await s.db.query("SELECT id FROM person WHERE name = 'Lea'")).rows[0].id;
    await s.db.query("INSERT INTO person_pref (person_id, notify_attendance, notify_hour, notify_every, notify_open_slots) VALUES ($1, true, 20, 1, false)", [leaId]);
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'dev-s', 'android')", [leaId]);
    await processReminders(s.appDb, now, () => {});
    expect(sent.map((m) => m.body)).toEqual(["1 Anwesenheit offen"]);
    setPushTransport(null);
  });

  it("a session cancelled after recording, with no other planned session: v1 still shows the rows, the export leaves them out", async () => {
    const D = "2019-03-04", p0 = await gym(0);
    await s.db.query("UPDATE person SET js_number = '1000002' WHERE id = $1", [p0]);
    const t = await makeTraining(s.db, D, "18:00", [null], "19:00");
    const gid = await gidOf(t.sessionId);
    await add(marco, D, gid, p0);
    const lines = async () => ((await lea("GET", `/attendance/export?format=nds&from=${D}&to=${D}`)).body as string).split("\r\n").filter((l) => l.includes("04.03.2019"));
    expect(await lines()).toHaveLength(1);
    await cancel(t.sessionId);
    expect(presentIn(await view(D, gid))).toEqual([p0]);
    expect(await lines()).toEqual([]);
  });

  it("the earliest session recorded and then cancelled while a later one is planned: v1 shows the later one, an add elsewhere leaves the cancelled rows alone", async () => {
    const D = "2019-04-01", p0 = await gym(0);
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await add(marco, D, a.gid, p0);
    expect(await rowsOf(D, a.gid)).toEqual([{ session_id: a.s1, person_id: p0 }]);
    await cancel(a.s1);
    const shown = await view(D, a.gid);
    expect([shown.startTime, presentIn(shown)]).toEqual(["19:00", []]);
    expect((await add(marco, D, a.gid, p0)).statusCode).toBe(200);
    expect(await rowsOf(D, a.gid)).toEqual([{ session_id: a.s1, person_id: p0 }, { session_id: a.s2, person_id: p0 }].sort((x, y) => x.session_id!.localeCompare(y.session_id!)));
  });

  it("a session created on a date with day rows, and one un-cancelled: the day rows stay and v1 shows the session", async () => {
    const D = "2019-05-06", p0 = await gym(0);
    const t = (await s.db.query("INSERT INTO training (name, pos) VALUES ('Tag', 0) RETURNING id")).rows[0].id;
    const gid = (await s.db.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'Tagesgruppe', 'x', 1, 0) RETURNING id", [t])).rows[0].id as string;
    const h = (await s.db.query("INSERT INTO facility (name) VALUES ('H') ON CONFLICT (club_id, name) DO UPDATE SET name = 'H' RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [D, p0, gid]);
    await s.db.query("INSERT INTO attendance_group (date, group_id, recorded_at) VALUES ($1, $2, now())", [D, gid]);
    expect(presentIn(await view(D, gid))).toEqual([p0]);
    // created cancelled: still no planned session, the day rows show
    const x = (await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id, status) VALUES ($1, $2, '18:00', '19:00', $3, 'cancelled') RETURNING id", [t, D, h])).rows[0].id;
    await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [x, gid]);
    expect(presentIn(await view(D, gid))).toEqual([p0]);
    // un-cancelled: v1 shows the session, the day rows stay in the table
    await s.db.query("UPDATE session SET status = 'planned' WHERE id = $1", [x]);
    const shown = await view(D, gid);
    expect([shown.startTime, presentIn(shown), shown.recordedAt]).toEqual(["18:00", [], null]);
    expect(await rowsOf(D, gid)).toEqual([{ session_id: null, person_id: p0 }]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM attendance_group WHERE date = $1 AND session_id IS NULL", [D])).rows[0].n).toBe(1);
    // a v1 add goes to the session, not to the day rows
    await add(marco, D, gid, await gym(1));
    expect((await rowsOf(D, gid)).map((r) => r.session_id)).toEqual([null, x]);
  });

  it("v1 Tasks list one entry per date and group, even with two sessions", async () => {
    const D = "2019-08-05";
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    const open = await withClub(s.appDb, s.clubId, async (q) => (await gaps(q, at("2019-08-05T21:00:00+02:00"))).filter((g) => g.date === D));
    expect(open.map((g) => g.group.id)).toEqual([a.gid]);
  });
});

describe("the move rule and the save lock", () => {
  it("a person added at 20:00 who is present at 18:30 in another group stays in both; added to an overlapping session they move", async () => {
    const D = "2019-06-03", p0 = await gym(0);
    const A = await makeTraining(s.db, D, "18:30", [null], "20:00"), B = await makeTraining(s.db, D, "20:00", [null], "21:30"), C = await makeTraining(s.db, D, "19:00", [null], "20:30");
    const [a, b, c] = [await gidOf(A.sessionId), await gidOf(B.sessionId), await gidOf(C.sessionId)];
    await add(marco, D, a, p0);
    await add(marco, D, b, p0);
    expect([(await rowsOf(D, a)).length, (await rowsOf(D, b)).length]).toEqual([1, 1]);
    const r = await add(marco, D, c, p0);
    expect(r.json().log.some((l: any) => l.text.includes(": +1 (") && l.text.includes(" von "))).toBe(true);
    expect([(await rowsOf(D, a)).length, (await rowsOf(D, b)).length, (await rowsOf(D, c)).length]).toEqual([0, 0, 1]);
    // a day row of another group goes when the person is added to a session
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [D, p0, a]);
    await add(marco, D, b, p0);
    expect([(await rowsOf(D, a)).length, (await rowsOf(D, b)).length, (await rowsOf(D, c)).length]).toEqual([0, 1, 0]); // B overlaps C, so C and the day row of A lose them
  });

  it("two saves of one date in parallel merge", async () => {
    const D = "2019-06-17", [p0, p1] = [await gym(0), await gym(1)];
    const a = await makeTraining(s.db, D, "18:00", [null], "19:00");
    const gid = await gidOf(a.sessionId);
    const [r0, r1] = await Promise.all([add(marco, D, gid, p0), add(lea, D, gid, p1)]);
    expect([r0.statusCode, r1.statusCode]).toEqual([200, 200]);
    expect(presentIn(await view(D, gid)).sort()).toEqual([p0, p1].sort());
  });
});

describe("exports per session", () => {
  const exp = async (format: string, D: string) => ((await lea("GET", `/attendance/export?format=${format}&from=${D}&to=${D}`)).body as string).split("\r\n").filter(Boolean).slice(1);
  const withNumber = async (n: number, js: string) => { const id = await gym(n); await s.db.query("UPDATE person SET js_number = $2 WHERE id = $1", [id, js]); return id; };
  const flag = (D: string, sessionId: string, gid: string, f: "empty" | "skipped") => s.db.query(`INSERT INTO attendance_group (date, session_id, group_id, ${f}, recorded_at) VALUES ($1, $2, $3, true, now())`, [D, sessionId, gid]);

  it("two recorded sessions of one group are two AWK activities and two sheet blocks", async () => {
    const D = "2019-11-04", p0 = await withNumber(0, "1000003");
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await record(D, a.s1, a.gid, p0);
    await record(D, a.s2, a.gid, p0);
    expect((await exp("nds", D)).map((l) => l.split(";").slice(0, 5).join(";"))).toEqual(["1000003;Teilnehmer/in;04.11.2019;Training;17:00", "1000003;Teilnehmer/in;04.11.2019;Training;19:00"]);
    expect((await exp("sheet", D)).map((l) => l.split(";").filter((_, i) => [2, 7, 10].includes(i)).join(";"))).toEqual(["17:00;Turner:in;anwesend", "19:00;Turner:in;anwesend"]);
  });

  it("empty and skipped are per session", async () => {
    const [D, E] = ["2019-11-11", "2019-11-18"], p0 = await withNumber(0, "1000003");
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await flag(D, a.s1, a.gid, "empty");
    await record(D, a.s2, a.gid, p0);
    expect((await exp("nds", D)).map((l) => l.split(";")[4])).toEqual(["19:00"]);
    expect((await exp("sheet", D)).map((l) => l.split(";").filter((_, i) => [2, 10].includes(i)).join(";"))).toEqual(["17:00;kein Training", "19:00;anwesend"]);
    const b = await twoSessions(E, ["17:00", "18:00"], ["19:00", "20:00"]);
    await flag(E, b.s1, b.gid, "skipped");
    await record(E, b.s2, b.gid, p0);
    expect((await exp("nds", E)).map((l) => l.split(";")[4])).toEqual(["19:00"]);
    expect((await exp("sheet", E)).map((l) => l.split(";").filter((_, i) => [2, 10].includes(i)).join(";"))).toEqual(["17:00;nicht erfasst", "19:00;anwesend"]);
  });

  it("a member present in a touching session of another group has no «abwesend» line in their own group", async () => {
    const D = "2019-11-25", [p0, p1] = [await gym(0), await gym(1)];
    const A = await makeTraining(s.db, D, "18:00", [null], "19:00"), B = await makeTraining(s.db, D, "19:00", [null], "20:00");
    const [a, b] = [await gidOf(A.sessionId), await gidOf(B.sessionId)];
    await s.db.query("DELETE FROM participation WHERE person_id = $1", [p0]);
    await s.db.query("INSERT INTO participation (club_id, person_id, group_id) SELECT club_id, id, $2 FROM person WHERE id = $1", [p0, a]);
    await record(D, A.sessionId, a, p1);
    await record(D, B.sessionId, b, p0);
    const rows = (await exp("sheet", D)).map((l) => l.split(";"));
    expect(rows.filter((r) => r[10] === "abwesend")).toEqual([]);
  });
});

describe("v1 writes", () => {
  it("with no planned session a remove deletes only the day rows; rows of a cancelled session and its Leitung stay", async () => {
    const D = "2019-12-02", [p0, p1] = [await gym(0), await gym(1)];
    const t = await makeTraining(s.db, D, "18:00", [null], "19:00");
    const gid = await gidOf(t.sessionId);
    await record(D, t.sessionId, gid, p0);
    await s.db.query("INSERT INTO attendance_leader (date, session_id, group_id, person_id) VALUES ($1, $2, $3, $4)", [D, t.sessionId, gid, p1]);
    await cancel(t.sessionId);
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [D, p1, gid]); // a day row
    const r = await put(marco, D, [{ groupId: gid, added: [], removed: [p0, p1], leaders: [] }]);
    expect(r.statusCode).toBe(200);
    expect(await rowsOf(D, gid)).toEqual([{ session_id: t.sessionId, person_id: p0 }]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM attendance_leader WHERE date = $1", [D])).rows[0].n).toBe(1);
  });

  it("an add against a row of a cancelled group session in the same session is a logged move, not a silent one", async () => {
    const D = "2019-12-09", p0 = await gym(0);
    const t = await makeTraining(s.db, D, "18:00", [null], "19:00");
    const a = await gidOf(t.sessionId);
    const b = (await s.db.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) SELECT training_id, 'Zweite', 'x', 1, 1 FROM session WHERE id = $1 RETURNING id", [t.sessionId])).rows[0].id as string;
    await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [t.sessionId, b]);
    await record(D, t.sessionId, a, p0);
    await s.db.query("UPDATE group_session SET status = 'cancelled' WHERE session_id = $1 AND group_id = $2", [t.sessionId, a]);
    const r = await add(marco, D, b, p0);
    expect(r.statusCode).toBe(200);
    expect(await rowsOf(D, a)).toEqual([]);
    expect(await rowsOf(D, b)).toEqual([{ session_id: t.sessionId, person_id: p0 }]);
    expect(r.json().log.some((l: any) => l.text.includes(" nach "))).toBe(true);
  });

  it("added to a group with no planned session that date, a person leaves their planned session and keeps a cancelled-session row", async () => {
    const D = "2019-12-23", p0 = await gym(0);
    const A = await makeTraining(s.db, D, "18:00", [null], "19:00"), C = await makeTraining(s.db, D, "17:00", [null], "18:00"), B = await makeTraining(s.db, D, "20:00", [null], "21:00");
    const [a, b, c] = [await gidOf(A.sessionId), await gidOf(B.sessionId), await gidOf(C.sessionId)];
    await record(D, A.sessionId, a, p0);
    await record(D, C.sessionId, c, p0);
    await cancel(C.sessionId);
    await cancel(B.sessionId); // b has no planned session: the add goes to its day rows
    expect((await add(marco, D, b, p0)).statusCode).toBe(200);
    expect(await rowsOf(D, a)).toEqual([]);
    expect(await rowsOf(D, c)).toEqual([{ session_id: C.sessionId, person_id: p0 }]);
    expect(await rowsOf(D, b)).toEqual([{ session_id: null, person_id: p0 }]);
  });

  it("a session created planned on a date with day rows leaves the day rows and v1 does not show them", async () => {
    const D = "2019-12-16", p0 = await gym(0);
    const t = (await s.db.query("INSERT INTO training (name, pos) VALUES ('Tag2', 0) RETURNING id")).rows[0].id;
    const gid = (await s.db.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'Tagesgruppe2', 'x', 1, 0) RETURNING id", [t])).rows[0].id as string;
    const h = (await s.db.query("INSERT INTO facility (name) VALUES ('H') ON CONFLICT (club_id, name) DO UPDATE SET name = 'H' RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [D, p0, gid]);
    const x = (await s.db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '18:00', '19:00', $3) RETURNING id", [t, D, h])).rows[0].id;
    await s.db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [x, gid]);
    expect(presentIn(await view(D, gid))).toEqual([]);
    expect(await rowsOf(D, gid)).toEqual([{ session_id: null, person_id: p0 }]);
  });
});

describe("perSession on v2 (ADR 0015 decision 6, amendment)", () => {
  let m2: Awaited<ReturnType<typeof as>>, l1: Awaited<ReturnType<typeof as>>;
  beforeAll(async () => {
    m2 = await as(s.app, "marco", "v2");
    l1 = await as(s.app, "lea", "v1");
  });
  const day = async (date: string, per: boolean) => (await m2("GET", `/attendance?date=${date}${per ? "&perSession=true" : ""}`)).json().groups as any[];
  const entries = async (date: string, gid: string, per = true) => (await day(date, per)).filter((g) => g.group.id === gid);
  const save = (date: string, groups: object[], per = true) => m2("PUT", `/attendance/${date}${per ? "?perSession=true" : ""}`, { kind: "Training", durationMin: null, drivers: [], groups });

  it("lists one entry per planned session; without it the v1 projection plus the session id as information; v1 shows neither", async () => {
    const D = "2019-09-02", p0 = await gym(0);
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await record(D, a.s2, a.gid, p0);
    expect((await entries(D, a.gid)).map((g) => [g.sessionId, g.startTime, g.readOnly, presentIn(g)])).toEqual([[a.s1, "17:00", false, []], [a.s2, "19:00", false, [p0]]]);
    expect((await entries(D, a.gid, false)).map((g) => [g.sessionId, g.startTime, g.readOnly])).toEqual([[a.s2, "19:00", false]]);
    expect(await view(D, a.gid)).not.toHaveProperty("sessionId");
    const v1 = async (q: string) => (await l1("GET", `/attendance?date=${D}${q}`)).json();
    expect(await v1("&perSession=true")).toEqual(await v1("")); // v1 ignores the parameter and keeps the projection
  });

  it("saves to the named session; a person present at 17:00 and 19:00 is in both; the same session twice, a foreign or cancelled session and a sessionId without perSession are 400", async () => {
    const D = "2019-09-09", [p0, p1] = [await gym(0), await gym(1)];
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    const other = await twoSessions(D, ["21:00", "22:00"], ["22:30", "23:00"]);
    expect((await save(D, [{ groupId: a.gid, sessionId: a.s1, added: [p0], removed: [] }, { groupId: a.gid, sessionId: a.s2, added: [p0, p1], removed: [] }])).statusCode).toBe(200);
    expect(await rowsOf(D, a.gid)).toEqual([{ session_id: a.s1, person_id: p0 }, { session_id: a.s2, person_id: p0 }, { session_id: a.s2, person_id: p1 }].sort((x, y) => String(x.session_id).localeCompare(String(y.session_id)) || x.person_id.localeCompare(y.person_id)));
    const bad = async (g: object, per = true) => (await save(D, [g], per)).statusCode;
    expect(await bad({ groupId: a.gid, sessionId: a.s1, added: [], removed: [] }, false)).toBe(400); // without perSession
    expect(await bad({ groupId: a.gid, sessionId: other.s1, added: [], removed: [] })).toBe(400); // another group's session
    expect(await bad({ groupId: a.gid, added: [], removed: [] })).toBe(400); // day rows beside a planned session
    expect((await save(D, [{ groupId: a.gid, sessionId: a.s1, added: [], removed: [] }, { groupId: a.gid, sessionId: a.s1, added: [], removed: [] }])).statusCode).toBe(400);
    await cancel(a.s1);
    expect(await bad({ groupId: a.gid, sessionId: a.s1, added: [], removed: [] })).toBe(400);
    expect(await bad({ groupId: a.gid, added: [], removed: [] }, false)).toBe(200); // the v1 projection still writes (to the later planned session)
  });

  it("lists a cancelled session with rows and a day entry beside a planned session as readOnly, and a day entry for every group when nothing is planned", async () => {
    const D = "2019-09-16", E = "2019-09-23", p0 = await gym(0);
    const a = await twoSessions(D, ["17:00", "18:00"], ["19:00", "20:00"]);
    await record(D, a.s1, a.gid, p0);
    await cancel(a.s1);
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [D, (await gym(1)), a.gid]);
    expect((await entries(D, a.gid)).map((g) => [g.sessionId, g.startTime, g.readOnly])).toEqual([[a.s2, "19:00", false], [a.s1, "17:00", true], [null, null, true]].sort((x, y) => (x[1] === null ? 1 : y[1] === null ? -1 : String(x[1]).localeCompare(String(y[1])))));
    const none = await day(E, true);
    expect(none.length).toBeGreaterThan(0);
    expect(none.every((g) => g.sessionId === null && g.readOnly === false)).toBe(true);
    expect((await save(E, [{ groupId: none[0].group.id, added: [p0], removed: [] }])).statusCode).toBe(200);
    expect((await entries(E, none[0].group.id)).map((g) => presentIn(g))).toEqual([[p0]]);
  });

  it("Tasks and the calendar count per session with it, per group without; Tasks carry the session and its start time on v2 only", async () => {
    const now = at("2019-10-07T21:00:00+02:00"), D2 = "2019-10-07";
    const a = await twoSessions(D2, ["17:00", "18:00"], ["19:00", "20:00"]);
    const per = await withClub(s.appDb, s.clubId, async (q) => (await gaps(q, now, null, null, { v2: true, perSession: true })).filter((g) => g.date === D2));
    expect(per.map((g) => [g.sessionId, g.startTime])).toEqual([[a.s1, "17:00"], [a.s2, "19:00"]]);
    const plain = await withClub(s.appDb, s.clubId, async (q) => (await gaps(q, now, null, null, { v2: true })).filter((g) => g.date === D2));
    expect(plain.map((g) => [g.sessionId, g.startTime])).toEqual([[a.s1, "17:00"]]);
    expect(await withClub(s.appDb, s.clubId, async (q) => (await gaps(q, now)).filter((g) => g.date === D2).map((g) => Object.keys(g)))).toEqual([["date", "group", "training", "mine"]]);
    await record(D2, a.s2, a.gid, await gym(0));
    const cal = async (q: string) => (await m2("GET", `/attendance/calendar?from=${D2}&to=${D2}${q}`)).json().days[0];
    expect(await cal("&perSession=true")).toMatchObject({ open: 1, recorded: 1 });
    expect(await cal("")).toMatchObject({ open: 0, recorded: 1 });
    const T = ymd(-3), b = await twoSessions(T, ["17:00", "18:00"], ["19:00", "20:00"]);
    const tasks = async (q: string) => ((await m2("GET", `/me/tasks${q}`)).json().attendance as any[]).filter((g) => g.group.id === b.gid).map((g) => [g.sessionId, g.startTime]);
    expect([await tasks("?perSession=true"), await tasks("")]).toEqual([[[b.s1, "17:00"], [b.s2, "19:00"]], [[b.s1, "17:00"]]]);
  });
});
