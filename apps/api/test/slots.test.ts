import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, as, makeTraining, setup, ymd } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
afterAll(() => s.close());

const personId = async (u: string) => (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = $1", [u])).rows[0].id;
const holder = async (slot: string) => (await s.db.query("SELECT person_id, origin FROM coach_slot WHERE id = $1", [slot])).rows[0];

describe("board and claim", () => {
  it("lists open slots sorted, without cancelled trainings, and claims one", async () => {
    const marco = await as(s.app, "marco");
    const board = (await marco("GET", "/coach-slots?state=open&from=2026-11-13&to=2026-11-16")).json();
    expect(board.length).toBeGreaterThan(0);
    expect(board[0]).toMatchObject({ slot: { person: null, origin: null }, session: { date: "2026-11-13" }, groupSession: { group: { name: expect.any(String) } } });
    const keys = board.map((e: any) => `${e.session.date} ${e.session.startTime} ${e.groupSession.group.name}`);
    expect(keys).toEqual([...keys].sort());
    expect((await marco("GET", "/coach-slots?state=taken")).statusCode).toBe(400);

    const { groupSessionId, slots } = await makeTraining(s.db, "2030-02-04", "18:00", [null, null]);
    const r = await marco("POST", `/coach-slots/${slots[0]}/claim`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: slots[0], groupSessionId, person: { name: "Marco" }, origin: "claimed" });
    expect((await marco("POST", `/coach-slots/${slots[0]}/claim`)).json().code).toBe("slot_taken");
    // marco now holds a slot that day: the other slot of the same training is refused too
    expect((await marco("POST", `/coach-slots/${slots[1]}/claim`)).json().code).toBe("already_coaching");
  });

  it("refuses already_coaching for overlapping sessions only, and cancelled sessions", async () => {
    const ueli = await as(s.app, "ueli");
    const a = await makeTraining(s.db, "2030-02-05", "18:00", [null]);
    const b = await makeTraining(s.db, "2030-02-05", "19:00", [null]);
    expect((await ueli("POST", `/coach-slots/${a.slots[0]}/claim`)).statusCode).toBe(200);
    expect((await ueli("POST", `/coach-slots/${b.slots[0]}/claim`)).json().code).toBe("already_coaching");

    // same date but not overlapping in time: fine
    const early = await makeTraining(s.db, "2030-02-09", "08:00", [null], "09:00");
    const late = await makeTraining(s.db, "2030-02-09", "10:00", [null], "11:00");
    const adjacent = await makeTraining(s.db, "2030-02-09", "09:00", [null], "10:00");
    expect((await ueli("POST", `/coach-slots/${early.slots[0]}/claim`)).statusCode).toBe(200);
    expect((await ueli("POST", `/coach-slots/${late.slots[0]}/claim`)).statusCode).toBe(200);
    expect((await ueli("POST", `/coach-slots/${adjacent.slots[0]}/claim`)).statusCode).toBe(200); // touching, not overlapping

    const c = await makeTraining(s.db, "2030-02-06", "18:00", [null]);
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [c.sessionId]);
    expect((await ueli("POST", `/coach-slots/${c.slots[0]}/claim`)).json().code).toBe("training_cancelled");
    const board = (await ueli("GET", `/coach-slots?state=open&from=${"2030-02-06"}&to=${"2030-02-06"}`)).json();
    expect(board).toHaveLength(0);
    expect((await ueli("POST", "/coach-slots/00000000-0000-0000-0000-000000000000/claim")).statusCode).toBe(404);
  });

  it("two concurrent claims on one slot: exactly one wins", async () => {
    const { slots } = await makeTraining(s.db, "2030-02-07", "18:00", [null]);
    const [x, y] = await Promise.all([as(s.app, "reto"), as(s.app, "urs")]);
    const res = await Promise.all([x("POST", `/coach-slots/${slots[0]}/claim`), y("POST", `/coach-slots/${slots[0]}/claim`)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(res.find((r) => r.statusCode === 409)!.json().code).toBe("slot_taken");
  });

  it("one person claiming two slots on the same day concurrently: only one succeeds", async () => {
    const a = await makeTraining(s.db, "2030-02-08", "18:00", [null]);
    const b = await makeTraining(s.db, "2030-02-08", "19:00", [null]);
    const julia = await as(s.app, "julia");
    const res = await Promise.all([julia("POST", `/coach-slots/${a.slots[0]}/claim`), julia("POST", `/coach-slots/${b.slots[0]}/claim`)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(res.find((r) => r.statusCode === 409)!.json().code).toBe("already_coaching");
  });
});

describe("board myConflict", () => {
  it("names the caller's overlapping group; touching, other days and other people give null; same group names itself", async () => {
    const day = "2030-03-04";
    const held = await makeTraining(s.db, day, "18:00", ["eva"], "20:00");
    const overlap = await makeTraining(s.db, day, "19:00", [null], "21:00");
    const touching = await makeTraining(s.db, day, "20:00", [null], "21:00");
    const other = await makeTraining(s.db, "2030-03-05", "18:00", [null], "20:00");
    const sameGroup = await s.db.query("INSERT INTO coach_slot (group_session_id) VALUES ($1) RETURNING id", [held.groupSessionId]);
    const gname = async (gs: string) => (await s.db.query("SELECT g.id, g.name FROM group_session x JOIN training_group g ON g.id = x.group_id WHERE x.id = $1", [gs])).rows[0];
    const board = async (u: string) => {
      const list = (await (await as(s.app, u))("GET", `/coach-slots?state=open&from=${day}&to=2030-03-05`)).json();
      return (slot: string) => list.find((e: any) => e.slot.id === slot).myConflict;
    };
    const heidi = await board("eva");
    expect(heidi(overlap.slots[0])).toEqual({ groupSession: { id: held.groupSessionId }, group: await gname(held.groupSessionId) });
    expect(heidi(sameGroup.rows[0].id)).toEqual({ groupSession: { id: held.groupSessionId }, group: await gname(held.groupSessionId) });
    expect(heidi(touching.slots[0])).toBeNull();
    expect(heidi(other.slots[0])).toBeNull();
    expect((await board("ueli"))(overlap.slots[0])).toBeNull();
  });
});

describe("my slots and releasing a regular slot", () => {
  it("state=mine lists the caller's own slots in range, with myConflict null", async () => {
    const mineSlot = await makeTraining(s.db, ymd(5), "18:00", ["eva"]);
    await makeTraining(s.db, ymd(5), "18:00", ["ruth"]);
    await makeTraining(s.db, ymd(300), "18:00", ["eva"]);
    const eva = await as(s.app, "eva");
    const list = (await eva("GET", `/coach-slots?state=mine&from=${ymd(0)}&to=${ymd(60)}`)).json();
    expect(list.map((e: any) => e.slot.id)).toContain(mineSlot.slots[0]);
    expect(list.every((e: any) => e.slot.person.name === "Eva" && e.myConflict === null)).toBe(true);
    expect(list.some((e: any) => e.session.date > ymd(60))).toBe(false);
  });

  it("releasing a regular slot opens it, marks the group session edited, and another coach can claim it", async () => {
    const t = await makeTraining(s.db, ymd(12), "18:00", ["eva"]);
    const eva = await as(s.app, "eva");
    expect((await eva("POST", `/coach-slots/${t.slots[0]}/release`)).statusCode).toBe(200);
    expect((await s.db.query("SELECT edited FROM group_session WHERE id = $1", [t.groupSessionId])).rows[0].edited).toBe(true);
    const open = (await (await as(s.app, "ruth"))("GET", `/coach-slots?state=open&from=${ymd(12)}&to=${ymd(12)}`)).json();
    expect(open.map((e: any) => e.slot.id)).toContain(t.slots[0]);
    expect((await (await as(s.app, "ruth"))("POST", `/coach-slots/${t.slots[0]}/claim`)).statusCode).toBe(200);
    // a claimed slot released again leaves the flag as it was
    const c = await makeTraining(s.db, ymd(13), "18:00", [null]);
    await (await as(s.app, "ruth"))("POST", `/coach-slots/${c.slots[0]}/claim`);
    await (await as(s.app, "ruth"))("POST", `/coach-slots/${c.slots[0]}/release`);
    expect((await s.db.query("SELECT edited FROM group_session WHERE id = $1", [c.groupSessionId])).rows[0].edited).toBe(false);
  });
});

describe("release", () => {
  it("own slot more than 48 h ahead is released; inside 48 h gives too_late; head coach may anyway", async () => {
    const far = await makeTraining(s.db, ymd(10), "18:00", ["eva"]);
    const near = await makeTraining(s.db, ymd(1), "12:00", ["eva", "ruth"]);
    const eva = await as(s.app, "eva");
    const r = await eva("POST", `/coach-slots/${far.slots[0]}/release`);
    expect(r.json()).toEqual({ id: far.slots[0], groupSessionId: far.groupSessionId, person: null, origin: null, until: null });

    const late = await eva("POST", `/coach-slots/${near.slots[0]}/release`);
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("too_late");
    expect((await holder(near.slots[0])).person_id).toBe(await personId("eva"));

    expect((await eva("POST", `/coach-slots/${near.slots[1]}/release`)).json().code).toBe("forbidden"); // ruth's
    const lea = await as(s.app, "lea");
    expect((await lea("POST", `/coach-slots/${near.slots[1]}/release`)).statusCode).toBe(200);
    expect((await holder(near.slots[1])).person_id).toBeNull();
  });

  it("the 48 h limit follows Europe/Zurich local time", async () => {
    // a training starting 47 h from now is too late, one starting 49 h from now is fine, judged in Zurich wall-clock time
    const local = async (h: number) => (await s.db.query("SELECT to_char(now() AT TIME ZONE 'Europe/Zurich' + make_interval(hours => $1), 'YYYY-MM-DD\"T\"HH24:MI') AS t", [h])).rows[0].t.split("T");
    const [d47, t47] = await local(47);
    const [d49, t49] = await local(49);
    const a = await makeTraining(s.db, d47, t47, ["laura"]);
    const b = await makeTraining(s.db, d49, t49, ["tanja"]);
    expect((await (await as(s.app, "laura"))("POST", `/coach-slots/${a.slots[0]}/release`)).json().code).toBe("too_late");
    expect((await (await as(s.app, "tanja"))("POST", `/coach-slots/${b.slots[0]}/release`)).statusCode).toBe(200);
  });
});

describe("assign", () => {
  it("head coach assigns, reassigns and unassigns", async () => {
    const t = await makeTraining(s.db, "2030-02-11", "18:00", [null]);
    const other = await makeTraining(s.db, "2030-02-11", "19:00", [null]);
    const lea = await as(s.app, "lea");
    const ines = await personId("ines");
    const r = await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: ines });
    expect(r.json()).toMatchObject({ person: { id: ines, name: "Ines" }, origin: "assigned" });
    expect((await lea("PUT", `/coach-slots/${other.slots[0]}/assignee`, { personId: ines })).json().code).toBe("already_coaching");
    // re-assigning the same person to the slot they hold is not a conflict
    expect((await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: ines })).statusCode).toBe(200);
    expect((await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: null })).json()).toMatchObject({ person: null, origin: null });
    expect((await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: "nope" })).json().code).toBe("validation");
    expect((await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: "00000000-0000-0000-0000-000000000000" })).statusCode).toBe(404);
  });
});

