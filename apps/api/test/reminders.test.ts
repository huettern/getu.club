import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { gaps } from "../src/attendance.js";
import { withClub } from "../src/db.js";
import { fcmTransport } from "../src/fcm.js";
import { apnsTransport, routePush } from "../src/apns.js";
import { processReminders, purgePushSent, setPushTransport } from "../src/reminders.js";
import { as, makeTraining, setup, ymd, keepData } from "./helpers.js";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>;
const at = (iso: string) => new Date(iso); // callers give an explicit offset; Zurich is +01:00 in winter
const gidOf = async (sessionId: string) => (await s.db.query("SELECT group_id FROM group_session WHERE session_id = $1", [sessionId])).rows[0].group_id as string;
const leaId = async () => (await s.db.query("SELECT id FROM person WHERE name = 'Lea'")).rows[0].id as string;
const save = (call: typeof lea, date: string, groups: object[]) => call("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups });

beforeAll(async () => {
  s = await setup();
  [marco, lea] = [await as(s.app, "marco"), await as(s.app, "lea")];
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());
beforeEach(() => setPushTransport(null));

describe("gap query", () => {
  const D = "2020-03-03";
  let sessionId: string, groupId: string;
  beforeEach(async () => {
    sessionId = (await makeTraining(s.db, D, "18:00", [null], "19:00")).sessionId;
    groupId = await gidOf(sessionId);
  });
  // gaps() needs a club scope, like the worker
  it("lists a planned group session once it has ended, not before", async () => {
    const run = (now: string) => withClub(s.appDb, s.clubId, async (c) => (await gaps(c, at(now))).filter((g) => g.group.id === groupId));
    expect(await run("2020-03-03T18:30:00+01:00")).toEqual([]);
    expect(await run("2020-03-03T19:30:00+01:00")).toMatchObject([{ date: D, group: { id: groupId } }]);
    expect(await run("2020-03-17T12:00:00+01:00")).toHaveLength(1); // 14 days back still counts
    expect(await run("2020-03-18T12:00:00+01:00")).toEqual([]);
  });

  it("never counts cancelled sessions or archived groups", async () => {
    const c = await makeTraining(s.db, D, "18:00", [null], "19:00");
    const g = await gidOf(c.sessionId);
    const run = () => withClub(s.appDb, s.clubId, async (q) => (await gaps(q, at("2020-03-03T20:00:00+01:00"))).some((x) => x.group.id === g));
    expect(await run()).toBe(true);
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [c.sessionId]);
    expect(await run()).toBe(false);
    await s.db.query("UPDATE session SET status = 'planned' WHERE id = $1", [c.sessionId]);
    await s.db.query("UPDATE group_session SET status = 'cancelled' WHERE session_id = $1", [c.sessionId]);
    expect(await run()).toBe(false);
    await s.db.query("UPDATE group_session SET status = 'planned' WHERE session_id = $1", [c.sessionId]);
    await s.db.query("UPDATE training_group SET archived = true WHERE id = $1", [g]);
    expect(await run()).toBe(false);
  });

  it("closes with names or with «Kein Training / niemand da», and names undo empty", async () => {
    const open = () => withClub(s.appDb, s.clubId, async (q) => (await gaps(q, at("2020-03-03T20:00:00+01:00"))).some((x) => x.group.id === groupId));
    expect(await open()).toBe(true);
    // empty with a person present is refused
    const gym = (await s.db.query("SELECT p.id FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived LIMIT 1")).rows[0].id;
    expect((await save(marco, D, [{ groupId, added: [gym], removed: [], empty: true }])).statusCode).toBe(400);
    expect(await open()).toBe(true);

    const r = await save(marco, D, [{ groupId, added: [], removed: [], empty: true }]);
    expect(r.statusCode).toBe(200);
    const day = r.json();
    expect(day.groups.find((g: any) => g.group.id === groupId)).toMatchObject({ empty: true, recordedBy: { name: "Marco" } });
    expect(day.log[0].text).toBe(`Marco · ${day.groups.find((g: any) => g.group.id === groupId).group.name}: Kein Training / niemand da`);
    expect(await open()).toBe(false);
    // a second identical save changes nothing
    expect((await save(marco, D, [{ groupId, added: [], removed: [], empty: true }])).json().log).toHaveLength(1);

    // recording names undoes it
    const back = (await save(marco, D, [{ groupId, added: [gym], removed: [] }])).json();
    expect(back.groups.find((g: any) => g.group.id === groupId)).toMatchObject({ empty: false });
    expect(await open()).toBe(false);
  });
});

describe("GET /me/tasks", () => {
  it("is for head coaches; a gap shows until recorded or marked empty", async () => {
    expect((await marco("GET", "/me/tasks")).statusCode).toBe(403);
    const date = ymd(-1);
    const { sessionId } = await makeTraining(s.db, date, "00:01", [null], "00:02");
    const groupId = await gidOf(sessionId);
    const find = async () => (await lea("GET", "/me/tasks")).json();
    const t = await find();
    expect(t.count).toBe(t.attendance.length);
    expect(t.attendance.find((x: any) => x.group.id === groupId)).toMatchObject({ date, training: { name: expect.any(String) }, mine: false });
    expect(t.attendance.map((x: any) => x.date)).toEqual([...t.attendance.map((x: any) => x.date)].sort().reverse());
    const mine = await makeTraining(s.db, date, "00:01", ["lea"], "00:02");
    const mineGroup = await gidOf(mine.sessionId);
    expect((await find()).attendance.find((x: any) => x.group.id === mineGroup).mine).toBe(true);
    await save(lea, date, [{ groupId, added: [], removed: [], empty: true }]);
    expect((await find()).attendance.some((x: any) => x.group.id === groupId)).toBe(false);
  });
});

describe("preferences and devices", () => {
  it("preferences default to attendance off and open-slot notice on at 07:00, validate, and are open to coaches", async () => {
    const d = { notifyAttendance: false, notifyHour: 20, notifyEvery: 1, notifyOpenSlots: true, notifyOpenHour: 7 };
    expect((await lea("GET", "/me/preferences")).json()).toEqual(d);
    expect((await marco("GET", "/me/preferences")).json()).toEqual(d);
    const body = { ...d, notifyAttendance: true, notifyHour: 7, notifyEvery: 7, notifyOpenSlots: false, notifyOpenHour: 9 };
    expect((await lea("PUT", "/me/preferences", body)).json()).toEqual(body);
    expect((await lea("GET", "/me/preferences")).json().notifyHour).toBe(7);
    for (const bad of [{ ...d, notifyHour: 24 }, { ...d, notifyEvery: 3 }, { ...d, notifyOpenHour: 24 }, { notifyAttendance: true, notifyHour: 8 }])
      expect((await lea("PUT", "/me/preferences", bad)).statusCode).toBe(400);
    // an app from before the open-slots notice sends three fields: the saved open-slots values stay
    const old = { notifyAttendance: false, notifyHour: 8, notifyEvery: 2 };
    expect((await lea("PUT", "/me/preferences", old)).json()).toEqual({ ...old, notifyOpenSlots: false, notifyOpenHour: 9 });
    expect((await marco("PUT", "/me/preferences", old)).json()).toEqual({ ...old, notifyOpenSlots: true, notifyOpenHour: 7 });
    expect((await marco("POST", "/me/devices", { token: "t", platform: "android" })).statusCode).toBe(204);
    expect((await marco("DELETE", "/me/devices/t")).statusCode).toBe(204);
    await s.db.query("DELETE FROM person_pref");
  });

  it("ends a token with the login that registered it, and keeps one from before that was recorded", async () => {
    const tokens = async () => (await s.db.query("SELECT token FROM push_device WHERE token LIKE 'ses-%' ORDER BY token")).rows.map((r) => r.token);
    const phone = await as(s.app, "marco");
    await phone("POST", "/me/devices", { token: "ses-gone", platform: "android" });
    await s.db.query("INSERT INTO push_device (person_id, token, platform) SELECT person_id, 'ses-old', 'android' FROM push_device WHERE token = 'ses-gone'");
    expect((await phone("DELETE", "/auth/session")).statusCode).toBe(204);
    expect(await tokens()).toEqual(["ses-old"]);
    await s.db.query("DELETE FROM push_device WHERE token = 'ses-old'");
  });

  it("registers a token once, moves it between people and removes only the caller's", async () => {
    expect((await lea("POST", "/me/devices", { token: "tok:1-a_b", platform: "android" })).statusCode).toBe(204);
    expect((await lea("POST", "/me/devices", { token: "tok:1-a_b", platform: "android" })).statusCode).toBe(204);
    const count = async () => (await s.db.query("SELECT count(*)::int AS n FROM push_device WHERE token = 'tok:1-a_b'")).rows[0].n;
    expect(await count()).toBe(1);
    expect((await lea("POST", "/me/devices", { token: "x", platform: "web" })).statusCode).toBe(400);
    expect((await lea("POST", "/me/devices", { token: "ab12", platform: "ios" })).statusCode).toBe(204);
    await lea("DELETE", "/me/devices/ab12");
    await s.db.query("UPDATE person SET roles = '{coach,head_coach}' WHERE name = 'Marco'");
    const marcoHead = await as(s.app, "marco");
    await marcoHead("POST", "/me/devices", { token: "tok:1-a_b", platform: "android" });
    expect((await s.db.query("SELECT person_id FROM push_device WHERE token = 'tok:1-a_b'")).rows.map((r) => r.person_id)).not.toContain(await leaId());
    expect((await lea("DELETE", "/me/devices/tok%3A1-a_b")).statusCode).toBe(204);
    expect(await count()).toBe(1); // not hers
    expect((await marcoHead("DELETE", "/me/devices/tok%3A1-a_b")).statusCode).toBe(204);
    expect(await count()).toBe(0);
    await s.db.query("UPDATE person SET roles = '{coach}' WHERE name = 'Marco'");
  });
});

describe("reminder worker", () => {
  const D = "2020-04-07"; // a Tuesday, only this test file's sessions exist then
  let groupId: string;
  const sent: { token: string; body: string; data: Record<string, string> }[] = [];
  const pref = async (on: boolean, hour: number, every: number) => {
    await s.db.query("INSERT INTO person_pref (person_id, notify_attendance, notify_hour, notify_every, notify_open_slots) VALUES ($1, $2, $3, $4, false) ON CONFLICT (club_id, person_id) DO UPDATE SET notify_attendance = $2, notify_hour = $3, notify_every = $4, notify_open_slots = false", [await leaId(), on, hour, every]);
  };
  const run = (now: string) => processReminders(s.appDb, at(now), () => {});
  beforeEach(async () => {
    groupId = await gidOf((await makeTraining(s.db, D, "18:00", [null], "19:00")).sessionId);
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'dev-1', 'android')", [await leaId()]);
  });
  beforeEach(async () => {
    sent.length = 0;
    await s.db.query("DELETE FROM push_sent");
    await s.db.query("DELETE FROM attendance_group WHERE date = $1", [D]);
    setPushTransport(async (m) => { sent.push(m); return "ok"; });
  });

  it("with FCM only: android is sent, ios skipped without error, the reminder is marked and the ios token stays", async () => {
    await pref(true, 20, 1);
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'ios-1', 'ios')", [await leaId()]);
    setPushTransport(routePush(async (m) => { sent.push(m); return "ok"; }, null, () => {}));
    await processReminders(s.appDb, at("2020-04-07T20:05:00+02:00"), () => { throw new Error("must not log errors"); });
    expect(sent.map((m) => m.token)).toEqual(["dev-1"]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM push_sent")).rows[0].n).toBe(1);
    expect((await s.db.query("SELECT count(*)::int AS n FROM push_device WHERE token = 'ios-1'")).rows[0].n).toBe(1);
    await s.db.query("DELETE FROM push_device WHERE token = 'ios-1'");
  });

  it("sends one notification at the chosen hour, deep link = newest gap, and not twice", async () => {
    await pref(true, 20, 1);
    await run("2020-04-07T19:30:00+02:00"); // Zurich is on summer time: 19:30 is before 20:00
    expect(sent).toEqual([]);
    await run("2020-04-07T20:05:00+02:00");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ token: "dev-1", body: "1 Anwesenheit offen", data: { kind: "attendance_gap", date: D } });
    await run("2020-04-07T20:06:00+02:00");
    await run("2020-04-07T23:00:00+02:00");
    expect(sent).toHaveLength(1);
  });

  it("honours the cadence", async () => {
    await pref(true, 20, 2);
    await run("2020-04-07T20:00:00+02:00");
    await run("2020-04-08T20:00:00+02:00");
    expect(sent).toHaveLength(1);
    await run("2020-04-09T20:00:00+02:00");
    expect(sent).toHaveLength(2);
    await s.db.query("DELETE FROM push_sent");
    await pref(true, 20, 7);
    sent.length = 0;
    await run("2020-04-07T20:00:00+02:00");
    await run("2020-04-13T20:00:00+02:00");
    expect(sent).toHaveLength(1);
    await run("2020-04-14T20:00:00+02:00"); // 7 days after the first send; the gap (7 Apr) is still inside the 14 days
    expect(sent).toHaveLength(2);
  });

  it("sends nothing when off, without gaps, without device, or without a transport", async () => {
    await pref(false, 8, 1);
    await run("2020-04-07T20:00:00+02:00");
    expect(sent).toEqual([]);
    await pref(true, 8, 1);
    await run("2020-04-30T20:00:00+02:00"); // no gap left in the last 14 days
    expect(sent).toEqual([]);
    await s.db.query("INSERT INTO attendance_group (date, session_id, group_id, empty) SELECT x.date, x.id, $2, true FROM session x JOIN group_session gs ON gs.session_id = x.id WHERE x.date = $1 AND gs.group_id = $2", [D, groupId]);
    await run("2020-04-07T20:00:00+02:00");
    expect(sent).toEqual([]);
    await s.db.query("DELETE FROM attendance_group WHERE date = $1", [D]);
    await s.db.query("UPDATE club SET status = 'suspended'");
    await run("2020-04-07T20:00:00+02:00");
    await s.db.query("UPDATE club SET status = 'active'");
    expect(sent).toEqual([]);
    setPushTransport(null);
    await run("2020-04-07T20:00:00+02:00");
    expect((await s.db.query("SELECT count(*)::int AS n FROM push_sent")).rows[0].n).toBe(0);
  });

  it("deletes a token FCM calls unregistered and does not mark the day sent", async () => {
    await pref(true, 8, 1);
    setPushTransport(async () => "unregistered");
    await run("2020-04-07T20:00:00+02:00");
    expect((await s.db.query("SELECT count(*)::int AS n FROM push_device WHERE token = 'dev-1'")).rows[0].n).toBe(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM push_sent")).rows[0].n).toBe(0);
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'dev-1', 'android')", [await leaId()]);
  });

  it("sends nothing to a token whose login has expired, and drops it", async () => {
    await pref(true, 8, 1);
    await s.db.query("INSERT INTO login_session (token_hash, account_id, expires_at) SELECT 'expired-login', p.account_id, now() - interval '1 minute' FROM person p JOIN push_device d ON d.person_id = p.id LIMIT 1");
    await s.db.query("UPDATE push_device SET session_hash = 'expired-login'");
    const sent: unknown[] = [];
    setPushTransport(async (m) => { sent.push(m); return "ok"; });
    await processReminders(s.appDb, at("2027-03-01T21:00:00+01:00"));
    expect(sent).toEqual([]);
    expect((await s.db.query("SELECT 1 FROM push_device WHERE session_hash = 'expired-login'")).rowCount).toBe(0);
    await s.db.query("DELETE FROM login_session WHERE token_hash = 'expired-login'");
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'dev-1', 'android')", [await leaId()]);
  });

  it("a failing transport is retried the next minute", async () => {
    await pref(true, 8, 1);
    setPushTransport(async () => { throw new Error("fcm down"); });
    await run("2020-04-07T20:00:00+02:00");
    setPushTransport(async (m) => { sent.push(m); return "ok"; });
    await run("2020-04-07T20:01:00+02:00");
    expect(sent).toHaveLength(1);
  });
});

