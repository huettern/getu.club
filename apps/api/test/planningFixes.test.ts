import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { processReminders, setPushTransport } from "../src/reminders.js";
import { addLogin, addTime, as, makeTraining, setup, ymd, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>, marco: Awaited<ReturnType<typeof as>>;
const one = async (sql: string, args: unknown[] = []) => (await s.db.query(sql, args)).rows[0];
const personOf = async (name: string) => (await one("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = $1", [name])).id as string;

beforeAll(async () => {
  s = await setup();
  [lea, marco] = [await as(s.app, "lea"), await as(s.app, "marco")];
});
beforeEach(keepData(() => s.db));
afterAll(async () => {
  setPushTransport(null);
  await s.close();
});

describe("board", () => {
  it("does not count a cancelled session as coaching", async () => {
    const off = await makeTraining(s.db, ymd(20), "05:00", ["marco"], "06:00");
    const other = await makeTraining(s.db, ymd(20), "05:00", [null], "06:00");
    expect((await marco("POST", `/coach-slots/${other.slots[0]}/claim`)).json().code).toBe("already_coaching");
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [off.sessionId]);
    expect((await marco("POST", `/coach-slots/${other.slots[0]}/claim`)).statusCode).toBe(200);
  });

  it("assigns only people with a coach role and keeps past slots for the head coach", async () => {
    const past = await makeTraining(s.db, ymd(-3), "18:00", [null], "19:00");
    const gymnast = (await one("SELECT id FROM person WHERE 'participant' = ANY(roles) AND NOT 'coach' = ANY(roles) LIMIT 1")).id;
    expect((await marco("POST", `/coach-slots/${past.slots[0]}/claim`)).json().code).toBe("too_late");
    expect((await lea("PUT", `/coach-slots/${past.slots[0]}/assignee`, { personId: gymnast })).json().code).toBe("validation");
    expect((await lea("POST", `/coach-slots/${past.slots[0]}/claim`)).statusCode).toBe(200);
  });

  it("limits the range of the list", async () => {
    expect((await marco("GET", `/coach-slots?state=open&from=${ymd(0)}&to=${ymd(365)}`)).statusCode).toBe(200);
    expect((await marco("GET", `/coach-slots?state=open&from=${ymd(0)}&to=${ymd(366)}`)).statusCode).toBe(400);
  });

  it("never releases a slot of a past day for an absence", async () => {
    const past = await makeTraining(s.db, ymd(-5), "18:00", ["marco"], "19:00");
    const next = await makeTraining(s.db, ymd(5), "18:00", ["marco"], "19:00");
    expect((await marco("PUT", `/me/absences/${ymd(-5)}`, { kind: "A" })).json().releasedSlots).toBe(0);
    expect((await marco("PUT", "/me/absences", { from: ymd(-5), to: ymd(5), kind: "A" })).json().releasedSlots).toBeGreaterThan(0);
    const holder = async (id: string) => (await one("SELECT person_id FROM coach_slot WHERE id = $1", [id])).person_id;
    expect([await holder(past.slots[0]), await holder(next.slots[0])]).toEqual([await personOf("marco"), null]);
  });
});

describe("training times", () => {
  it("refuses a second time with the same weekday and start", async () => {
    const x = await makeTraining(s.db, ymd(30), "18:00", [null], "19:00");
    const { training_id: t, facility_id: hallId } = await one("SELECT training_id, facility_id FROM session WHERE id = $1", [x.sessionId]);
    const time = { weekday: 2, startTime: "18:00", endTime: "19:00", hallId };
    expect((await lea("POST", `/trainings/${t}/times`, time)).statusCode).toBe(201);
    expect((await lea("POST", `/trainings/${t}/times`, time)).json().code).toBe("time_exists");
    const later = (await lea("POST", `/trainings/${t}/times`, { ...time, startTime: "20:00", endTime: "21:00" })).json();
    expect((await lea("PATCH", `/training-times/${later.id}`, { startTime: "18:00" })).json().code).toBe("time_exists");
    expect((await lea("PATCH", `/training-times/${later.id}`, { endTime: "21:30" })).statusCode).toBe(200);
  });

  it("takes only untouched future sessions along when deleted", async () => {
    const past = await makeTraining(s.db, ymd(-7), "18:00", [null], "19:00");
    const timeId = await addTime(s.db, past.sessionId);
    const onTime = async (date: string, slot: string | null) => {
      const x = await makeTraining(s.db, date, "18:00", [slot], "19:00");
      await s.db.query("UPDATE session SET training_time_id = $2 WHERE id = $1", [x.sessionId, timeId]);
      return x;
    };
    const free = await onTime(ymd(7), null), held = await onTime(ymd(14), "marco");
    await s.db.query("UPDATE coach_slot SET origin = 'claimed' WHERE id = $1", [held.slots[0]]);
    expect((await lea("DELETE", `/training-times/${timeId}`)).statusCode).toBe(204);
    const left = (await s.db.query("SELECT id FROM session WHERE id = ANY($1)", [[past.sessionId, free.sessionId, held.sessionId]])).rows.map((r) => r.id);
    expect(left.sort()).toEqual([past.sessionId, held.sessionId].sort());
  });
});

