import { randomBytes, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { addLogin, login, makeTraining, setup, ymd } from "./helpers.js";

// ADR 0025: a club admin acts as another person. lea is the seeded club admin and platform admin.
let s: Awaited<ReturnType<typeof setup>>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
let lea: { id: string; accountId: string; name: string };

const session = async (who: string) => {
  const { cookie } = await login(s.app, who);
  return (method: Method, url: string, payload?: unknown, version = "v2") => s.app.inject({ method, url: `/api/${version}${url}`, cookies: cookie, payload: payload as any });
};
let n = 0;
/** A new person with a login, under its own name. */
const make = async (roles = "{coach}") => {
  const username = `p${++n}`;
  return { ...(await addLogin(s.db, { username, name: `Testperson${n}`, roles })), username, name: `Testperson${n}` };
};
const one = async (sql: string, p: unknown[] = []) => (await s.db.query(sql, p)).rows[0];
const logs = async (since: number) => (await s.db.query("SELECT id, person_id, actor, action, text, detail FROM audit_log ORDER BY id OFFSET $1", [since])).rows;
const logCount = async () => (await one("SELECT count(*)::int AS n FROM audit_log")).n as number;

beforeAll(async () => {
  s = await setup();
  lea = await one('SELECT p.id, p.account_id AS "accountId", p.name FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = \'lea\'');
});
afterAll(() => s.close());

describe("acting as a person", () => {
  it("Me is the other person's with the own account; rights and keys follow", async () => {
    const coach = await make();
    const call = await session("lea");
    for (const account of [lea.accountId, coach.accountId]) {
      await s.db.query("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [account, randomBytes(32), randomBytes(32), randomBytes(64), randomBytes(105)]);
    }
    await s.db.query("INSERT INTO club_scope (scope, epoch) VALUES (1, 1)");
    for (const account of [lea.accountId, coach.accountId]) await s.db.query("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES (1, 1, $1, $2, $3, $4)", [account, randomBytes(8), lea.accountId, randomBytes(64)]);
    const ownKey = (await call("GET", "/account/key")).json();

    const put = await call("PUT", "/me/acting-person", { personId: coach.id });
    expect(put.statusCode, put.body).toBe(200);
    const me = { id: coach.id, name: coach.name, roles: ["coach"], accountId: lea.accountId, email: "lea@getu.test", emailVerified: true, platformAdmin: false, actingRole: null, actingBy: { id: lea.id, name: lea.name } };
    expect(put.json()).toMatchObject(me);
    expect((await call("GET", "/me")).json()).toMatchObject(me);
    expect((await call("PATCH", `/people/${coach.id}`, { loginLocked: true })).statusCode).toBe(403);
    expect((await call("PUT", "/club/keys", { wraps: [] })).statusCode).toBe(403);
    expect((await call("POST", "/club/roster", {})).statusCode).toBe(403);
    expect((await call("GET", "/account/key")).json()).toEqual(ownKey);
    expect((await call("GET", "/club/keys")).json().wraps.map((w: any) => w.accountId)).toEqual([lea.accountId]);
    expect((await call("DELETE", "/me/acting-person")).json()).toMatchObject({ id: lea.id, actingBy: null, actingRole: null, platformAdmin: true });
  });

  it("logs every change once, as the admin for the other person", async () => {
    const coach = await make();
    const call = await session("lea");
    await call("PUT", "/me/acting-person", { personId: coach.id });
    const t = await makeTraining(s.db, ymd(7), "18:00", [null]);
    const slot = t.slots[0];
    let before = await logCount();
    const expectLine = async (action: string) => {
      const rows = await logs(before);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ person_id: lea.id, actor: `${lea.name} als ${coach.name}`, action, detail: { actingPersonId: coach.id } });
      before++;
      return rows[0];
    };

    expect((await call("POST", `/coach-slots/${slot}/claim`)).statusCode).toBe(200);
    expect((await one("SELECT person_id FROM coach_slot WHERE id = $1", [slot])).person_id).toBe(coach.id);
    await expectLine("slot.assign");
    expect((await call("PUT", `/coach-slots/${slot}/until`, { until: "19:00" })).statusCode).toBe(200);
    await expectLine("slot.until");
    expect((await call("POST", `/coach-slots/${slot}/release`)).statusCode).toBe(200);
    await expectLine("slot.unassign");

    expect((await call("PUT", `/me/absences/${ymd(20)}`, { kind: "E" })).statusCode).toBe(200);
    expect((await one("SELECT kind FROM absence WHERE date = $1 AND person_id = $2", [ymd(20), coach.id])).kind).toBe("E");
    const line = await expectLine("acting.write");
    expect(line.text).toBe("Abwesenheit geändert");
    expect(line.detail).toEqual({ method: "PUT", route: "/me/absences/:date", params: { date: ymd(20) }, actingPersonId: coach.id });
    expect((await call("DELETE", `/me/absences/${ymd(20)}`)).statusCode).toBe(204);
    await expectLine("acting.write");

    // A line that cannot be written is not answered with success.
    await s.db.query("ALTER TABLE audit_log ADD CONSTRAINT no_write CHECK (action <> 'acting.write') NOT VALID");
    expect((await call("PUT", `/me/absences/${ymd(21)}`, { kind: "E" })).statusCode).toBe(500);
    expect((await call("DELETE", `/me/absences/${ymd(21)}`)).statusCode).toBe(500);
    await s.db.query("ALTER TABLE audit_log DROP CONSTRAINT no_write");
  });

  it("answers a 204 once, also with the async onSend hooks", async () => {
    let out = "";
    const sink = new Writable({ write: (chunk, _e, done) => { out += chunk; done(); } });
    const app = buildApp(s.appDb, { ...s.cfg, logStream: sink });
    const coach = await make();
    const { cookie } = await login(app, "lea");
    const send = async (method: Method, url: string, payload?: object) => (await app.inject({ method, url: `/api/v2${url}`, cookies: cookie, payload })).statusCode;
    expect(await send("PUT", "/me/acting-person", { personId: coach.id })).toBe(200);
    expect(await send("DELETE", `/me/absences/${ymd(40)}`)).toBe(204);
    expect(await send("DELETE", "/auth/session")).toBe(204);
    await app.close();
    expect(out).not.toContain("already sent");
  });

  it("attendance and feedback are the admin's", async () => {
    const coach = await make();
    const call = await session("lea");
    await call("PUT", "/me/acting-person", { personId: coach.id });
    const group = (await one("SELECT id FROM training_group LIMIT 1")).id;
    const date = "2020-03-03"; // no sessions
    const put = await call("PUT", `/attendance/${date}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: group, added: [], removed: [], empty: true }] });
    expect(put.statusCode, put.body).toBe(200);
    expect((await one("SELECT recorded_by FROM attendance_group WHERE date = $1", [date])).recorded_by).toBe(lea.id);
    expect((await one("SELECT saved_by FROM attendance_day WHERE date = $1", [date])).saved_by).toBe(lea.id);
    const log = await one("SELECT person_id, text, detail FROM attendance_log WHERE date = $1", [date]);
    expect(log).toMatchObject({ person_id: lea.id, detail: { actingPersonId: coach.id } });
    expect(log.text).toMatch(`${lea.name} als ${coach.name} · `);

    const sent = await call("POST", "/feedback", { kind: "idea", text: "Eine Idee dazu", client: { version: "1", userAgent: "test", viewportWidth: 390 } });
    expect(sent.statusCode, sent.body).toBe(201);
    expect((await one("SELECT person_id FROM feedback ORDER BY at DESC LIMIT 1")).person_id).toBe(lea.id);
  });

  it("offers and accepts only what the held roles allow", async () => {
    const coach = await make();
    const head = await make("{head_coach}");
    const admin = await make("{club_admin}");
    const participant = await make("{participant}");
    const noAccount = (await one("INSERT INTO person (name, roles, section) VALUES ('Ohne Login', '{coach}', 'Tu') RETURNING id")).id;
    const other = (await one("INSERT INTO club (slug, name) VALUES ('anderer', 'TV Anderswo') RETURNING id")).id;
    const foreign = (await one("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Fremd', NULL, '{coach}', 'Tu') RETURNING id", [other])).id;
    const call = await session("lea");
    for (const who of [await session(head.username), await session(coach.username)]) expect((await who("PUT", "/me/acting-person", { personId: coach.id })).statusCode).toBe(403);
    for (const id of [admin.id, lea.id, noAccount, participant.id]) expect((await call("PUT", "/me/acting-person", { personId: id })).statusCode, id).toBe(403);
    for (const id of [foreign, randomUUID()]) expect((await call("PUT", "/me/acting-person", { personId: id })).statusCode, id).toBe(404);

    const options = (await call("GET", "/me/acting-options")).json();
    expect(options.roles).toEqual(["coach", "head_coach", "js_coach"]);
    const ids = options.people.map((p: any) => p.id);
    expect(ids).toEqual(expect.arrayContaining([coach.id, head.id]));
    for (const id of [admin.id, lea.id, noAccount, participant.id, foreign]) expect(ids).not.toContain(id);
    expect(Object.keys(options.people[0]).sort()).toEqual(["firstName", "firstNameCt", "groupIds", "id", "lastName", "lastNameCt", "name", "roles"]);
    const regular = await one("SELECT person_id, array_agg(DISTINCT group_id) AS groups FROM regular_coach WHERE person_id = ANY($1) GROUP BY person_id LIMIT 1", [ids]);
    expect(options.people.find((p: any) => p.id === regular.person_id).groupIds.sort()).toEqual(regular.groups.sort());
    expect((await (await session(head.username))("GET", "/me/acting-options")).json()).toEqual({ roles: ["coach"], people: [] });
    expect((await (await session(coach.username))("GET", "/me/acting-options")).json()).toEqual({ roles: [], people: [] });
  });

  it("closes the own account and the platform, but not privacy and leaving the own device", async () => {
    const coach = await make();
    const call = await session("lea");
    await s.db.query("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'geraet-lea', 'android')", [lea.id]);
    await call("PUT", "/me/acting-person", { personId: coach.id });
    const blocked: [Method, string][] = [["PUT", "/account/key"], ["PUT", "/account/password"], ["PUT", "/account/unlocks"], ["DELETE", `/account/unlocks/${randomUUID()}`], ["POST", "/me/email"], ["PUT", "/me/preferences"], ["POST", "/me/devices"], ["GET", "/backups"], ["GET", "/platform/clubs"], ["POST", "/support/session"]];
    for (const [method, url] of blocked) expect((await call(method, url, method === "GET" ? undefined : { token: "geraet-lea", platform: "ios" })).statusCode, `${method} ${url}`).toBe(403);
    expect((await call("GET", "/me", undefined, "v1")).statusCode).toBe(403);
    expect((await one("SELECT person_id, platform FROM push_device WHERE token = 'geraet-lea'"))).toEqual({ person_id: lea.id, platform: "android" });
    expect((await call("DELETE", "/me/devices/geraet-lea")).statusCode).toBe(204);
    expect((await one("SELECT count(*)::int AS n FROM push_device WHERE token = 'geraet-lea'")).n).toBe(0);
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('privacyVersion', '\"9\"')");
    expect((await call("PUT", "/me/privacy", { version: "9" })).statusCode).toBe(204);
    await s.db.query("DELETE FROM platform_setting WHERE key = 'privacyVersion'");
  });

  it("ends with 409 and no write, never as the admin, and every way out stays open", async () => {
    const cases: [string, (a: { id: string }, t: { id: string }) => Promise<unknown>][] = [
      ["admin demoted", (a) => s.db.query("UPDATE person SET roles = '{head_coach}' WHERE id = $1", [a.id])],
      ["target removed", (_a, t) => s.db.query("DELETE FROM person WHERE id = $1", [t.id])],
      ["target promoted", (_a, t) => s.db.query("UPDATE person SET roles = '{coach,club_admin}' WHERE id = $1", [t.id])],
      ["target without coach role", (_a, t) => s.db.query("UPDATE person SET roles = '{participant}' WHERE id = $1", [t.id])],
      ["12 hours over", (a) => s.db.query("UPDATE login_session SET acting_until = now() - interval '1 second' WHERE acting_person_id IS NOT NULL AND account_id = (SELECT account_id FROM person WHERE id = $1)", [a.id])],
    ];
    for (const [name, end] of cases) {
      const admin = await make("{club_admin}");
      const coach = await make();
      const call = await session(admin.username);
      expect((await call("PUT", "/me/acting-person", { personId: coach.id })).statusCode, name).toBe(200);
      expect((await one("SELECT round(extract(epoch FROM acting_until - now()) / 3600) AS h FROM login_session WHERE acting_person_id = $1", [coach.id])).h).toBe("12");
      await end(admin, coach);
      for (const r of [await call("PUT", `/me/absences/${ymd(30)}`, { kind: "A" }), await call("GET", "/me")]) {
        expect([r.statusCode, r.json().code], name).toEqual([409, "acting_ended"]);
      }
      expect((await one("SELECT count(*)::int AS n FROM absence WHERE date = $1 AND person_id = ANY($2)", [ymd(30), [admin.id, coach.id]])).n, name).toBe(0);
      expect((await call("GET", "/me/clubs")).statusCode, name).toBe(200);
      expect((await call("GET", "/me/acting-options")).statusCode, name).toBe(200);
      expect((await call("DELETE", "/me/devices/unbekannt")).statusCode, name).toBe(204);
      expect((await call("DELETE", "/me/acting-role")).statusCode, name).toBe(200);
      expect((await call("GET", "/me")).json().id, name).toBe(admin.id);

      // The other ways out, from a session that is in the ended state again.
      const again = async () => {
        const [a, t] = [await make("{club_admin}"), await make()];
        const c = await session(a.username);
        await c("PUT", "/me/acting-person", { personId: t.id });
        await end(a, t);
        return { c, a };
      };
      const left = await again();
      expect((await left.c("PUT", "/me/club", { clubId: s.clubId })).json().id, name).toBe(left.a.id);
      const out = await again();
      expect((await out.c("DELETE", "/auth/session")).statusCode, name).toBe(204);
    }
  });

  it("switches without an exit, is per session, and logs start and end once each", async () => {
    const [a, b] = [await make(), await make()];
    const call = await session("lea");
    const second = await session("lea");
    const before = await logCount();
    await call("PUT", "/me/acting-person", { personId: a.id });
    expect((await second("GET", "/me")).json()).toMatchObject({ id: lea.id, actingBy: null });
    expect((await call("PUT", "/me/acting-person", { personId: b.id })).json()).toMatchObject({ id: b.id, actingBy: { id: lea.id } });
    expect((await call("PUT", "/me/acting-role", { role: "coach" })).json()).toMatchObject({ id: lea.id, actingBy: null, actingRole: "coach", roles: ["coach"] });
    expect((await call("PUT", "/me/acting-person", { personId: a.id })).json()).toMatchObject({ id: a.id, actingRole: null });
    expect((await call("PUT", "/me/club", { clubId: s.clubId })).json()).toMatchObject({ id: lea.id, actingBy: null });
    await call("PUT", "/me/acting-person", { personId: b.id });
    expect((await call("DELETE", "/auth/session")).statusCode).toBe(204);
    const rows = await logs(before);
    expect(rows.map((r) => [r.action, r.detail.actingPersonId])).toEqual([a, a, b, b, a, a, b, b].map((p, i) => [i % 2 ? "acting.end" : "acting.start", p.id]));
    expect(rows.every((r) => r.person_id === lea.id && r.actor === lea.name)).toBe(true);
    expect(rows.slice(0, 2).map((r) => r.text)).toEqual([`Handelt als ${a.name}`, `Ansicht als ${a.name} beendet`]);
  });

  it("stops acting in a club that was suspended meanwhile", async () => {
    const coach = await make();
    const call = await session("lea");
    for (const path of ["/me/acting-person", "/me/acting-role"]) {
      await call("PUT", "/me/acting-person", { personId: coach.id });
      await s.db.query("UPDATE club SET status = 'suspended' WHERE id = $1", [s.clubId]);
      const other = await call("GET", "/people");
      expect([other.statusCode, other.json().code]).toEqual([409, "club_suspended"]);
      expect((await call("PUT", "/me/acting-person", { personId: coach.id })).statusCode).toBe(409);
      const del = await call("DELETE", path);
      expect(del.statusCode, del.body).toBe(200);
      expect(del.json()).toMatchObject({ id: lea.id, actingBy: null, actingRole: null });
      expect((await one("SELECT count(*)::int AS n FROM login_session WHERE acting_person_id = $1", [coach.id])).n).toBe(0);
      await s.db.query("UPDATE club SET status = 'active' WHERE id = $1", [s.clubId]);
    }
  });

  it("a support session gets no options", async () => {
    const call = await session("lea");
    const grant = randomUUID();
    await s.db.query("INSERT INTO club_grant_log (seq, kind, grant_id, account_id, scopes, until, at, entry, hash) VALUES (1, 'grant', $1, $2, '{1}', '2026-11-15', '2026-11-14', '{}', $3)", [grant, lea.accountId, randomBytes(32)]);
    await s.db.query("UPDATE login_session SET support_grant_id = $1 WHERE account_id = $2", [grant, lea.accountId]);
    expect((await call("GET", "/people")).statusCode).toBe(200);
    const r = await call("GET", "/me/acting-options");
    expect([r.statusCode, r.json().code]).toEqual([403, "forbidden"]);
  });
});