describe("FCM transport", () => {
  it("signs a JWT, caches the access token, and maps 404 to unregistered", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const file = `${tmpdir()}/fcm-test-${Date.now()}.json`;
    writeFileSync(file, JSON.stringify({ client_email: "x@y.iam", project_id: "proj", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
    const calls: { url: string; init: any }[] = [];
    let status = 200;
    const f = (async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "AT", expires_in: 3600 }));
      return new Response(status === 200 ? "{}" : JSON.stringify({ error: { status: "NOT_FOUND" } }), { status });
    }) as unknown as typeof fetch;
    const send = fcmTransport(file, f);
    const msg = { token: "T", title: "a", body: "b", data: { date: "2026-11-20" } };
    expect(await send(msg)).toBe("ok");
    expect(await send(msg)).toBe("ok");
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    const assertion = new URLSearchParams(calls[0].init.body).get("assertion")!.split(".");
    expect(JSON.parse(Buffer.from(assertion[1], "base64url").toString())).toMatchObject({ iss: "x@y.iam", scope: "https://www.googleapis.com/auth/firebase.messaging" });
    const post = calls.find((c) => c.url.includes("fcm.googleapis.com/v1/projects/proj/"))!;
    expect(post.init.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(post.init.body).message).toMatchObject({ token: "T", data: { date: "2026-11-20" }, android: { notification: { channel_id: "attendance" } } });
    status = 404;
    expect(await send(msg)).toBe("unregistered");
    status = 500;
    await expect(send(msg)).rejects.toThrow(/FCM answered 500/);
  });
});

