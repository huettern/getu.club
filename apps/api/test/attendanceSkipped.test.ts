import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { catchUpStart, gaps } from "../src/attendance.js";
import { withClub } from "../src/db.js";
import { as, makeTraining, setup } from "./helpers.js";

// «Nicht erfasst» (ADR 0016 decision 4) and the catch-up list (decision 5). Every date is fixed, the clock is injected.
let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>, marco2: Awaited<ReturnType<typeof as>>, marco1: Awaited<ReturnType<typeof as>>;
const at = (iso: string) => new Date(iso);
const put = (call: typeof marco, date: string, groups: object[]) => call("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups });
const gym = async (n = 0) => (await s.db.query("SELECT p.id FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived ORDER BY p.name OFFSET $1 LIMIT 1", [n])).rows[0].id as string;
const marcoId = async () => (await s.db.query("SELECT id FROM person WHERE name = 'Marco'")).rows[0].id as string;
/** A planned group on `date` of its own, with its name. */
const group = async (date: string, start = "18:00") => {
  const t = await makeTraining(s.db, date, start, [null]);
  const id = (await s.db.query("SELECT group_id FROM group_session WHERE session_id = $1", [t.sessionId])).rows[0].group_id as string;
  return { id, name: (await s.db.query("SELECT name FROM training_group WHERE id = $1", [id])).rows[0].name as string, groupSessionId: t.groupSessionId };
};
const row = async (date: string, id: string) => (await s.db.query("SELECT empty, skipped FROM attendance_group WHERE date = $1 AND group_id = $2", [date, id])).rows[0] as { empty: boolean; skipped: boolean } | undefined;
const view = async (call: typeof marco, date: string, id: string) => (await call("GET", `/attendance?date=${date}`)).json().groups.find((g: any) => g.group.id === id);
const open = (date: string, now: string) => withClub(s.appDb, s.clubId, async (q) => (await gaps(q, at(now))).filter((g) => g.date === date).map((g) => g.group.id));

beforeAll(async () => {
  s = await setup();
  [marco, lea] = [await as(s.app, "marco"), await as(s.app, "lea")];
  [marco1, marco2] = [marco, await as(s.app, "marco", "v2")];
});
afterAll(() => s.close());

describe("skipped on save", () => {
  const D = "2020-05-05";

  it("needs nobody present and cannot go with empty", async () => {
    const a = await group(D);
    expect((await put(marco2, D, [{ groupId: a.id, added: [await gym()], removed: [], skipped: true }])).statusCode).toBe(400);
    expect((await put(marco2, D, [{ groupId: a.id, added: [], removed: [], skipped: true, empty: true }])).statusCode).toBe(400);
    expect(await row(D, a.id)).toBeUndefined();
  });

  it("v1 refuses the field, as before", async () => {
    const a = await group(D, "20:00");
    expect((await put(marco1, D, [{ groupId: a.id, added: [], removed: [], skipped: true }])).statusCode).toBe(400);
    expect(await row(D, a.id)).toBeUndefined();
  });

  it("records, logs, leaves gaps and the open count, and shows on v1 as recorded with nobody", async () => {
    const a = await group(D, "19:00");
    const before = (await marco2("GET", `/attendance/calendar?from=${D}&to=${D}`)).json().days[0];
    const r = await put(marco2, D, [{ groupId: a.id, added: [], removed: [], skipped: true, leaders: [await marcoId()] }]);
    expect(r.statusCode).toBe(200);
    const day = r.json();
    expect(day.groups.find((g: any) => g.group.id === a.id)).toMatchObject({ skipped: true, empty: false, recordedBy: { name: "Marco" }, leaders: [{ name: "Marco" }] });
    expect(day.log[0]).toMatchObject({ text: `Marco · ${a.name}: nicht erfasst, Leitung Marco`, skipped: true, empty: false });
    expect(await open(D, "2020-05-06T12:00:00+02:00")).not.toContain(a.id);
    const after = (await marco2("GET", `/attendance/calendar?from=${D}&to=${D}`)).json().days[0];
    expect([after.open, after.recorded]).toEqual([before.open - 1, before.recorded + 1]);
    const v1 = await view(marco1, D, a.id);
    expect(v1).toMatchObject({ empty: false, recordedBy: { name: "Marco" } });
    expect(v1).not.toHaveProperty("skipped");
    expect((await marco1("GET", `/attendance?date=${D}`)).json().log[0]).not.toHaveProperty("skipped");
  });

  it("is cleared by names, empty: true and skipped: false, and kept by everything else", async () => {
    const D2 = "2020-05-06";
    const [a, b, c, e] = [await group(D2, "10:00"), await group(D2, "11:00"), await group(D2, "12:00"), await group(D2, "13:00")];
    expect((await put(marco2, D2, [a, b, c, e].map((g) => ({ groupId: g.id, added: [], removed: [], skipped: true })))).statusCode).toBe(200);
    const skipped = async (g: { id: string }) => (await view(marco2, D2, g.id)).skipped;
    expect(await Promise.all([a, b, c, e].map(skipped))).toEqual([true, true, true, true]);

    // saving group A, with names, keeps B, C and E skipped; A is cleared by the names
    expect((await put(marco2, D2, [{ groupId: a.id, added: [await gym()], removed: [] }])).statusCode).toBe(200);
    expect(await Promise.all([a, b, c, e].map(skipped))).toEqual([false, true, true, true]);
    // a Leitung-only save, empty: false and a save without the flag keep it
    await put(marco2, D2, [{ groupId: b.id, added: [], removed: [], leaders: [await marcoId()] }]);
    await put(marco2, D2, [{ groupId: b.id, added: [], removed: [], empty: false }]);
    await put(marco2, D2, [{ groupId: b.id, added: [], removed: [] }]);
    expect(await row(D2, b.id)).toMatchObject({ skipped: true, empty: false });
    // empty: true clears it
    await put(marco2, D2, [{ groupId: c.id, added: [], removed: [], empty: true }]);
    expect(await row(D2, c.id)).toEqual({ skipped: false, empty: true });
    // skipped: false clears it and the group is open again
    const r = await put(marco2, D2, [{ groupId: e.id, added: [], removed: [], skipped: false }]);
    expect(r.json().log[0].text).toBe(`Marco · ${e.name}: Erfassung aufgehoben`);
    expect(await row(D2, e.id)).toBeUndefined();
    expect(await open(D2, "2020-05-07T12:00:00+02:00")).toEqual([e.id]);
  });

  it("the trigger clears skipped whenever empty is set", async () => {
    const a = await group("2020-05-07"), b = await group("2020-05-07");
    await s.db.query("INSERT INTO attendance_group (date, group_id, empty, skipped) VALUES ('2020-05-07', $1, true, true)", [a.id]);
    expect((await row("2020-05-07", a.id))!.skipped).toBe(false);
    await s.db.query("INSERT INTO attendance_group (date, group_id, skipped) VALUES ('2020-05-07', $1, true)", [b.id]);
    await s.db.query("UPDATE attendance_group SET empty = true WHERE date = '2020-05-07' AND group_id = $1", [b.id]);
    expect(await row("2020-05-07", b.id)).toEqual({ empty: true, skipped: false });
  });
});

describe("skipped in the day, the AWK file, the sheet, the J+S preview", () => {
  const D = "2020-05-08";
  const exp = async (format: string) => (await lea("GET", `/attendance/export?format=${format}&from=${D}&to=${D}`)).body;
  let skippedGroup: Awaited<ReturnType<typeof group>>, oldWay: Awaited<ReturnType<typeof group>>;
  beforeAll(async () => {
    await s.db.query("UPDATE person SET js_number = '2000001' WHERE name = 'Marco'");
    await s.db.query("UPDATE person SET js_number = '1000001' WHERE id = $1", [await gym()]);
    [skippedGroup, oldWay] = [await group(D, "10:00"), await group(D, "11:00")];
    expect((await put(marco2, D, [{ groupId: skippedGroup.id, added: [], removed: [], skipped: true, leaders: [await marcoId()] }])).statusCode).toBe(200);
    // a row written the previous way: names added, the flag left set
    await s.db.query("INSERT INTO attendance_group (date, session_id, group_id, skipped, recorded_by, recorded_at) SELECT $1, session_id, group_id, true, $3, now() FROM group_session WHERE id = $2", [D, oldWay.groupSessionId, await marcoId()]);
    await s.db.query("INSERT INTO attendance (date, session_id, person_id, group_id) SELECT $1, session_id, $2, group_id FROM group_session WHERE id = $3", [D, await gym(), oldWay.groupSessionId]);
  });

  it("names beat the flag in the day view", async () => {
    expect(await view(marco2, D, oldWay.id)).toMatchObject({ skipped: false, empty: false });
    expect(await view(marco2, D, skippedGroup.id)).toMatchObject({ skipped: true });
  });

  it("the AWK file leaves the skipped group out and keeps the group with names", async () => {
    const lines = (await exp("nds")).split("\r\n");
    expect(lines.filter((l) => l.includes(";10:00;"))).toEqual([]);
    expect(lines.filter((l) => l.includes(";11:00;")).map((l) => l.split(";").slice(0, 2).join(";"))).toEqual(["1000001;Teilnehmer/in"]);
  });

  it("the sheet shows «nicht erfasst» with the saved Leitung, and the group with names as recorded", async () => {
    const rows = (await exp("sheet")).split("\r\n").map((l) => l.split(";"));
    const of = (g: { name: string }) => rows.filter((r) => r[5] === g.name).map((r) => [r[7], r[10]]);
    expect(of(skippedGroup)).toEqual([["Leiter:in", "anwesend"], ["", "nicht erfasst"]]);
    expect(of(oldWay)).toEqual([["Turner:in", "anwesend"]]);
  });

  it("the J+S preview keeps it in not_recorded and out of the recorded counts", async () => {
    const [c] = (await s.db.query("INSERT INTO js_course (name, date_from, date_to) VALUES ('K', '2020-05-01', '2020-05-31') RETURNING id")).rows;
    await s.db.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) SELECT DISTINCT $1::uuid, x.training_id, extract(isodow FROM x.date)::int, x.start_time FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE gs.group_id = ANY($2)", [c.id, [skippedGroup.id, oldWay.id]]);
    const p = (await lea("GET", `/js/courses/${c.id}/export?from=${D}&to=${D}`)).json();
    expect(p.counts.groups).toBe(1);
    expect(p.warnings.filter((w: any) => w.kind === "not_recorded")).toMatchObject([{ groupId: skippedGroup.id, dates: [D] }]);
  });
});

