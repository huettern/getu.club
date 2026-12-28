import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeDeletedClubs } from "../src/clubs.js";
import { withClub } from "../src/db.js";
import { setTransport } from "../src/mail.js";
import { addTime, as, devAuthKey, makeTraining, NOW, setup, ymd } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let n = 0;
const DAY = 86400_000;
const h = (bytes: number) => Buffer.alloc(bytes, 1);
const call = (cookies: object, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) =>
  s.app.inject({ method, url: `/api/v2${url}`, payload, cookies: cookies as Record<string, string>, headers: { "x-forwarded-for": `198.18.0.${++n % 250}` } });
const q = async (sql: string, ...args: unknown[]) => (await s.db.query(sql, args)).rows;
const count = async (table: string, where: string, ...args: unknown[]) => (await q(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, ...args))[0].n as number;

/** An account with the dev password; `join` adds a person to a club, `login` returns its session cookie. */
async function account(email: string, platform = false) {
  const id = (await q("INSERT INTO account (email, email_verified_at, password_hash, pw_salt, pw_ops, pw_mem, platform_admin) SELECT $1, now(), password_hash, pw_salt, pw_ops, pw_mem, $2 FROM account WHERE username = 'marco' RETURNING id", email, platform))[0].id as string;
  return {
    id, email,
    join: async (club: string, roles: string[]) => (await q("INSERT INTO person (club_id, name, roles, section, account_id) VALUES ($1, $2, $3, 'Tu', $4) RETURNING id", club, email.split("@")[0], roles, id))[0].id as string,
    login: async () => ({ getu_session: (await call({}, "POST", "/auth/session", { login: email, authKey: await devAuthKey() })).cookies.find((c) => c.name === "getu_session")!.value }),
  };
}
const club = async (slug: string) => (await q("INSERT INTO club (slug, name) VALUES ($1, $1) RETURNING id", slug))[0].id as string;
const remove = async (cookie: object, deleteClubs?: string[], currentAuthKey?: string) => call(cookie, "POST", "/account/deletion", { currentAuthKey: currentAuthKey ?? (await devAuthKey()), ...(deleteClubs && { deleteClubs }) });

beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async () => {} });
});
afterAll(async () => {
  setTransport(null);
  await s.close();
});

