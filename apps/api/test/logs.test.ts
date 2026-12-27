import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { setTransport } from "../src/mail.js";
import { as, setup, ymd } from "./helpers.js";

// ADR 0012: what the server writes about a change holds ids, codes and counts. No name of a person, group, training or hall gets into a log or a mail.
let s: Awaited<ReturnType<typeof setup>>;
let on: ReturnType<typeof buildApp>; // the same database with mail switched on

beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async () => {} });
  on = buildApp(s.db, { ...s.cfg, mailEnabled: true, smtpHost: "mailpit" });
  await on.ready();
});
afterAll(async () => {
  setTransport(null);
  await on.close();
  await s.close();
});

const one = async (sql: string, p: unknown[] = []) => (await s.db.query(sql, p)).rows[0];
const names = async () => (await s.db.query(
  "SELECT name FROM person UNION SELECT first_name FROM person UNION SELECT last_name FROM person UNION SELECT name FROM training_group UNION SELECT name FROM training UNION SELECT name FROM facility")).rows.map((r) => r.name as string).filter((n) => n && n.length > 1);

describe("logs and mail without names", () => {
  it("after the write routes have run, no detail, mail body or platform text holds a name", async () => {
    const lea = await as(on, "lea");
    const v2 = await as(on, "lea", "v2");
    const ok = async (r: PromiseLike<{ statusCode: number; body: string; json(): any }>) => {
      const res = await r;
      expect(res.statusCode, res.body).toBeLessThan(300);
      return res.body.startsWith("{") || res.body.startsWith("[") ? res.json() : undefined;
    };
    const seen = new Set(await names()); // Renamed and deleted rows stay in the list.

    const hall = await ok(lea("POST", "/halls", { name: "Zebrahalle" }));
    await ok(lea("PATCH", `/halls/${hall.id}`, { name: "Zebrahalle Nord" }));
    const training = await ok(lea("POST", "/trainings", { name: "Zebratraining" }));
    await ok(lea("PATCH", `/trainings/${training.id}`, { name: "Zebraturnen" }));
    const time = await ok(lea("POST", `/trainings/${training.id}/times`, { weekday: 3, startTime: "08:00", endTime: "09:00", hallId: hall.id }));
    await ok(lea("PATCH", `/training-times/${time.id}`, { endTime: "09:30" }));
    const group = await ok(lea("POST", `/trainings/${training.id}/groups`, { name: "Zebragruppe", level: "K1", coachesNeeded: 1 }));
    await ok(lea("PATCH", `/groups/${group.id}`, { name: "Zebras" }));
    await ok(lea("PUT", `/groups/${group.id}/regular-coaches`, []));
    const entry = await ok(lea("POST", "/calendar", { from: ymd(40), to: ymd(41), label: "Ferien" }));
    await ok(lea("PATCH", `/calendar/${entry.id}`, { label: "Herbstferien", trainingId: null, hallId: null }));
    await ok(lea("DELETE", `/calendar/${entry.id}`));
    const range = { from: ymd(0), to: ymd(20), mode: "fill" };
    const preview = await ok(lea("POST", "/plan/preview", range));
    await ok(lea("POST", "/plan/generate", { ...range, token: preview.token, allowClashes: true }));
    const session = await ok(lea("POST", "/sessions", { trainingId: training.id, date: ymd(3), startTime: "10:00", endTime: "11:00", hallId: hall.id }));
    await ok(lea("PATCH", `/sessions/${session.id}`, { endTime: "11:30" }));
    const gs = (await one("SELECT id FROM group_session WHERE session_id = $1", [session.id])).id;
    await ok(lea("PATCH", `/group-sessions/${gs}`, { disciplines: ["Re"] }));
    await ok(lea("POST", `/group-sessions/${gs}/slots`));
    const slots = (await s.db.query("SELECT id FROM coach_slot WHERE group_session_id = $1 ORDER BY id", [gs])).rows.map((r) => r.id);
    const marco = (await one("SELECT id FROM person WHERE name = 'Marco'")).id;
    await ok(lea("PUT", `/coach-slots/${slots[0]}/assignee`, { personId: marco }));
    await ok(lea("PUT", `/coach-slots/${slots[0]}/until`, { until: "10:30" }));
    await ok(lea("PUT", `/coach-slots/${slots[0]}/assignee`, { personId: null }));
    await ok(lea("DELETE", `/coach-slots/${slots[1]}`));

    const person = await ok(lea("POST", "/people", { name: "Zora Zebra", roles: ["coach"], email: "neu1@getu.test" }));
    seen.add("Zora Zebra").add("Zora").add("Zebra");
    await ok(lea("PATCH", `/people/${person.id}`, { name: "Zita Zebra", email: "neu2@getu.test", loginLocked: false }));
    await ok(lea("POST", `/people/${person.id}/invite`, { send: true }));
    await ok(lea("DELETE", `/people/${person.id}/invite`));
    await ok(lea("DELETE", `/people/${person.id}`));
    const gymnast = await ok(lea("POST", "/gymnasts", { name: "Quirin", groupId: group.id }));
    seen.add("Quirin");
    const other = (await one("SELECT id FROM training_group WHERE name = 'Tu 1'")).id;
    await ok(lea("PATCH", `/gymnasts/${gymnast.id}`, { groupId: other, name: "Quinto", archived: true }));
    seen.add("Quinto");

    const present = gymnast.id;
    await ok(lea("PATCH", `/gymnasts/${present}`, { groupId: other, archived: false }));
    await ok(lea("PUT", `/attendance/${ymd(-1)}`, { kind: "Wettkampf", durationMin: null, drivers: [marco], groups: [{ groupId: other, added: [present], removed: [], leaders: [marco] }] }));
    const course = await ok(v2("POST", "/js/courses", { name: "Kurs", from: ymd(-30), to: ymd(30), times: [], place: "Ort" }));
    await ok(v2("PATCH", `/js/courses/${course.id}`, { name: "Kurs 2" }));
    await ok(v2("PUT", `/js/courses/${course.id}/functions/${marco}`, { function: "hilfsleiter" }));
    await ok(v2("GET", `/attendance/period?from=${ymd(-2)}&to=${ymd(0)}&courseId=${course.id}`));
    await ok(v2("PATCH", `/js/courses/${course.id}`, { archived: true }));
    await ok(lea("PUT", "/settings/season", { startMonth: 9, startDay: 1 }));
    await ok(lea("PATCH", "/settings", { lockMinutes: 20, usernameLoginUntil: "2099-01-01" }));
    const list = await ok(lea("POST", "/element-lists", { kind: "list", name: "Meine Liste", apparatus: null, category: null, items: [], people: [], groups: [] }));
    await ok(lea("DELETE", `/element-lists/${list.id}`));
    await ok(lea("PUT", "/element-abbreviations", [{ abbr: "ab", expansion: "Abgang" }]));

    await ok(v2("PUT", "/me/acting-person", { personId: marco }));
    await ok(v2("PUT", `/me/absences/${ymd(9)}`, { kind: "E" }));
    await ok(v2("PUT", `/attendance/${ymd(-2)}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: other, added: [], removed: [], empty: true }] }));
    await ok(v2("DELETE", "/me/acting-person"));

    await ok(lea("POST", "/platform/clubs", { slug: "zweitverein", name: "TV Zweitdorf", adminEmail: "chef@getu.test", adminName: "Kunigunde" }));
    seen.add("Kunigunde");
    const members = `/platform/clubs/${s.clubId}/members`;
    const added = await ok(lea("POST", members, { email: "neu3@getu.test", name: "Walburga", role: "coach", send: true }));
    seen.add("Walburga");
    await ok(lea("PATCH", `${members}/${added.member.personId}`, { role: "head_coach", loginLocked: true }));
    await ok(lea("POST", `${members}/${added.member.personId}/invite`, { send: true }));
    await ok(lea("DELETE", `${members}/${added.member.personId}`));
    await on.inject({ method: "POST", url: "/api/v2/auth/password-reset", payload: { email: "marco@getu.test" } });
    await expect.poll(async () => (await one("SELECT count(*)::int AS n FROM audit_log WHERE action = 'password_reset.requested'")).n).toBe(1);

    for (const n of await names()) seen.add(n);
    const texts = (await s.db.query(
      `SELECT detail::text AS t FROM audit_log UNION ALL SELECT detail::text FROM attendance_log UNION ALL SELECT text || actor FROM platform_audit
       UNION ALL SELECT subject || ' ' || text_body || ' ' || html_body FROM mail_outbox UNION ALL SELECT actor || text FROM audit_log UNION ALL SELECT text FROM attendance_log`)).rows.map((r) => r.t as string);
    const word = (n: string) => new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
    const found = [...seen].flatMap((n) => texts.filter((t) => word(n).test(t)).map((t) => `${n}: ${t.slice(0, 160)}`));
    expect(found).toEqual([]);

    // Guards against a silently skipped route.
    const actions = (await s.db.query("SELECT DISTINCT action FROM audit_log")).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["hall.create", "training.update", "training_time.create", "group.regular_coaches", "calendar.delete", "plan.generate", "slot.until", "slot.remove", "person.delete", "invite.revoke", "gymnast.move", "js.course.function", "js.export", "list.delete", "acting.write", "mail.invite_queued", "password_reset.requested"]));

    // An attendance save logs how many were present, never who.
    const log = (await s.db.query("SELECT detail FROM attendance_log WHERE date = $1 AND group_id = $2", [ymd(-1), other])).rows[0].detail;
    expect(log).toMatchObject({ present: 1, leaders: [marco] });
    expect(JSON.stringify(log)).not.toContain(present);
    const day = (await v2("GET", `/attendance?date=${ymd(-1)}`)).json().log;
    expect(day.find((l: any) => l.entryKind === "group")).toMatchObject({ present: 1, leaderIds: [marco], added: [], removed: [] });
    expect(day.find((l: any) => l.entryKind === "drivers")).toMatchObject({ driverIds: [marco], drivers: ["Marco"] });
    expect(day[0]).not.toHaveProperty("actingPersonId");

    // A save while acting names both by id: `by` is the admin, `actingPersonId` the person acted for.
    const acted = (await v2("GET", `/attendance?date=${ymd(-2)}`)).json().log[0];
    expect(acted).toMatchObject({ by: { id: (await one("SELECT id FROM person WHERE name = 'Lea'")).id }, actingPersonId: marco });
    expect((await lea("GET", `/attendance?date=${ymd(-2)}`)).json().log[0]).not.toHaveProperty("actingPersonId");
  });
});