describe("catch-up list", () => {
  const course = (from: string, to: string, archived = false) => s.db.query("INSERT INTO js_course (name, date_from, date_to, archived) VALUES ('K', $1, $2, $3)", [from, to, archived]);
  const start = (now: string) => withClub(s.appDb, s.clubId, (q) => catchUpStart(q, at(now)));
  const NOW = "2021-03-10T12:00:00+01:00";
  const clean = () => s.db.query("DELETE FROM js_course_time; DELETE FROM js_course; DELETE FROM setting WHERE key = 'season'");
  beforeEach(clean);
  afterAll(clean);

  it("falls back to the season start, also a changed setting", async () => {
    expect(await start(NOW)).toBe("2020-08-01");
    expect(await start("2021-09-10T12:00:00+02:00")).toBe("2021-08-01");
    await s.db.query("INSERT INTO setting (key, value) VALUES ('season', '{\"startMonth\":1,\"startDay\":15}')");
    expect(await start(NOW)).toBe("2021-01-15");
    await s.db.query("DELETE FROM setting WHERE key = 'season'");
  });

  it("takes the earliest start of the active courses that contain today, ignoring archived, ended and future ones", async () => {
    await course("2020-09-01", "2021-06-30", true); // archived
    await course("2020-09-01", "2021-03-09"); // ended yesterday
    await course("2021-03-11", "2021-06-30"); // starts tomorrow
    expect(await start(NOW)).toBe("2020-08-01");
    await course("2021-02-01", "2021-06-30");
    await course("2021-01-04", "2021-03-10"); // ends today: still current
    expect(await start(NOW)).toBe("2021-01-04");
  });

  it("never goes back further than 400 days", async () => {
    await course("2019-01-01", "2021-12-31");
    expect(await start(NOW)).toBe("2020-02-04");
  });

  it("lists gaps from the start, and 14 days without it", async () => {
    await clean();
    await course("2021-01-04", "2021-06-30");
    const [old, recent] = [await group("2021-01-05"), await group("2021-03-05")];
    const run = (from: string | null) => withClub(s.appDb, s.clubId, async (q) => (await gaps(q, at(NOW), null, from)).map((g) => g.group.id).filter((i) => [old.id, recent.id].includes(i)));
    expect(await run(null)).toEqual([recent.id]);
    expect(await run(await start(NOW))).toEqual([recent.id, old.id]);
    expect(await run("2021-01-06")).toEqual([recent.id]);
  });

  it("is a v2 route for every coach, with catchUp; v1 keeps head coaches", async () => {
    expect((await marco1("GET", "/me/tasks")).statusCode).toBe(403);
    expect((await marco2("GET", "/me/tasks")).statusCode).toBe(200);
    expect((await marco2("GET", "/me/tasks?catchUp=true")).json()).toMatchObject({ count: expect.any(Number), attendance: expect.any(Array) });
    expect((await marco2("GET", "/me/tasks?catchUp=maybe")).statusCode).toBe(400);
    expect((await lea("GET", "/me/tasks?catchUp=true")).statusCode).toBe(200);
  });
});
