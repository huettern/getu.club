import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { as, makeTraining, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const edited = async (table: "session" | "group_session", id: string) => (await s.db.query(`SELECT edited FROM ${table} WHERE id = $1`, [id])).rows[0].edited;

describe("GET /plan", () => {
  it("has the contract shape and ordering", async () => {
    const marco = await as(s.app, "marco");
    const days = (await marco("GET", "/plan?from=2026-11-09&to=2026-11-15")).json();
    expect(days.map((d: any) => d.date)).toEqual(["2026-11-09", "2026-11-13"]);
    const d = days[1];
    expect(Object.keys(d).sort()).toEqual(["absences", "calendar", "clashes", "date", "sessions"]);
    // by start time, then training position; Ti Jugend 1 meets earlier on Fridays
    expect(d.sessions.map((x: any) => x.training.name)).toEqual(["Turnerinnen Jugend 1", "Turner Jugend", "Aktive", "Turnerinnen Jugend 2"]);
    expect(d.sessions.map((x: any) => x.groups.map((g: any) => g.group.name))).toEqual([["Ti 1"], ["Tu 1", "Tu 2", "Tu 3"], ["Tu/Ti"], ["Ti 2", "Ti 3", "Ti 4"]]);
    expect(d.sessions[0]).toMatchObject({ date: "2026-11-13", startTime: "17:15", endTime: "18:45", hall: { name: "Turnhalle" }, status: "planned" });
    expect(d.sessions.map((x: any) => x.training.color)).toEqual(["plum", "petrol", "slate", "plum"]);
    expect(d.sessions[1]).toMatchObject({ startTime: "18:00", endTime: "20:00" });
    expect(d.sessions[1].groups[0]).toMatchObject({ disciplines: ["Sp", "Ba", "Re"], status: "planned", group: { name: "Tu 1", level: "Rookies - K1" } });
    expect(Object.keys(d.sessions[1].groups[0].slots[0]).sort()).toEqual(["groupSessionId", "id", "origin", "person", "until"]);
    expect(d.clashes).toEqual([]);
    expect(d.absences.every((a: any) => a.person.name && ["A", "E"].includes(a.kind))).toBe(true);
  });

  it("limits the range, lists calendar days and works for any logged-in person", async () => {
    const lea = await as(s.app, "lea");
    expect((await lea("GET", "/plan?from=2026-01-01&to=2026-03-04")).statusCode).toBe(200); // 62 days
    expect((await lea("GET", "/plan?from=2026-01-01&to=2026-03-05")).json()).toMatchObject({ status: 400, code: "validation" });
    expect((await lea("GET", "/plan?from=2026-01-01&to=nonsense")).statusCode).toBe(400);
    const created = await lea("POST", "/calendar", { from: "2031-05-01", to: "2031-05-02", label: "Ausflug" });
    expect(created.statusCode).toBe(201);
    const days = (await lea("GET", "/plan?from=2031-04-30&to=2031-05-03")).json();
    expect(days).toMatchObject([{ date: "2031-05-01", calendar: [{ label: "Ausflug", noTraining: false }], sessions: [] }, { date: "2031-05-02" }]);
    expect((await as(s.app, "marco").then((a) => a("GET", "/plan?from=2031-05-01&to=2031-05-01"))).statusCode).toBe(200);
  });
});

describe("occurrence edits", () => {
  const friday = async () => {
    const lea = await as(s.app, "lea");
    const x = (await lea("GET", "/plan?from=2026-11-20&to=2026-11-20")).json()[0].sessions.find((x: any) => x.training.name === "Turner Jugend");
    return { lea, x, g: x.groups[0] };
  };

  it("patches a session and sets edited", async () => {
    const { lea, x } = await friday();
    expect(await edited("session", x.id)).toBe(false);
    const halle2 = (await lea("POST", "/halls", { name: "Halle 2" })).json().id;
    const p = await lea("PATCH", `/sessions/${x.id}`, { startTime: "17:30", hallId: halle2, status: "cancelled" });
    expect(p.json()).toMatchObject({ startTime: "17:30", endTime: "20:00", hall: { id: halle2, name: "Halle 2" }, status: "cancelled", groups: expect.any(Array) });
    expect(await edited("session", x.id)).toBe(true);
    expect((await lea("PATCH", `/sessions/${x.id}`, { startTime: "21:00" })).json().code).toBe("validation"); // after end
    expect((await lea("PATCH", `/sessions/${x.id}`, { nope: 1 })).json().code).toBe("validation");
    expect((await lea("PATCH", "/sessions/00000000-0000-0000-0000-000000000000", {})).statusCode).toBe(404);
  });

  it("patches a group session, adds and removes slots, each setting edited", async () => {
    const { lea, g } = await friday();
    expect(await edited("group_session", g.id)).toBe(false);
    const p = await lea("PATCH", `/group-sessions/${g.id}`, { disciplines: ["Re", "Ba"], status: "cancelled" });
    expect(p.json()).toMatchObject({ id: g.id, disciplines: ["Re", "Ba"], status: "cancelled" });
    expect(p.json().sessionId).toBeUndefined();
    expect((await lea("PATCH", `/group-sessions/${g.id}`, { disciplines: ["Xx"] })).json().code).toBe("validation");

    const added = await lea("POST", `/group-sessions/${g.id}/slots`);
    expect(added.statusCode).toBe(201);
    expect(added.json().slots).toHaveLength(g.slots.length + 1);
    const open = added.json().slots.find((x: any) => x.person === null);
    expect((await lea("DELETE", `/coach-slots/${open.id}`)).statusCode).toBe(204);
    expect((await lea("DELETE", `/coach-slots/${open.id}`)).statusCode).toBe(404);
    const filled = added.json().slots.find((x: any) => x.person);
    if (filled) expect((await lea("DELETE", `/coach-slots/${filled.id}`)).json().code).toBe("slot_taken");
    expect((await lea("POST", "/group-sessions/00000000-0000-0000-0000-000000000000/slots")).statusCode).toBe(404);
  });

  it("adds a slot with a client id once, and takes a v2 request without a body", async () => {
    const lea = await as(s.app, "lea", "v2"), id = randomUUID();
    const { groupSessionId: a } = await makeTraining(s.db, "2030-04-05", "18:00", [null]);
    const { groupSessionId: b } = await makeTraining(s.db, "2030-04-12", "18:00", [null]);
    const post = (gs: string, body?: object) => lea("POST", `/group-sessions/${gs}/slots`, body);
    const first = await post(a, { id });
    expect(first.statusCode, first.body).toBe(201);
    expect((await post(a, { id })).json()).toEqual(first.json());
    expect(first.json().slots).toHaveLength(2);
    expect((await post(b, { id })).json()).toMatchObject({ status: 409, code: "id_taken" });
    expect((await post(a)).json().slots).toHaveLength(3);
    expect((await post(a, { nope: 1 })).statusCode).toBe(400);
  });

  it("assigning sets edited, a coach claiming or releasing does not", async () => {
    const lea = await as(s.app, "lea");
    const marco = await as(s.app, "marco");
    const { groupSessionId, slots } = await makeTraining(s.db, "2030-03-01", "18:00", [null]);
    expect((await marco("POST", `/coach-slots/${slots[0]}/claim`)).statusCode).toBe(200);
    expect(await edited("group_session", groupSessionId)).toBe(false);
    expect((await marco("POST", `/coach-slots/${slots[0]}/release`)).statusCode).toBe(200);
    expect(await edited("group_session", groupSessionId)).toBe(false);
    const urs = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'urs'")).rows[0].id;
    expect((await lea("PUT", `/coach-slots/${slots[0]}/assignee`, { personId: urs })).statusCode).toBe(200);
    expect(await edited("group_session", groupSessionId)).toBe(true);
  });

  it("creates a one-off session with open slots for the training's groups", async () => {
    const lea = await as(s.app, "lea");
    const t = (await lea("GET", "/trainings")).json().find((x: any) => x.name === "Turnerinnen Jugend 2");
    const aussen = (await lea("POST", "/halls", { name: "Aussen" })).json().id;
    const r = await lea("POST", "/sessions", { trainingId: t.id, date: "2031-06-02", startTime: "10:00", endTime: "12:00", hallId: aussen });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ date: "2031-06-02", hall: { id: aussen, name: "Aussen" }, training: { name: "Turnerinnen Jugend 2", color: "plum" } });
    expect(r.json().groups.map((g: any) => [g.group.name, g.slots.map((x: any) => x.person)])).toEqual([["Ti 2", [null]], ["Ti 3", [null]], ["Ti 4", [null]]]);
    expect(await edited("session", r.json().id)).toBe(true);
    expect((await s.db.query("SELECT training_time_id FROM session WHERE id = $1", [r.json().id])).rows[0].training_time_id).toBeNull();
    expect((await lea("POST", "/sessions", { trainingId: t.id, date: "2031-06-02", startTime: "10:00", endTime: "12:00", hallId: aussen })).json().code).toBe("validation"); // duplicate
    expect((await lea("POST", "/sessions", { trainingId: "00000000-0000-0000-0000-000000000000", date: "2031-06-02", startTime: "10:00", endTime: "12:00", hallId: aussen })).statusCode).toBe(404);
  });

  it("refuses to claim a cancelled group session", async () => {
    const { lea, g } = await friday();
    await lea("PATCH", `/group-sessions/${g.id}`, { status: "cancelled" });
    const open = (await lea("POST", `/group-sessions/${g.id}/slots`)).json().slots.find((x: any) => !x.person);
    expect((await (await as(s.app, "ines"))("POST", `/coach-slots/${open.id}/claim`)).json().code).toBe("training_cancelled");
  });

  it("lists groups, disciplines, people", async () => {
    const marco = await as(s.app, "marco");
    const groups = (await marco("GET", "/groups")).json().filter((g: any) => !g.name.startsWith("G")); // not the ones made by makeTraining
    expect(groups).toHaveLength(8);
    expect(groups[0]).toMatchObject({ name: "Tu 1", rotation: ["Bo", "SR", "Sp", "Ba", "Re"], perSession: 3, coachesNeeded: 1, archived: false });
    expect((await marco("GET", "/disciplines")).json().map((d: any) => d.code)).toEqual(["Ba", "Re", "Bo", "SSB", "SR", "Sp"]);
    const people = (await marco("GET", "/people")).json();
    expect(people).toHaveLength(70); // 25 from the sheet, "Test Umsteiger" and 44 seeded gymnasts
    expect(people.map((p: any) => p.name)).toEqual([...people.map((p: any) => p.name)].sort((a, b) => a.localeCompare(b, "de")));
    expect(people.find((p: any) => p.name === "Max").hasLogin).toBe(false);
  });
});