describe("absences", () => {
  it("kind A releases that day's slots (also inside 48 h) and returns the count; E and delete do not", async () => {
    const d = ymd(1);
    await s.db.query("DELETE FROM session WHERE date = $1", [d]); // no seeded slots on this day
    const a = await makeTraining(s.db, d, "12:00", ["doris"]);
    const b = await makeTraining(s.db, d, "13:00", [null]);
    const doris = await as(s.app, "doris");

    const e = await doris("PUT", `/me/absences/${d}`, { kind: "E" });
    expect(e.json()).toEqual({ date: d, kind: "E", releasedSlots: 0 });
    expect((await holder(a.slots[0])).person_id).toBe(await personId("doris"));

    const r = await doris("PUT", `/me/absences/${d}`, { kind: "A" });
    expect(r.json()).toEqual({ date: d, kind: "A", releasedSlots: 1 });
    expect(await holder(a.slots[0])).toEqual({ person_id: null, origin: null });
    expect(await holder(b.slots[0])).toEqual({ person_id: null, origin: null });

    expect((await doris("GET", `/me/absences?from=${d}&to=${d}`)).json()).toEqual([{ date: d, kind: "A" }]);
    expect((await doris("PUT", `/me/absences/${d}`, { kind: "A" })).json().releasedSlots).toBe(0);
    expect((await doris("DELETE", `/me/absences/${d}`)).statusCode).toBe(204);
    expect((await doris("GET", `/me/absences?from=${d}&to=${d}`)).json()).toEqual([]);
    expect((await doris("PUT", "/me/absences/2026-13-45", { kind: "A" })).json().code).toBe("validation");
    expect((await doris("PUT", `/me/absences/${d}`, { kind: "Z" })).json().code).toBe("validation");
  });
});