describe("APNs transport", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const file = `${tmpdir()}/apns-test-${Date.now()}.p8`;
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }));
  const cfg = { keyFile: file, keyId: "KID1", teamId: "TEAM1", topic: "ch.example.app", sandbox: false };
  const msg = { token: "ab12", title: "Anwesenheit", body: "1 Anwesenheit offen", data: { kind: "attendance_gap", date: "2026-11-20" } };

  it("signs an ES256 JWT, caches it, posts the payload and maps unregistered", async () => {
    const calls: { origin: string; path: string; headers: Record<string, string>; body: string }[] = [];
    let reply = { status: 200, body: "" };
    const send = apnsTransport(cfg, async (origin, path, headers, body) => { calls.push({ origin, path, headers, body }); return reply; });
    expect(await send(msg)).toBe("ok");
    expect(await send(msg)).toBe("ok");
    const c = calls[0];
    expect([c.origin, c.path]).toEqual(["https://api.push.apple.com", "/3/device/ab12"]);
    expect(c.headers).toMatchObject({ "apns-topic": "ch.example.app", "apns-push-type": "alert", "apns-priority": "10" });
    expect(JSON.parse(c.body)).toEqual({ kind: "attendance_gap", date: "2026-11-20", aps: { alert: { title: "Anwesenheit", body: "1 Anwesenheit offen" }, sound: "default" } });
    const jwt = c.headers.authorization.replace("bearer ", "");
    expect(calls[1].headers.authorization).toBe(c.headers.authorization);
    const [h, p, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KID1" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toMatchObject({ iss: "TEAM1" });
    expect(createVerify("SHA256").update(`${h}.${p}`).verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))).toBe(true);
    reply = { status: 410, body: "" };
    expect(await send(msg)).toBe("unregistered");
    reply = { status: 400, body: '{"reason":"BadDeviceToken"}' };
    expect(await send(msg)).toBe("unregistered");
    reply = { status: 500, body: "x" };
    await expect(send(msg)).rejects.toThrow(/APNs answered 500/);
    const sb = apnsTransport({ ...cfg, sandbox: true }, async (origin) => { calls.push({ origin } as any); return { status: 200, body: "" }; });
    await sb(msg);
    expect(calls.at(-1)!.origin).toBe("https://api.sandbox.push.apple.com");
  });

  it("routes by platform and skips a platform without a sender, logging once", async () => {
    const seen: string[] = [], logs: string[] = [];
    const r = routePush(async (m) => { seen.push(`fcm:${m.token}`); return "ok"; }, async (m) => { seen.push(`apns:${m.token}`); return "ok"; });
    await r({ ...msg, token: "a", platform: "android" });
    await r({ ...msg, token: "b", platform: "ios" });
    expect(seen).toEqual(["fcm:a", "apns:b"]);
    const fcmOnly = routePush(async () => "ok", null, (l) => logs.push(l));
    expect(await fcmOnly({ ...msg, platform: "ios" })).toBe("skipped");
    expect(await fcmOnly({ ...msg, platform: "ios" })).toBe("skipped");
    expect(logs).toEqual(["APNs not configured, skipping ios devices"]);
  });
});