it("accepts a leader of the second session of a day as driver in per-session mode", async () => {
  const lena = await addLogin(s.db, { name: "Lena", username: "lena" });
  const first = await makeTraining(s.db, ymd(-2), "08:00", [null], "09:00");
  const second = (await one("INSERT INTO session (training_id, date, start_time, end_time, facility_id) SELECT training_id, date, '10:00', '11:00', facility_id FROM session WHERE id = $1 RETURNING id", [first.sessionId])).id;
  const gs = (await one("INSERT INTO group_session (session_id, group_id) SELECT $2, group_id FROM group_session WHERE id = $1 RETURNING id", [first.groupSessionId, second])).id;
  await s.db.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, 'regular')", [gs, lena.id]);
  const v2 = await as(s.app, "lea", "v2");
  const r = await v2("PUT", `/attendance/${ymd(-2)}?perSession=true`, { kind: "Wettkampf", durationMin: null, drivers: [lena.id], groups: [] });
  expect(r.statusCode).toBe(200);
});

it("drops the sealed assignees of a list with nobody assigned, as released apps send them", async () => {
  const v2 = await as(s.app, "lea", "v2");
  const r = await v2("POST", "/packets/getu/element-lists", { id: randomUUID(), kind: "list", name: "Leer", apparatus: null, category: null, items: [], people: [], groups: [], assigneesCt: randomBytes(90).toString("base64url") });
  expect(r.json()).toMatchObject({ assigneesCt: null });
});

describe("push", () => {
  const devices = async (token: string) => (await one("SELECT count(*)::int AS n FROM push_device WHERE token = $1", [token])).n;
  /** A second club with one person of `accountId` who holds `token`. */
  const elsewhere = async (slug: string, accountId: string, token: string) => {
    const club = (await one("INSERT INTO club (slug, name) VALUES ($1, 'TV Musterdorf 2') RETURNING id", [slug])).id;
    const p = (await one("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Kim', $2, '{coach}', 'Tu') RETURNING id", [club, accountId])).id;
    await s.db.query("INSERT INTO push_device (club_id, person_id, token, platform) VALUES ($1, $2, $3, 'ios')", [club, p, token]);
  };

  it("unregisters a phone from all clubs of the account, and takes it from another account in any club", async () => {
    const leaAccount = (await one("SELECT id FROM account WHERE username = 'lea'")).id;
    expect((await lea("POST", "/me/devices", { token: "phone", platform: "ios" })).statusCode).toBe(204);
    await elsewhere("zwei", leaAccount, "phone");
    expect((await lea("DELETE", "/me/devices/phone")).statusCode).toBe(204);
    expect(await devices("phone")).toBe(0);
    // Kim's session ended without unregistering, so the row is still there when Lea takes over the phone.
    await elsewhere("drei", (await one("INSERT INTO account (email) VALUES ('kim@getu.test') RETURNING id")).id, "handed");
    expect((await lea("POST", "/me/devices", { token: "handed", platform: "ios" })).statusCode).toBe(204);
    expect((await s.db.query("SELECT person_id FROM push_device WHERE token = 'handed'")).rows.map((r) => r.person_id)).toEqual([await personOf("lea")]);
    await s.db.query("DELETE FROM push_device");
  });

  it("skips switched-off features, and one failed mark does not repeat the pushes of others", async () => {
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'a', 'android'), ($2, 'b', 'android')", [await personOf("lea"), await personOf("marco")]);
    await makeTraining(s.db, ymd(40), "18:00", [null], "19:00");
    const sent: string[] = [];
    setPushTransport(async (m) => { sent.push(m.token); return "ok"; });
    const run = () => processReminders(s.appDb, new Date(`${ymd(40)}T12:00:00+01:00`), () => {});
    const features = (await one("SELECT features FROM club WHERE id = $1", [s.clubId])).features;
    await s.db.query("UPDATE club SET features = '{}' WHERE id = $1", [s.clubId]);
    await run();
    expect(sent).toEqual([]);
    await s.db.query("UPDATE club SET features = $2 WHERE id = $1", [s.clubId, features]);
    await s.db.query(`CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.person_id = '${await personOf("lea")}' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$`);
    await s.db.query("CREATE TRIGGER boom BEFORE INSERT ON person_pref FOR EACH ROW EXECUTE FUNCTION boom()");
    await run();
    await run();
    expect(sent.sort()).toEqual(["a", "a", "b"]);
  });
});