describe("leader leaves early", () => {
  it("until is set by head coach or the holder, validated, and cleared when the slot changes hands", async () => {
    const d = ymd(5);
    const t = await makeTraining(s.db, d, "18:00", ["doris", null], "20:00");
    const [doris, lea, marco] = [await as(s.app, "doris"), await as(s.app, "lea"), await as(s.app, "marco")];
    const url = `/coach-slots/${t.slots[0]}/until`;
    expect((await marco("PUT", url, { until: "19:15" })).statusCode).toBe(403);
    expect((await lea("PUT", `/coach-slots/${t.slots[1]}/until`, { until: "19:15" })).json().code).toBe("slot_open");
    for (const bad of ["18:00", "20:00", "21:00", "7:5"]) expect((await doris("PUT", url, { until: bad })).json().code).toBe("validation");
    expect((await doris("PUT", url, { until: "19:15" })).json()).toMatchObject({ id: t.slots[0], until: "19:15", person: { name: "Doris" } });
    expect((await lea("PUT", url, { until: "19:30" })).json().until).toBe("19:30");
    const plan = (await doris("GET", `/plan?from=${d}&to=${d}`)).json();
    expect(plan[0].sessions.flatMap((x: any) => x.groups).flatMap((g: any) => g.slots).find((x: any) => x.id === t.slots[0]).until).toBe("19:30");
    expect((await marco("GET", `/coach-slots?state=open&from=${d}&to=${d}`)).json().every((e: any) => e.slot.until === null)).toBe(true);
    expect((await doris("POST", `/coach-slots/${t.slots[0]}/release`)).json()).toMatchObject({ person: null, until: null });
    // a fresh coach has no seeded sessions, so the claim cannot clash with a regular Monday or Friday
    await addLogin(s.db, { name: "Vertretung", username: "vertretung" });
    const vertretung = await as(s.app, "vertretung");
    expect((await vertretung("POST", `/coach-slots/${t.slots[0]}/claim`)).json().until).toBeNull();
  });
});