describe("open-slot notice", () => {
  const D = "2020-05-12"; // a day nothing else in this file uses
  const sent: { token: string; title: string; body: string; data: Record<string, string> }[] = [];
  const run = (now: string) => processReminders(s.appDb, at(now), () => {});
  const only = async (...names: string[]) => { // devices for exactly these coaches
    await s.db.query("DELETE FROM push_device");
    for (const n of names) await s.db.query("INSERT INTO push_device (person_id, token, platform) SELECT p.id, $2, 'android' FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = $1", [n, `d-${n}`]);
  };
  let open: Awaited<ReturnType<typeof makeTraining>>;
  beforeEach(async () => { open = await makeTraining(s.db, D, "18:00", [null], "19:00"); });
  beforeEach(async () => {
    sent.length = 0;
    await s.db.query("DELETE FROM person_pref");
    await s.db.query("DELETE FROM absence");
    await s.db.query("UPDATE session SET status = 'planned' WHERE id = $1", [open.sessionId]);
    await s.db.query("UPDATE coach_slot SET person_id = NULL, origin = NULL WHERE id = $1", [open.slots[0]]);
    setPushTransport(async (m) => { sent.push(m); return "ok"; });
  });

  it("is on by default: one notice from 07:00 the morning of the training, not before, not twice", async () => {
    await only("marco");
    await run("2020-05-12T06:30:00+02:00");
    expect(sent).toEqual([]);
    await run("2020-05-12T07:00:00+02:00");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ token: "d-marco", title: "Leitung gesucht", data: { kind: "open_slots" } });
    expect(sent[0].body).toMatch(/^Heute (hat 1 Gruppe|haben \d+ Gruppen) keine Leitung$/);
    await run("2020-05-12T07:01:00+02:00");
    await run("2020-05-12T12:00:00+02:00");
    expect(sent).toHaveLength(1);
  });

  it("honours the setting and the chosen hour", async () => {
    await only("marco");
    const id = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'")).rows[0].id;
    await s.db.query("INSERT INTO person_pref (person_id, notify_open_slots) VALUES ($1, false)", [id]);
    await run("2020-05-12T08:00:00+02:00");
    expect(sent).toEqual([]);
    await s.db.query("UPDATE person_pref SET notify_open_slots = true, notify_open_hour = 10 WHERE person_id = $1", [id]);
    await run("2020-05-12T09:59:00+02:00");
    expect(sent).toEqual([]);
    await run("2020-05-12T10:00:00+02:00");
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when no slot is left that the coach could take", async () => {
    await only("marco");
    await s.db.query("UPDATE coach_slot SET person_id = (SELECT id FROM person WHERE name = 'Ruth' LIMIT 1), origin = 'assigned' WHERE id = $1", [open.slots[0]]);
    await run("2020-05-12T08:00:00+02:00");
    await s.db.query("UPDATE coach_slot SET person_id = NULL, origin = NULL WHERE id = $1", [open.slots[0]]);
    await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [open.sessionId]);
    await run("2020-05-12T08:00:00+02:00");
    await s.db.query("UPDATE session SET status = 'planned' WHERE id = $1", [open.sessionId]);
    await run("2020-05-12T19:30:00+02:00"); // already ended
    const marcoId = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'")).rows[0].id;
    await s.db.query("INSERT INTO absence (person_id, date, kind) VALUES ($1, $2, 'E')", [marcoId, D]);
    await run("2020-05-12T08:00:00+02:00"); // absent that day
    expect(sent).toEqual([]);
    await s.db.query("DELETE FROM absence");
    await run("2020-05-12T08:00:00+02:00");
    expect(sent).toHaveLength(1); // nothing was marked sent by the silent runs
  });
});

describe("send log retention", () => {
  it("deletes rows more than 90 Zurich days old in every club", async () => {
    await s.db.query("DELETE FROM push_sent");
    const other = (await s.db.query("INSERT INTO club (slug, name) VALUES ('purge-b', 'B') RETURNING id")).rows[0].id;
    const person = (await s.db.query("INSERT INTO person (club_id, name, roles, section) VALUES ($1, 'B', '{coach}', 'Tu') RETURNING id", [other])).rows[0].id;
    for (const [club, id] of [[s.clubId, await leaId()], [other, person]])
      await s.db.query("INSERT INTO push_sent (club_id, person_id, sent_on) VALUES ($1, $2, '2020-03-16'), ($1, $2, '2020-03-17')", [club, id]);
    await purgePushSent(s.db, at("2020-06-15T00:30:00+02:00")); // still 14 June in UTC
    expect((await s.db.query("SELECT sent_on::text AS d FROM push_sent")).rows.map((r) => r.d)).toEqual(["2020-03-17", "2020-03-17"]);
  });
});