describe("deleting one's own account", () => {
  it("removes what the account holds in every club and keeps the club's records", async () => {
    const other = await club("zweit-club");
    const boss = await account("boss@example.test");
    await boss.join(other, ["coach", "club_admin"]);
    const u = await account("weg@example.test");
    const here = await u.join(s.clubId, ["coach", "head_coach", "participant"]);
    const there = await u.join(other, ["coach"]);
    const cookie = await u.login();
    await u.login();
    await call(cookie, "PUT", "/me/club", { clubId: s.clubId });

    const past = await makeTraining(s.db, ymd(-7), "18:00", [null]);
    const future = await makeTraining(s.db, ymd(7), "18:00", [null]);
    for (const x of [past, future]) await q("UPDATE coach_slot SET person_id = $2, origin = 'claimed' WHERE id = $1", x.slots[0], here);
    const time = await addTime(s.db, future.sessionId);
    await q("INSERT INTO regular_coach (group_id, training_time_id, person_id) SELECT gs.group_id, $2, $3 FROM group_session gs WHERE gs.id = $1", future.groupSessionId, time, here);
    await q("INSERT INTO absence (person_id, date, kind) VALUES ($1, $2, 'A')", here, ymd(3));
    await q("INSERT INTO attendance_day (date, kind, saved_by) VALUES ($1, 'Training', $2)", ymd(-7), here);
    await q("INSERT INTO push_device (person_id, token, platform) VALUES ($1, 'tok', 'android')", here);
    await q("INSERT INTO person_pref (person_id) VALUES ($1)", here);
    await q("INSERT INTO push_sent (person_id, sent_on) VALUES ($1, $2)", here, ymd(-1));
    await q("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $2, $3, $2)", u.id, h(32), h(64));
    await q("INSERT INTO account_unlock (account_id, method, wrapped) VALUES ($1, 'password', $2)", u.id, h(73));
    for (const c of [s.clubId, other]) {
      await q("INSERT INTO club_scope (club_id, scope, epoch) VALUES ($1, 1, 1) ON CONFLICT (club_id, scope) DO UPDATE SET rotate = false", c);
      await q("INSERT INTO club_key_wrap (club_id, scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES ($1, 1, 1, $2, $3, $2, $4)", c, u.id, h(1), h(64));
    }
    await q("INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at) VALUES ('open', $1, $2, $3, 'reset', $4, now() + interval '1 day')", there, u.id, other, u.email);
    await q("INSERT INTO login_attempt (login, failures, since) VALUES ($1, 1, now())", u.email);
    await q("INSERT INTO privacy_acceptance (account_id, version, channel) VALUES ($1, 'p0', 'web')", u.id);
    await q("INSERT INTO platform_audit (account_id, actor, area, action, text) VALUES ($1, $2, 'members', 'x', 'eigener Eintrag'), (NULL, 'System', 'members', 'x', $3)", u.id, u.email, `Mitglied ${u.email} in «zweit-club» geändert`);
    // The gate of an unaccepted agreement does not hold the deletion back.
    await q("INSERT INTO platform_setting (key, value) VALUES ('privacyVersion', '\"p1\"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");

    const r = await remove(cookie);
    expect(r.statusCode, r.body).toBe(204);
    expect(r.cookies.find((c) => c.name === "getu_session")?.value).toBe("");
    await q("DELETE FROM platform_setting WHERE key = 'privacyVersion'");

    for (const [table, col] of [["account", "id"], ["login_session", "account_id"], ["invite", "account_id"], ["account_key", "account_id"], ["account_unlock", "account_id"], ["club_key_wrap", "account_id"]])
      expect(await count(table, `${col} = $1`, u.id), table).toBe(0);
    expect(await count("login_attempt", "login = $1", u.email)).toBe(0);
    for (const table of ["push_device", "person_pref", "push_sent", "regular_coach"]) expect(await count(table, "person_id = $1", here), table).toBe(0);
    expect((await q("SELECT club_id FROM club_scope WHERE rotate AND scope = 1 AND club_id = ANY($1)", [s.clubId, other])).length).toBe(2);
    expect(await q("SELECT person_id, origin FROM coach_slot WHERE id = $1", future.slots[0])).toEqual([{ person_id: null, origin: null }]);
    expect(await q("SELECT person_id, origin FROM coach_slot WHERE id = $1", past.slots[0])).toEqual([{ person_id: here, origin: "claimed" }]);
    expect(await q("SELECT id, account_id, roles FROM person WHERE id = ANY($1) ORDER BY roles", [here, there])).toEqual([
      { id: there, account_id: null, roles: [] }, { id: here, account_id: null, roles: ["participant"] }]);
    expect([await count("absence", "person_id = $1", here), await count("attendance_day", "saved_by = $1", here)]).toEqual([1, 1]);
    expect((await q("SELECT closed_at IS NOT NULL AS closed FROM privacy_acceptance WHERE account_id = $1", u.id))).toEqual([{ closed: true }]);
    expect(await count("audit_log", "action = 'person.delete' AND person_id = ANY($1)", [here, there])).toBe(2);
    expect(await q("SELECT actor, text FROM platform_audit WHERE action = 'x' ORDER BY id")).toEqual([
      { actor: "Gelöschtes Konto", text: "eigener Eintrag" }, { actor: "System", text: "Mitglied Gelöschtes Konto in «zweit-club» geändert" }]);
    expect(await q("SELECT kind, subject, club_id FROM mail_outbox WHERE to_addr = $1", u.email)).toEqual([{ kind: "account_deleted", subject: "Dein Konto ist gelöscht", club_id: null }]);
    expect((await call(cookie, "GET", "/me")).statusCode).toBe(401);
  });

  it("answers last_admin for the clubs without another admin and changes nothing; then deletes such a club after 60 days", async () => {
    const [a, b] = [await club("solo-a"), await club("geteilt-b")];
    const u = await account("chef@example.test");
    const mate = await account("mate@example.test");
    await u.join(a, ["coach", "club_admin"]);
    await u.join(b, ["coach", "club_admin"]);
    const only = await account("nur@example.test");
    await only.join(a, ["coach"]);
    await mate.join(b, ["coach", "club_admin"]);
    const cookie = await u.login();
    const snapshot = async () => [await q("SELECT * FROM person WHERE club_id = ANY($1) ORDER BY id", [a, b]), await q("SELECT * FROM account WHERE id = $1", u.id), await q("SELECT * FROM club WHERE id = ANY($1) ORDER BY id", [a, b]), await count("login_session", "account_id = $1", u.id)];
    const before = await snapshot();
    const r = await remove(cookie);
    expect([r.statusCode, r.json().code, r.json().clubs]).toEqual([409, "last_admin", [{ id: a, name: "solo-a" }]]);
    for (const ids of [[a, b], [b], [randomUUID()]]) expect((await remove(cookie, ids)).statusCode, String(ids)).toBe(400);
    expect(await snapshot()).toEqual(before);

    expect((await remove(cookie, [a])).statusCode).toBe(204);
    const due = new Date(+NOW + 60 * DAY);
    expect(await q("SELECT status, status_reason, delete_after FROM club WHERE id = $1", a)).toEqual([{ status: "suspended", status_reason: "Vom letzten Admin gelöscht", delete_after: due }]);
    expect(await q("SELECT status, delete_after FROM club WHERE id = $1", b)).toEqual([{ status: "active", delete_after: null }]);
    expect(await q("SELECT action, account_id, actor, text FROM platform_audit WHERE target_club_id = $1 AND action = 'club.suspend'", a)).toEqual([{ action: "club.suspend", account_id: null, actor: "Gelöschtes Konto", text: "Verein «solo-a» gesperrt: Vom letzten Admin gelöscht, wird nach 60 Tagen gelöscht" }]);
    expect(await count("platform_audit", "strpos(actor || text || detail::text, $1) > 0", "chef@example.test")).toBe(0);
    await purgeDeletedClubs(s.db, new Date(+due - 1000));
    expect(await count("club", "id = $1", a)).toBe(1);
    await purgeDeletedClubs(s.db, due);
    expect(await count("club", "id = $1", a)).toBe(0);
    expect(await count("person", "club_id = $1", a)).toBe(0);
    expect(await count("account", "id = $1", only.id)).toBe(0); // no club left
    expect(await count("account", "id = $1", mate.id)).toBe(1);
  });

  it("is cancelled by a platform admin who sets the club active", async () => {
    const c = await club("bleibt");
    const u = await account("kurz@example.test");
    await u.join(c, ["coach", "club_admin"]);
    expect((await remove(await u.login(), [c])).statusCode).toBe(204);
    const lea = await as(s.app, "lea", "v2");
    expect(Date.parse((await lea("GET", `/platform/clubs/${c}`)).json().deleteAfter)).toBe(+NOW + 60 * DAY);
    expect((await lea("PATCH", `/platform/clubs/${c}`, { status: "active" })).json()).toMatchObject({ status: "active", deleteAfter: null });
    await purgeDeletedClubs(s.db, new Date(+NOW + 100 * DAY));
    expect(await count("club", "id = $1", c)).toBe(1);
    expect(await count("account", "id = $1", u.id)).toBe(0); // cancelling does not bring the account back
  });

  it("counts a wrong key for the lockout and refuses a legacy hash and acting as a person", async () => {
    const u = await account("vorsicht@example.test");
    await u.join(s.clubId, ["coach"]);
    const cookie = await u.login();
    const wrong = await remove(cookie, undefined, h(32).toString("base64url"));
    expect([wrong.statusCode, wrong.json().code]).toEqual([401, "invalid_credentials"]);
    expect((await q("SELECT failures FROM login_attempt WHERE login = $1", u.email))[0].failures).toBe(1);
    for (let i = 0; i < 4; i++) await remove(cookie, undefined, h(32).toString("base64url"));
    expect((await remove(cookie)).json().code).toBe("login_locked");
    await q("DELETE FROM login_attempt");

    await q("UPDATE account SET password_hash = 'scrypt$old' WHERE id = $1", u.id);
    expect((await remove(cookie)).json().code).toBe("password_upgrade_required");

    const lea = await as(s.app, "lea", "v2");
    const marco = (await q("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco' AND p.club_id = $1", s.clubId))[0].id;
    expect((await lea("PUT", "/me/acting-person", { personId: marco })).statusCode).toBe(200);
    const acting = await lea("POST", "/account/deletion", { currentAuthKey: await devAuthKey() });
    expect([acting.statusCode, acting.json().code]).toEqual([403, "forbidden"]);
    expect(await count("account", "email IN ('lea@getu.test', 'marco@getu.test')")).toBe(2);
    await lea("DELETE", "/me/acting-person");
  });

  it("refuses the only platform admin, and takes the address of a removed member out of the platform log", async () => {
    const lea = await as(s.app, "lea", "v2");
    const alone = await lea("POST", "/account/deletion", { currentAuthKey: await devAuthKey(), deleteClubs: [s.clubId] });
    expect([alone.statusCode, alone.json().code]).toEqual([409, "last_platform_admin"]);
    const u = await account("raus@example.test");
    const person = await u.join(s.clubId, ["coach"]);
    expect((await lea("DELETE", `/platform/clubs/${s.clubId}/members/${person}`)).statusCode).toBe(204);
    expect(await count("account", "id = $1", u.id)).toBe(0);
    expect((await q("SELECT text FROM platform_audit WHERE action = 'member.remove' ORDER BY id DESC LIMIT 1"))[0].text).toMatch(/^Mitglied Gelöschtes Konto aus /);
    // A second platform admin, without any club, may go.
    const pia = await account("zweite@example.test", true);
    expect((await remove(await pia.login())).statusCode).toBe(204);
    expect(await withClub(s.appDb, s.clubId, (c) => c.query("SELECT 1 FROM mail_outbox WHERE to_addr = $1", [pia.email]).then((r) => r.rowCount))).toBe(0);
  });
});