describe("availability", () => {
  it("an unanswered date is absent from the list, P is explicit and hidden from old clients, ranges set many dates", async () => {
    const [a, b, c] = [ymd(300), ymd(301), ymd(302)];
    const doris = await as(s.app, "doris");
    expect((await doris("GET", `/me/absences?from=${a}&to=${c}`)).json()).toEqual([]);
    expect((await doris("PUT", `/me/absences/${a}`, { kind: "P" })).json()).toEqual({ date: a, kind: "P", releasedSlots: 0 });
    expect((await doris("GET", `/me/absences?from=${a}&to=${c}`)).json()).toEqual([]);
    expect((await doris("GET", `/me/absences?from=${a}&to=${c}&includePresent=true`)).json()).toEqual([{ date: a, kind: "P" }]);
    const t = await makeTraining(s.db, b, "12:00", ["doris"]);
    expect((await doris("PUT", "/me/absences", { from: a, to: c, kind: "A" })).json()).toEqual({ days: 3, releasedSlots: 1 });
    expect((await s.db.query("SELECT person_id FROM coach_slot WHERE id = $1", [t.slots[0]])).rows[0].person_id).toBeNull();
    expect((await doris("GET", `/me/absences?from=${a}&to=${c}`)).json()).toHaveLength(3);
    // the plan never shows P
    await doris("PUT", `/me/absences/${a}`, { kind: "P" });
    expect(((await doris("GET", `/plan?from=${a}&to=${a}`)).json() as any[]).every((x) => x.absences.every((y: any) => y.kind !== "P"))).toBe(true);
    for (const bad of [{ from: c, to: a, kind: "A" }, { from: a, to: ymd(900), kind: "A" }, { from: a, to: c, kind: "Z" }])
      expect((await doris("PUT", "/me/absences", bad)).json().code).toBe("validation");
    expect((await doris("GET", `/me/absences?from=${a}&to=${ymd(900)}`)).json().code).toBe("validation");
  });
});

describe("head coaches", () => {
  it("lists head coaches with e-mail to coaches only, never anyone else", async () => {
    const marco = await as(s.app, "marco");
    const r = (await marco("GET", "/head-coaches")).json();
    expect(r.map((x: any) => x.name)).toContain("Lea");
    expect(r.find((x: any) => x.name === "Lea").email).toBe("lea@getu.test");
    expect(r.find((x: any) => x.name === "Marco")).toBeUndefined();
    expect(Object.keys(r[0]).sort()).toEqual(["email", "id", "name"]);
    const g = await addLogin(s.db, { name: "Turnerin", username: "turnerin", roles: "{participant}" });
    expect(g.id).toBeTruthy();
    expect((await as(s.app, "turnerin").then((c) => c("GET", "/head-coaches"))).statusCode).toBe(401);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/head-coaches" })).statusCode).toBe(401);
  });
});
