import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { migrate, migrationFiles, type Migration } from "../src/db.js";
import { packets } from "../src/packets.js";
import { hashPassword } from "../src/password.js";
import { assertTestUrl } from "./helpers.js";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://getu_test:getu_test@127.0.0.1:54329/getu_test";
const dir = new URL("../migrations/", import.meta.url);
// These tests were written for the 030 schema, and the packet migrations 031 and 032 have their own tests below.
const to030 = (all: Migration[]) => all.filter((f) => f.name < "031");
const to038 = (all: Migration[]) => all.filter((f) => f.name < "039");
const to042 = (all: Migration[]) => all.filter((f) => f.name < "043");

let admin: pg.Pool, db: pg.Pool, schema: string;
beforeAll(async () => {
  assertTestUrl(URL_);
  admin = new pg.Pool({ connectionString: URL_, max: 1 });
  schema = `t_${randomUUID().replace(/-/g, "")}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  db = new pg.Pool({ connectionString: URL_, options: `-c search_path=${schema}` });
});
afterAll(async () => {
  await db.end();
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
});

/** A pool on the migrated schema `sc` with the one club preset, for direct SQL (club columns default from it). */
async function inClub(p: pg.Pool, sc: string) {
  const club = (await p.query("SELECT id FROM club")).rows[0].id;
  return new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc} -c app.club_id=${club}` });
}

// Builds a schema at 030 with the one club, loads data through `setup` on a pool scoped to the club, and hands both pools to `run`.
async function at030(setup: (q: pg.Pool) => Promise<void>, run: (p: pg.Pool, q: pg.Pool) => Promise<void>, upTo = to030) {
  const sc = `t_${randomUUID().replace(/-/g, "")}`;
  await admin.query(`CREATE SCHEMA ${sc}`);
  const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
  try {
    await migrate(p, upTo);
    const q = await inClub(p, sc);
    try {
      await setup(q);
      await run(p, q);
    } finally {
      await q.end();
    }
  } finally {
    await p.end();
    await admin.query(`DROP SCHEMA ${sc} CASCADE`);
  }
}
const one = async (q: pg.Pool, sql: string, args: unknown[] = []) => (await q.query(sql, args)).rows[0].id as string;
const rows = async (q: pg.Pool, sql: string) => (await q.query(sql)).rows;

describe("migrations 002_trainingsplan and 003_halls_colors", () => {
  it("moves a demonstrator database over: same number of group sessions and coach slots as trainings and slots", async () => {
    // schema as the demonstrator left it (001 only), with demonstrator-shaped data
    await db.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
    await db.query(readFileSync(new URL("001_init.sql", dir), "utf8"));
    await db.query("INSERT INTO schema_migration VALUES ('001_init.sql')");
    const person = async (name: string) => (await db.query("INSERT INTO person (name, username, roles, section) VALUES ($1, $1, '{coach}', 'Tu') RETURNING id", [name])).rows[0].id;
    const [anna, berta] = [await person("anna"), await person("berta")];
    const groups: string[] = [];
    for (const [name, section, hall] of [["Tu 1", "Tu", "Turnhalle"], ["Ti 1", "Ti", " turnhalle "]]) { // the same hall, spelled two ways
      groups.push((await db.query("INSERT INTO training_group (name, level, section, coaches_needed, start_time, end_time, hall) VALUES ($1, 'K1', $2, 1, '18:00', '20:00', $3) RETURNING id", [name, section, hall])).rows[0].id);
    }
    let trainings = 0, slots = 0;
    // 2 groups x 10 Mondays and Fridays; the Ti group once with other times; one cancelled
    for (const [gi, g] of groups.entries()) {
      for (let i = 0; i < 10; i++) {
        const date = new Date(Date.parse("2026-09-14T00:00:00Z") + (i % 2 ? 4 : 0) * 86400_000 + Math.floor(i / 2) * 7 * 86400_000).toISOString().slice(0, 10);
        const start = gi === 1 && i === 9 ? "17:15" : "18:00";
        const t = (await db.query("INSERT INTO training (date, group_id, start_time, end_time, hall, status, disciplines) VALUES ($1, $2, $3, '20:00', $4, $5, $6) RETURNING id", [date, g, start, gi === 1 ? " turnhalle " : "Turnhalle", i === 3 ? "cancelled" : "planned", i % 2 ? ["Ba", "Re"] : []])).rows[0].id;
        trainings++;
        await db.query("INSERT INTO coach_slot (training_id, person_id, origin) VALUES ($1, $2, 'regular')", [t, i % 2 ? anna : berta]);
        await db.query("INSERT INTO coach_slot (training_id) VALUES ($1)", [t]);
        slots += 2;
      }
    }
    await db.query("INSERT INTO day_note (date, text) VALUES ('2026-09-28', 'Herbstferien'), ('2026-10-02', 'Herbstferien')");
    await db.query("INSERT INTO absence (person_id, date, kind) VALUES ($1, '2026-09-21', 'A')", [anna]);

    await migrate(db, to030); // runs 002 and 003
    expect((await db.query("SELECT name FROM schema_migration ORDER BY name")).rows.map((r) => r.name)).toEqual(readdirSync(dir).sort().filter((f) => f < "031"));

    const n = async (sql: string) => (await db.query(sql)).rows[0].n;
    expect(await n("SELECT count(*)::int AS n FROM group_session")).toBe(trainings);
    expect(await n("SELECT count(*)::int AS n FROM coach_slot")).toBe(slots);
    expect(await n("SELECT count(*)::int AS n FROM session")).toBe(trainings);
    expect(await n("SELECT count(*)::int AS n FROM coach_slot WHERE person_id IS NOT NULL")).toBe(trainings);
    expect(await n("SELECT count(*)::int AS n FROM group_session WHERE status = 'cancelled'")).toBe(2);
    expect(await n("SELECT count(*)::int AS n FROM group_session WHERE cardinality(disciplines) = 2")).toBe(10);
    // each group became a training with the times its trainings really used; sessions point at them
    expect(await n("SELECT count(*)::int AS n FROM training")).toBe(2);
    expect(await n("SELECT count(*)::int AS n FROM training_time")).toBe(2 + 3); // Mon+Fri each, plus the one 17:15 Friday of Ti 1
    expect(await n("SELECT count(*)::int AS n FROM session WHERE training_time_id IS NULL OR edited")).toBe(0);
    expect(await n("SELECT count(*)::int AS n FROM calendar_entry WHERE no_training = false AND training_id IS NULL")).toBe(2);
    expect(await n("SELECT count(*)::int AS n FROM absence")).toBe(1);
    expect((await db.query("SELECT to_regclass('day_note') AS t, to_regclass('legacy_training') AS l")).rows[0]).toEqual({ t: null, l: null });
    expect((await db.query("SELECT rotation, per_session FROM training_group LIMIT 1")).rows[0]).toEqual({ rotation: [], per_session: 0 });
    // 003: "Turnhalle" and " turnhalle " become one hall with one of each discipline; every time and session points at it
    expect((await db.query("SELECT name, resources FROM hall")).rows).toEqual([{ name: "Turnhalle", resources: { Ba: 1, Re: 1, Bo: 1, SSB: 0, SR: 1, Sp: 1 } }]); // 003 wrote Ri, 013 renamed it, 029 added SSB
    expect(await n("SELECT count(*)::int AS n FROM session WHERE hall_id IS NOT NULL")).toBe(trainings);
    expect(await n("SELECT count(*)::int AS n FROM training_time WHERE hall_id IS NOT NULL")).toBe(5);
    expect(await n("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = current_schema() AND column_name IN ('hall', 'valid_from', 'valid_to')")).toBe(0);
    expect((await db.query("SELECT DISTINCT color FROM training")).rows).toEqual([{ color: "petrol" }]);
  });

  it("007 and 008 add the gymnast columns and the attendance tables", async () => {
    await at030(async () => {}, async (p) => {
      const cols = (await p.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()")).rows.map((r) => `${r.table_name}.${r.column_name}`);
      for (const c of ["person.gymnast_group_id", "person.gymnast_archived", "attendance_day.kind", "attendance_day.saved_by", "attendance_leader.person_id", "attendance_group.recorded_by", "attendance.group_id", "attendance_log.detail"]) expect(cols).toContain(c);
    });
  });

  it("009 moves production-shaped data: usernames stay, open links get a purpose, logins keep working", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await p.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
      for (const f of readdirSync(dir).sort().filter((f) => f < "009")) {
        await p.query(readFileSync(new URL(f, dir), "utf8"));
        await p.query("INSERT INTO schema_migration VALUES ($1)", [f]);
      }
      const person = async (name: string, hash: string | null) => (await p.query("INSERT INTO person (name, username, password_hash, roles, section) VALUES ($1, $2, $3, '{coach}', 'Tu') RETURNING id", [name, name.toLowerCase(), hash])).rows[0].id;
      const [anna, berta] = [await person("Anna", await hashPassword("ein-passwort-123")), await person("Berta", null)];
      await p.query("INSERT INTO invite (token_hash, person_id, expires_at) VALUES ('h-anna', $1, now() + interval '1 day'), ('h-berta', $2, now() + interval '1 day')", [anna, berta]);
      await p.query("INSERT INTO login_attempt (username, failures, since) VALUES ('ghost', 2, now())");
      await p.query("INSERT INTO audit_log (actor, area, action, text) VALUES ('x', 'auth', 'a', 't')");

      await migrate(p, to030);
      await migrate(p, to030); // a second run changes nothing
      const q = await inClub(p, sc);

      expect((await q.query("SELECT token_hash, purpose, email FROM invite ORDER BY token_hash")).rows).toEqual([{ token_hash: "h-anna", purpose: "reset", email: null }, { token_hash: "h-berta", purpose: "invite", email: null }]);
      expect((await q.query("SELECT a.username, a.email, a.email_verified_at, a.password_hash IS NOT NULL AS pw FROM person p JOIN account a ON a.id = p.account_id ORDER BY p.name")).rows).toEqual([
        { username: "anna", email: null, email_verified_at: null, pw: true }, { username: "berta", email: null, email_verified_at: null, pw: false },
      ]);
      expect((await q.query("SELECT login, failures FROM login_attempt")).rows).toEqual([{ login: "ghost", failures: 2 }]);
      expect((await q.query("SELECT value FROM platform_setting WHERE key = 'usernameLoginUntil'")).rows[0].value).toMatch(/^\d{4}-\d\d-\d\d$/);
      await q.query("INSERT INTO audit_log (actor, area, action, text) VALUES ('System', 'mail', 'mail.failed', 't')");
      await expect(q.query("INSERT INTO account (email) VALUES ('ANNA@x.ch'), ('anna@x.ch')")).rejects.toThrow(/account_email_lower/);
      for (const t of ["mail_outbox", "feedback"]) expect((await q.query("SELECT to_regclass($1) AS t", [t])).rows[0].t).toBe(t);

      // the old username login still works through the unchanged endpoint
      const app = buildApp(p, { appEnv: "test", trustProxy: "", publicUrl: "http://localhost:8080", version: "x", buildDate: "", backupDir: "", dump: [], mailEnabled: false, smtpHost: "", smtpPort: 1025, smtpUser: "", smtpPassword: "", mailFrom: "" });
      expect((await app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: "anna", password: "ein-passwort-123" } })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: "anna", password: "falsch" } })).statusCode).toBe(401);
      expect((await q.query("SELECT failures FROM login_attempt WHERE login = 'anna'")).rows[0].failures).toBe(1);
      await app.close();
      await q.end();
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("migration 013_rename_ri_to_sr", () => {
  it("rewrites every stored Ri (production-shaped data at 012), twice over, and the app works afterwards", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await p.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
      for (const f of readdirSync(dir).sort().filter((f) => f < "013")) {
        await p.query(readFileSync(new URL(f, dir), "utf8"));
        await p.query("INSERT INTO schema_migration VALUES ($1)", [f]);
      }
      const ring = ["Ba", "Re", "Bo", "Ri", "Sp"];
      await p.query("INSERT INTO discipline (code, name, pos) SELECT c, c, i FROM unnest($1::text[]) WITH ORDINALITY AS x(c, i)", [ring]);
      const person = (await p.query("INSERT INTO person (name, username, roles, section) VALUES ('anna', 'anna', '{coach}', 'Tu') RETURNING id")).rows[0].id;
      const tr = (await p.query("INSERT INTO training (name, pos) VALUES ('Tu', 0) RETURNING id")).rows[0].id;
      const g = (await p.query("INSERT INTO training_group (training_id, name, level, coaches_needed, rotation, per_session, pos) VALUES ($1, 'G', 'K1', 1, $2, 3, 0) RETURNING id", [tr, ["Sp", "Ri", "Ba", "Re", "Bo"]])).rows[0].id;
      const hall = (await p.query("INSERT INTO hall (name, resources) VALUES ('Aussen', '{\"Ba\":0,\"Re\":2,\"Bo\":0,\"Ri\":3,\"Sp\":0}') RETURNING id")).rows[0].id;
      const s = (await p.query("INSERT INTO session (training_id, date, start_time, end_time, hall_id) VALUES ($1, '2026-11-16', '18:00', '20:00', $2) RETURNING id", [tr, hall])).rows[0].id;
      await p.query("INSERT INTO group_session (session_id, group_id, disciplines) VALUES ($1, $2, $3)", [s, g, ["Bo", "Ri", "Sp"]]);
      await p.query("INSERT INTO element (id, title, apparatus) VALUES (1, 'a', 'Ri'), (2, 'b', 'Bo'), (3, 'c', NULL)");
      await p.query("INSERT INTO element_list (kind, name, apparatus, updated_by) VALUES ('routine', 'r', 'Ri', $1)", [person]);
      await p.query("INSERT INTO hall (name) VALUES ('Default')"); // column default at 012 still names Ri

      await migrate(p, to030);
      await migrate(p, to030);
      const c = await inClub(p, sc);
      await c.query(readFileSync(new URL("013_rename_ri_to_sr.sql", dir), "utf8")); // the SQL itself is idempotent

      const q = async (sql: string) => (await c.query(sql)).rows;
      expect(await q("SELECT code FROM discipline ORDER BY pos")).toEqual(["Ba", "Re", "Bo", "SSB", "SR", "Sp"].map((code) => ({ code })));
      expect(await q("SELECT rotation FROM training_group")).toEqual([{ rotation: ["Sp", "SR", "Ba", "Re", "Bo"] }]);
      expect(await q("SELECT disciplines FROM group_session")).toEqual([{ disciplines: ["Bo", "SR", "Sp"] }]);
      expect(await q("SELECT name, resources FROM hall ORDER BY name")).toEqual([
        { name: "Aussen", resources: { Ba: 0, Re: 2, Bo: 0, SSB: 0, SR: 3, Sp: 0 } }, { name: "Default", resources: { Ba: 1, Re: 1, Bo: 1, SSB: 0, SR: 1, Sp: 1 } }]);
      expect(await q("SELECT id, apparatus FROM element ORDER BY id")).toEqual([{ id: 1, apparatus: "SR" }, { id: 2, apparatus: "Bo" }, { id: 3, apparatus: null }]);
      expect(await q("SELECT apparatus FROM element_list")).toEqual([{ apparatus: "SR" }]);
      await expect(c.query("INSERT INTO element (id, title, apparatus) VALUES (9, 'x', 'Ri')")).rejects.toThrow(/element_apparatus_check/);
      await expect(c.query("INSERT INTO element_list (kind, name, apparatus, updated_by) VALUES ('list', 'x', 'Ri', $1)", [person])).rejects.toThrow(/element_list_apparatus_check/);
      await c.query("INSERT INTO hall (name) VALUES ('New')");
      expect((await q("SELECT resources FROM hall WHERE name = 'New'"))[0].resources).toEqual({ Ba: 1, Re: 1, Bo: 1, SR: 1, Sp: 1 }); // 013 was just re-run: its default predates SSB

      // the app code runs on the migrated data (through 032 too): a rotation with SR validates and the hall resources read back in v1 spelling
      await c.query("DELETE FROM discipline"); // this test's names are placeholders, which 032 would refuse (tested below)
      await migrate(p);
      const app = buildApp(p, { appEnv: "test", trustProxy: "", publicUrl: "http://localhost:8080", version: "x", buildDate: "", backupDir: "", dump: [], mailEnabled: false, smtpHost: "", smtpPort: 1025, smtpUser: "", smtpPassword: "", mailFrom: "" });
      await c.query("UPDATE account SET password_hash = $1 WHERE id = $2", [await hashPassword("ein-passwort-123"), person]);
      await c.query("UPDATE person SET roles = '{club_admin}' WHERE id = $1", [person]);
      const login = await app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: "anna", password: "ein-passwort-123" } });
      const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0] };
      expect((await app.inject({ method: "GET", url: "/api/v1/disciplines", headers })).json().map((d: any) => d.code)).toEqual(["Ba", "Re", "Bo", "SSB", "SR", "Sp"]);
      expect((await app.inject({ method: "GET", url: "/api/v1/halls", headers })).json().find((h: any) => h.name === "Aussen").resources).toEqual({ Ba: 0, Re: 2, Bo: 0, SSB: 0, SR: 3, Sp: 0 });
      expect((await app.inject({ method: "PATCH", url: `/api/v1/groups/${g}`, headers, payload: { rotation: ["SR", "Sp"], perSession: 2 } })).statusCode).toBe(200);
      expect((await app.inject({ method: "PATCH", url: `/api/v1/groups/${g}`, headers, payload: { rotation: ["Ri"] } })).statusCode).toBe(400);
      await app.close();
      await c.end();
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("migration 014_multi_club", () => {
  it("keeps every row, gives each the one club, and moves logins to accounts", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await p.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
      for (const f of readdirSync(dir).sort().filter((f) => f < "014")) {
        await p.query(readFileSync(new URL(f, dir), "utf8"));
        await p.query("INSERT INTO schema_migration VALUES ($1)", [f]);
      }
      const one = async (sql: string, args: unknown[] = []) => (await p.query(sql, args)).rows[0].id;
      // production-shaped data at 013: an admin with a login, a coach with a suggested address only, a gymnast without a login
      const hash = await hashPassword("ein-passwort-123");
      const lea = await one("INSERT INTO person (name, username, email, email_verified_at, password_hash, roles, section, last_login_at) VALUES ('Lea', 'lea', 'lea@x.ch', now(), $1, '{coach,head_coach,admin}', 'Tu', now()) RETURNING id", [hash]);
      const kai = await one("INSERT INTO person (name, email, roles, section) VALUES ('Kai', 'kai@x.ch', '{coach}', 'Tu') RETURNING id");
      const max = await one("INSERT INTO person (name, roles, section) VALUES ('Max', '{gymnast}', 'Tu') RETURNING id");
      await p.query("INSERT INTO discipline (code, name, pos) VALUES ('Ba', 'Barren', 0)");
      const hall = await one("INSERT INTO hall (name) VALUES ('Halle') RETURNING id");
      const tr = await one("INSERT INTO training (name, pos) VALUES ('Tu', 0) RETURNING id");
      const tt = await one("INSERT INTO training_time (training_id, weekday, start_time, end_time, hall_id) VALUES ($1, 1, '18:00', '20:00', $2) RETURNING id", [tr, hall]);
      const g = await one("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'G', 'K1', 1, 0) RETURNING id", [tr]);
      await p.query("INSERT INTO regular_coach (group_id, training_time_id, person_id) VALUES ($1, $2, $3)", [g, tt, lea]);
      const x = await one("INSERT INTO session (training_id, training_time_id, date, start_time, end_time, hall_id) VALUES ($1, $2, '2026-12-07', '18:00', '20:00', $3) RETURNING id", [tr, tt, hall]);
      const gs = await one("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2) RETURNING id", [x, g]);
      await p.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, 'regular'), ($1, NULL, NULL)", [gs, lea]);
      await p.query("INSERT INTO absence (person_id, date, kind) VALUES ($1, '2026-12-07', 'A')", [kai]);
      await p.query("INSERT INTO calendar_entry (from_date, to_date, label) VALUES ('2026-12-24', '2026-12-26', 'Weihnachten')");
      await p.query("INSERT INTO attendance_day (date, kind) VALUES ('2026-12-07', 'Training')");
      await p.query("INSERT INTO attendance_leader (date, person_id) VALUES ('2026-12-07', $1)", [lea]);
      await p.query("INSERT INTO attendance_group (date, group_id) VALUES ('2026-12-07', $1)", [g]);
      await p.query("INSERT INTO attendance (date, person_id, group_id) VALUES ('2026-12-07', $1, $2)", [max, g]);
      await p.query("INSERT INTO attendance_log (date, person_id, group_id, text) VALUES ('2026-12-07', $1, $2, 't')", [lea, g]);
      await p.query("INSERT INTO element_pictogram (sha256, png, thumb, bytes) VALUES ('h1', '\\x00', '\\x00', 1)");
      await p.query("INSERT INTO element (id, title, apparatus, pictogram) VALUES (1, 'E', 'Bo', 'h1'), (2, 'F', NULL, NULL)");
      await p.query("INSERT INTO element_import (person_id, file_sha256, summary) VALUES ($1, 'f', '{}')", [lea]);
      await p.query("INSERT INTO element_hint (element_id, author_id, body) VALUES (1, $1, 'Tipp')", [lea]);
      const list = await one("INSERT INTO element_list (kind, name, updated_by) VALUES ('list', 'L', $1) RETURNING id", [lea]);
      await p.query("INSERT INTO element_list_item (list_id, position, element_id) VALUES ($1, 1, 1)", [list]);
      await p.query("INSERT INTO element_list_assignee (list_id, person_id) VALUES ($1, $2)", [list, max]);
      await p.query("INSERT INTO setting (key, value) VALUES ('clubName', '\"TV Ärgste Dörfer\"'), ('sessionDays', '14'), ('loginNotice', '\"Hallo\"'), ('lastBackup', '{}')");
      await p.query("INSERT INTO audit_log (person_id, actor, area, action, text) VALUES ($1, 'Lea', 'system', 'x', 't')", [lea]);
      await p.query("INSERT INTO mail_outbox (kind, to_addr, subject, text_body, html_body) VALUES ('invite', 'a@b.ch', 's', 't', 'h')");
      await p.query("INSERT INTO feedback (person_id, kind, text, env) VALUES ($1, 'bug', 'text', 'test')", [kai]);
      await p.query("INSERT INTO login_session (token_hash, person_id, expires_at) VALUES ('s1', $1, now() + interval '1 day')", [lea]);
      await p.query("INSERT INTO invite (token_hash, person_id, expires_at) VALUES ('i1', $1, now() + interval '1 day')", [kai]);
      await p.query("INSERT INTO login_attempt (login, failures, since) VALUES ('ghost', 1, now())");

      const tables = (await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY 1", [sc])).rows.map((r) => r.table_name as string);
      const count = async (t: string) => Number((await p.query(`SELECT count(*) FROM ${t}`)).rows[0].count);
      const before = Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await count(t)])));
      expect(before.person).toBe(3);

      await migrate(p, to030);
      const club = (await p.query("SELECT id, slug, name FROM club")).rows;
      expect(club).toEqual([{ id: expect.any(String), slug: "tv-rgste-d-rfer", name: "TV Ärgste Dörfer" }]);

      // same rows in every table that existed; setting split in three places (club name, platform keys; the old club texts of the login page stay unread)
      const after = Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await count(t)])));
      for (const t of tables) if (t !== "setting" && t !== "schema_migration") expect(after[t], t).toBe(before[t]);
      expect(after.setting + (await count("platform_setting")) + 1 /* clubName is club.name */).toBe(before.setting);
      expect((await p.query("SELECT key FROM setting")).rows).toEqual([{ key: "loginNotice" }]);
      expect((await p.query("SELECT key FROM platform_setting ORDER BY key")).rows.map((r) => r.key)).toEqual(["lastBackup", "sessionDays", "usernameLoginUntil"]);

      // every club table has the club on every row; the global ones have no club_id or may have NULL
      const withClubCol = (await p.query("SELECT table_name FROM information_schema.columns WHERE table_schema = $1 AND column_name = 'club_id' ORDER BY 1", [sc])).rows.map((r) => r.table_name as string);
      expect(withClubCol).toHaveLength(28 + 3 + 1 + 2 + 2); // 28 club tables, 3 from 020 (push_device, person_pref, push_sent), attendance_driver from 023, js_course and js_course_group from 025, login_session and invite
      for (const t of withClubCol.filter((t) => t !== "login_session" && t !== "invite")) {
        expect((await p.query(`SELECT count(*)::int AS n FROM ${t} WHERE club_id IS DISTINCT FROM $1`, [club[0].id])).rows[0].n, t).toBe(0);
        expect((await p.query("SELECT relrowsecurity AND relforcerowsecurity AS on FROM pg_class WHERE oid = $1::regclass", [t])).rows[0].on, t).toBe(true);
      }
      expect((await p.query("SELECT count(*)::int AS n FROM login_session WHERE club_id = $1 AND account_id = $2", [club[0].id, lea])).rows[0].n).toBe(1);

      // logins moved: one account per person with login data (the gymnast has none); the admin is platform admin and club admin
      expect((await p.query("SELECT a.username, a.email, a.email_verified_at IS NOT NULL AS verified, a.password_hash IS NOT NULL AS pw, a.platform_admin, p.roles FROM person p JOIN account a ON a.id = p.account_id ORDER BY p.name")).rows).toEqual([
        { username: null, email: "kai@x.ch", verified: false, pw: false, platform_admin: false, roles: ["coach"] },
        { username: "lea", email: "lea@x.ch", verified: true, pw: true, platform_admin: true, roles: ["coach", "head_coach", "club_admin"] },
      ]);
      expect((await p.query("SELECT account_id FROM person WHERE id = $1", [max])).rows[0].account_id).toBeNull();
      expect((await p.query("SELECT account_id, person_id FROM invite")).rows).toEqual([{ account_id: kai, person_id: kai }]);
      expect((await p.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'person' AND column_name IN ('username', 'email', 'password_hash', 'email_verified_at', 'last_login_at', 'login_locked')", [sc])).rows[0].n).toBe(0);
      // the element catalogue keys carry the club: the same STV id can exist in a second club
      const b = (await p.query("INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id")).rows[0].id;
      await p.query("INSERT INTO element (club_id, id, title) VALUES ($1, 1, 'E in B')", [b]);
      await p.query("INSERT INTO hall (club_id, name) VALUES ($1, 'Halle')", [b]);
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("migration 022_js_number_unique", () => {
  it("refuses a duplicate J+S number in one club, then makes the number unique per club", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await p.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
      for (const f of readdirSync(dir).sort().filter((f) => f < "022")) {
        await p.query(readFileSync(new URL(f, dir), "utf8"));
        await p.query("INSERT INTO schema_migration VALUES ($1)", [f]);
      }
      const club = (await p.query("SELECT id FROM club")).rows[0].id;
      const other = (await p.query("INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id")).rows[0].id;
      const add = (c: string, name: string, js: string | null) => p.query("INSERT INTO person (club_id, name, roles, section, js_number) VALUES ($1, $2, '{gymnast}', 'Tu', $3)", [c, name, js]);
      await add(club, "Anna", "1234567");
      await add(club, "Berta", "1234567");
      await expect(migrate(p, to030)).rejects.toThrow(/1234567 is held by 2 people/);
      await p.query("UPDATE person SET js_number = NULL WHERE name = 'Berta'");
      await migrate(p, to030);
      await add(other, "Clara", "1234567"); // another club may hold it
      await expect(add(club, "Dora", "1234567")).rejects.toThrow(/person_club_js_number/);
      await add(club, "Eva", null);
      await add(club, "Fia", null); // no number: no limit
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("migration 023_leitung_per_group", () => {
  it("moves day leaders to groups: slot holders to their groups, the others to every recorded group", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await p.query("CREATE TABLE schema_migration (name text PRIMARY KEY)");
      for (const f of readdirSync(dir).sort().filter((f) => f < "023")) {
        await p.query(readFileSync(new URL(f, dir), "utf8"));
        await p.query("INSERT INTO schema_migration VALUES ($1)", [f]);
      }
      const q = await inClub(p, sc);
      const one = async (sql: string, args: unknown[] = []) => (await q.query(sql, args)).rows[0].id as string;
      const person = (name: string) => one("INSERT INTO person (name, roles, section) VALUES ($1, '{coach}', 'Tu') RETURNING id", [name]);
      const [anna, berta, dora] = [await person("Anna"), await person("Berta"), await person("Dora")];
      const tr = await one("INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
      const hall = await one("INSERT INTO hall (name) VALUES ('H') RETURNING id");
      const group = (name: string) => one("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'x', 1, 0) RETURNING id", [tr, name]);
      const [g1, g2, g3] = [await group("G1"), await group("G2"), await group("G3")];
      const D = "2026-12-07", E = "2026-12-08";
      const x = await one("INSERT INTO session (training_id, date, start_time, end_time, hall_id) VALUES ($1, $2, '18:00', '19:00', $3) RETURNING id", [tr, D, hall]);
      for (const g of [g1, g2]) { // Anna holds a slot in G1 and G2 on D
        const gs = await one("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2) RETURNING id", [x, g]);
        await q.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, 'regular')", [gs, anna]);
      }
      await q.query("INSERT INTO attendance_day (date, kind) VALUES ($1, 'Training'), ($2, 'Training')", [D, E]);
      // D: G1 and G3 are recorded (G2, Anna's second slot, is not: she still leads it through her slot); Berta has no slot. E: Dora leads, but no group was recorded.
      await q.query("INSERT INTO attendance_group (date, group_id) VALUES ($1, $2), ($1, $3)", [D, g1, g3]);
      await q.query("INSERT INTO attendance_leader (date, person_id) VALUES ($1, $2), ($1, $3), ($4, $5)", [D, anna, berta, E, dora]);

      await migrate(p, to030);
      const rows = (await q.query("SELECT l.date::text AS date, pe.name AS person, g.name AS \"group\", l.function FROM attendance_leader l JOIN person pe ON pe.id = l.person_id JOIN training_group g ON g.id = l.group_id ORDER BY 1, 2, 3")).rows;
      expect(rows).toEqual([
        { date: D, person: "Anna", group: "G1", function: "leiter" }, { date: D, person: "Anna", group: "G2", function: "leiter" },
        { date: D, person: "Berta", group: "G1", function: "leiter" }, { date: D, person: "Berta", group: "G3", function: "leiter" },
      ]);
      // Dora led on a day without a recorded group: no group to go to, dropped
      expect(rows.some((r) => r.person === "Dora")).toBe(false);
      // the new shape: one row per group and person, Lagertag and durations allowed, Fahrt table in place
      await expect(q.query("INSERT INTO attendance_leader (date, group_id, person_id) VALUES ($1, $2, $3)", [D, g1, anna])).rejects.toThrow(/attendance_leader_pkey/);
      await q.query("UPDATE attendance_day SET kind = 'Lagertag' WHERE date = $1", [D]);
      await q.query("UPDATE attendance_day SET kind = 'Trainingstag', duration_min = 240 WHERE date = $1", [E]);
      await q.query("INSERT INTO attendance_driver (date, person_id) VALUES ($1, $2)", [D, anna]);
      await expect(q.query("UPDATE person SET coach_function = 'chef' WHERE id = $1", [anna])).rejects.toThrow(/coach_function/);
      await q.end();
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("the migration runner", () => {
  it("numbers every file once across the core and the packets, and lists them in lexical order", () => {
    const names = migrationFiles().map((f) => f.name);
    expect(names).toEqual([...names].sort());
    expect(names.slice(-12)).toEqual(["050_contests.sql", "051_feedback_sealed.sql", "052_acting_person.sql", "053_log_ids.sql", "054_registration.sql", "055_account_deletion.sql", "056_invite_by_club.sql", "057_push_device_session.sql", "058_planning_absences.sql", "059_join_links.sql", "060_api_keys.sql", "061_calendar_feeds.sql"]);
  });

  it("refuses a repeated number and a missing packet folder", () => {
    const root = mkdtempSync(join(tmpdir(), "getu-mig-"));
    const put = (d: string, f: string) => { mkdirSync(join(root, d), { recursive: true }); writeFileSync(join(root, d, f), "SELECT 1;"); };
    put("apps/api/migrations", "001_a.sql");
    const at = pathToFileURL(`${root}/`);
    expect(() => migrationFiles(["x"], at)).toThrow(/migrations folder .*packets\/x\/migrations\/ is missing/);
    put("packets/x/migrations", "002_b.sql");
    expect(migrationFiles(["x"], at).map((f) => f.name)).toEqual(["001_a.sql", "002_b.sql"]);
    put("packets/x/migrations", "002_c.sql");
    expect(() => migrationFiles(["x"], at)).toThrow(/share the number of 002_c.sql/);
    put("packets/x/migrations", "Bad Name.sql");
    expect(() => migrationFiles(["x"], at)).toThrow(/Bad Name.sql does not match/);
  });

  it("has the migrations folder of every registered packet in the image (the Dockerfile copies it into the runtime stage)", () => {
    const runtime = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8").split(/^FROM /m).pop()!;
    for (const id of Object.keys(packets)) expect(runtime).toContain(`COPY packets/${id}/migrations packets/${id}/migrations\n`);
  });
});

describe("migrations 031_getu_group and 032_packets", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../../packets/getu/manifest.json", import.meta.url), "utf8"));

  const disciplines = (q: pg.Pool, rename: Record<string, string> = {}) =>
    q.query("INSERT INTO discipline (code, name, pos) SELECT c, n, i FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS x(c, n, i)", [
      ["Ba", "Re", "Bo", "SSB", "SR", "Sp"],
      ["Barren", "Reck", "Boden", "Schulstufenbarren", "Schaukelringe", "Sprung"].map((n) => rename[n] ?? n),
    ]);
  // Adds a training with one group and a hall with the given resources, which every case needs.
  async function plan(q: pg.Pool, resources: object, rotation = ["Sp", "SR", "Ba"]) {
    const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
    const g = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, rotation, per_session, pos) VALUES ($1, 'G', 'x', 1, $2, 2, 0) RETURNING id", [tr, rotation]);
    await q.query("INSERT INTO hall (name, resources) VALUES ('H', $1)", [JSON.stringify(resources)]);
    return { tr, g };
  }

  it("the expected discipline rows of 032 are the manifest's", () => {
    const sql = readFileSync(new URL("032_packets.sql", dir), "utf8");
    const rows = [...sql.matchAll(/'([A-Z]+)\|([^']+)'/g)].map((m) => [m[1], m[2]]);
    expect(rows).toEqual(manifest.resourceTypes.map((r: { code: string }) => [r.code, manifest.terms.de[`resource.${r.code}`]]));
  });

  it.each([
    ["two resource keys that collide once upper-cased", (q: pg.Pool) => plan(q, { Ba: 1, BA: 2 }), /hall [0-9a-f-]+: resource keys collide/],
    ["an unknown resource key", (q: pg.Pool) => plan(q, { Ba: 1, Xx: 2 }), /hall [0-9a-f-]+ has the resource code "Xx"/],
    ["an unknown code in a rotation", (q: pg.Pool) => plan(q, {}, ["Ba", "Xx"]), /training_group .* has the resource code "Xx"/],
    ["a NULL element in a rotation", (q: pg.Pool) => plan(q, {}, ["Ba", null as unknown as string]), /training_group .* has the resource code "<NULL>"/],
    ["discipline rows that differ from the manifest", async (q: pg.Pool) => { await plan(q, {}); await disciplines(q, { Reck: "Stange" }); }, /discipline rows differ from the GeTu manifest: .*Re\|Stange/],
  ])("%s: raises, and the 030 schema stays intact", async (_name, setup, message) => {
    await at030(setup as (q: pg.Pool) => Promise<void>, async (p, q) => {
      await expect(migrate(p)).rejects.toThrow(message);
      expect((await q.query("SELECT max(name) AS m FROM schema_migration")).rows[0].m).toBe("030_push_ios.sql");
      expect((await q.query("SELECT to_regclass('packet_getu_group') AS t")).rows[0].t).toBeNull();
      const cols = (await q.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN ('training_group', 'group_session', 'club', 'training')")).rows.map((r) => r.column_name);
      expect(cols).toEqual(expect.arrayContaining(["rotation", "per_session", "disciplines"]));
      expect(cols).not.toContain("packets");
      expect(cols).not.toContain("packet");
    });
  });

  it("moves ugly data in one run: upper-cased codes, a packet row per group, people untouched", async () => {
    await at030(async (q) => {
      await disciplines(q);
      const { tr, g } = await plan(q, { Ba: 1, Re: 2, Bo: 0, SSB: 0, SR: 1, Sp: 1 });
      const g2 = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos, archived) VALUES ($1, 'G2', 'x', 1, 1, true) RETURNING id", [tr]); // empty rotation, archived
      await q.query("INSERT INTO hall (name, resources) VALUES ('Leer', '{}'), ('Teil', '{\"SR\":3}')");
      const hall = await one(q, "SELECT id FROM hall WHERE name = 'H'");
      const x = await one(q, "INSERT INTO session (training_id, date, start_time, end_time, hall_id) VALUES ($1, '2026-09-14', '18:00', '19:00', $2) RETURNING id", [tr, hall]);
      await q.query("INSERT INTO group_session (session_id, group_id, disciplines) VALUES ($1, $2, '{Bo,SSB,Sp}'), ($1, $3, '{}')", [x, g, g2]);
      // Ugly people rows: a group id on a person without the gymnast role, an archived gymnast and a gymnast without a group.
      await q.query("INSERT INTO person (name, roles, section, gymnast_group_id) VALUES ('Leiter', '{coach}', 'Tu', $1)", [g]);
      await q.query("INSERT INTO person (name, roles, section, gymnast_group_id, gymnast_archived) VALUES ('Alt', '{gymnast}', 'Ti', $1, true)", [g]);
      await q.query("INSERT INTO person (name, roles, section) VALUES ('Ohne', '{gymnast}', 'Tu')");
    }, async (p, q) => {
      await migrate(p);
      const rows = async (sql: string) => (await q.query(sql)).rows;
      expect(await rows("SELECT g.name, k.rotation, k.per_session FROM packet_getu_group k JOIN training_group g ON g.id = k.group_id ORDER BY g.name")).toEqual([
        { name: "G", rotation: ["SP", "SR", "BA"], per_session: 2 }, { name: "G2", rotation: [], per_session: 0 }]);
      expect(await rows("SELECT resources FROM group_session ORDER BY cardinality(resources) DESC")).toEqual([{ resources: ["BO", "SSB", "SP"] }, { resources: [] }]);
      expect(await rows("SELECT name, resources FROM facility ORDER BY name")).toEqual([
        { name: "H", resources: { BA: 1, RE: 2, BO: 0, SSB: 0, SR: 1, SP: 1 } }, { name: "Leer", resources: {} }, { name: "Teil", resources: { SR: 3 } }]);
      expect(await rows("SELECT packets FROM club")).toEqual([{ packets: ["getu"] }]);
      expect(await rows("SELECT DISTINCT packet FROM training")).toEqual([{ packet: "getu" }]);
      expect((await rows("SELECT to_regclass('discipline') AS t"))[0].t).toBeNull();
      expect(await rows("SELECT name, participant_archived, EXISTS (SELECT 1 FROM participation x WHERE x.person_id = person.id) AS grouped FROM person ORDER BY name")).toEqual([
        { name: "Alt", participant_archived: true, grouped: true }, { name: "Leiter", participant_archived: false, grouped: true }, { name: "Ohne", participant_archived: false, grouped: false }]);
      // The new shape holds: the facility default is the manifest's, a group's row goes with the group, and the CHECKs refuse bad rows.
      await q.query("INSERT INTO facility (name) VALUES ('Neu')");
      expect((await rows("SELECT resources FROM facility WHERE name = 'Neu'"))[0].resources).toEqual({ BA: 1, RE: 1, BO: 1, SSB: 0, SR: 1, SP: 1 });
      await expect(q.query("UPDATE packet_getu_group SET per_session = 9")).rejects.toThrow(/packet_getu_group_per_session/);
      await expect(q.query("UPDATE club SET packets = '{getu,other}'")).rejects.toThrow(/club_packets_v1/);
      await q.query("UPDATE club SET features = '{trainingsplan}'");
      await expect(q.query("UPDATE club SET packets = '{}', features = '{trainingsplan,elements}'")).rejects.toThrow(/club_packets_features/);
      const g3 = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ((SELECT id FROM training), 'G3', 'x', 1, 2) RETURNING id");
      await q.query("INSERT INTO packet_getu_group (group_id, rotation, per_session) VALUES ($1, '{BA}', 1)", [g3]);
      await q.query("DELETE FROM training_group WHERE id = $1", [g3]);
      expect(await rows("SELECT 1 FROM packet_getu_group")).toHaveLength(2);
    });
  });

  it("032 refuses to run without a packet row per group", async () => {
    await at030(async (q) => { await plan(q, {}); }, async (p, q) => {
      await expect(migrate(p, (all) => all.filter((f) => f.name < "031" || f.name.startsWith("032")))).rejects.toThrow(/032 needs packet_getu_group/);
      expect((await q.query("SELECT max(name) AS m FROM schema_migration")).rows[0].m).toBe("030_push_ios.sql");
    });
  });

  it("032 refuses to run when packet_getu_group exists with another row count", async () => {
    await at030(async (q) => { await plan(q, {}); }, async (p, q) => {
      await expect(migrate(p, (all) => all.filter((f) => f.name < "031" || f.name.startsWith("032")))).rejects.toThrow(/032 needs packet_getu_group/);
      await q.query("CREATE TABLE packet_getu_group (club_id uuid, group_id uuid)");
      await expect(migrate(p, (all) => all.filter((f) => f.name < "031" || f.name.startsWith("032")))).rejects.toThrow(/032 needs packet_getu_group/);
      expect((await q.query("SELECT max(name) AS m FROM schema_migration")).rows[0].m).toBe("030_push_ios.sql");
    });
  });

  it("raises as an owner without BYPASSRLS, because row security would hide every row, and leaves the 030 schema intact", async () => {
    const owner = `mig_owner_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const url = new URL(URL_);
    url.username = owner;
    url.password = "owner";
    await admin.query(`CREATE ROLE ${owner} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'owner'`);
    const saved = process.env.DB_APP_PASSWORD;
    delete process.env.DB_APP_PASSWORD; // Setting a role password needs CREATEROLE, which the owner lacks.
    try {
      await at030(async (q) => { await plan(q, { Ba: 1 }); }, async (p, q) => {
        const sc = (await q.query("SELECT current_schema() AS s")).rows[0].s;
        await q.query(`DO $$ DECLARE t text; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = '${sc}' LOOP EXECUTE format('ALTER TABLE %I.%I OWNER TO ${owner}', '${sc}', t); END LOOP; END $$`);
        await q.query(`ALTER SCHEMA ${sc} OWNER TO ${owner}`);
        const o = new pg.Pool({ connectionString: url.toString(), options: `-c search_path=${sc}` });
        try {
          await expect(migrate(o)).rejects.toThrow(/row-level security/);
        } finally {
          await o.end();
        }
        expect((await q.query("SELECT max(name) AS m FROM schema_migration")).rows[0].m).toBe("030_push_ios.sql");
        expect((await q.query("SELECT to_regclass('packet_getu_group') AS t")).rows[0].t).toBeNull();
      });
    } finally {
      if (saved !== undefined) process.env.DB_APP_PASSWORD = saved;
      await admin.query(`DROP OWNED BY ${owner}`);
      await admin.query(`DROP ROLE ${owner}`);
    }
  });
});

describe("migration 033_facility", () => {
  it("moves ugly data in one run: every reference, archived and empty halls keep their ids, and no hall name is left", async () => {
    const ids: Record<string, string> = {};
    await at030(async (q) => {
      await q.query("INSERT INTO discipline (code, name, pos) VALUES ('Ba', 'Barren', 0), ('Re', 'Reck', 1), ('Bo', 'Boden', 2), ('SSB', 'Schulstufenbarren', 3), ('SR', 'Schaukelringe', 4), ('Sp', 'Sprung', 5)");
      const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
      ids.used = await one(q, "INSERT INTO hall (name) VALUES ('Benutzt') RETURNING id");
      ids.archived = await one(q, "INSERT INTO hall (name, archived) VALUES ('Alt', true) RETURNING id");
      ids.empty = await one(q, "INSERT INTO hall (name, resources) VALUES ('Leer', '{}') RETURNING id");
      ids.unused = await one(q, "INSERT INTO hall (name) VALUES ('Frei') RETURNING id");
      await q.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, hall_id) VALUES ($1, 1, '18:00', '19:00', $2)", [tr, ids.archived]);
      await q.query("INSERT INTO session (training_id, date, start_time, end_time, hall_id) VALUES ($1, '2026-09-14', '18:00', '19:00', $2)", [tr, ids.used]);
      await q.query("INSERT INTO calendar_entry (from_date, to_date, label, no_training, hall_id, kind) VALUES ('2026-09-14', '2026-09-20', 'zu', true, $1, 'hall_closed')", [ids.empty]);
      await q.query("INSERT INTO calendar_entry (from_date, to_date, label) VALUES ('2026-12-24', '2026-12-26', 'ohne')"); // no facility
      const other = await one(q, "INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id");
      await q.query("INSERT INTO hall (club_id, name) VALUES ($1, 'Alt')", [other]); // the same name in another club
    }, async (p, q) => {
      await migrate(p);
      expect(await rows(q, "SELECT id, name, archived, resources FROM facility WHERE club_id = (SELECT id FROM club WHERE slug <> 'b') ORDER BY name")).toEqual([
        { id: ids.archived, name: "Alt", archived: true, resources: { BA: 1, RE: 1, BO: 1, SSB: 0, SR: 1, SP: 1 } },
        { id: ids.used, name: "Benutzt", archived: false, resources: { BA: 1, RE: 1, BO: 1, SSB: 0, SR: 1, SP: 1 } },
        { id: ids.unused, name: "Frei", archived: false, resources: { BA: 1, RE: 1, BO: 1, SSB: 0, SR: 1, SP: 1 } },
        { id: ids.empty, name: "Leer", archived: false, resources: {} }]);
      expect(await rows(q, "SELECT facility_id FROM training_time")).toEqual([{ facility_id: ids.archived }]);
      expect(await rows(q, "SELECT facility_id FROM session")).toEqual([{ facility_id: ids.used }]);
      expect(await rows(q, "SELECT facility_id, kind FROM calendar_entry ORDER BY label")).toEqual([{ facility_id: null, kind: "event" }, { facility_id: ids.empty, kind: "hall_closed" }]); // the kind value stays until the v1 contract step
      // nothing is called hall any more: table, columns, constraints and indexes
      expect(await rows(q, `SELECT to_regclass('hall') AS t`)).toEqual([{ t: null }]);
      expect(await rows(q, `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name LIKE '%hall%'`)).toEqual([]);
      expect(await rows(q, `SELECT conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname LIKE '%hall%'`)).toEqual([]);
      expect((await rows(q, `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname = 'calendar_entry_kind_check'`))[0].d).toContain("hall_closed"); // the kind value stays
      expect(await rows(q, `SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname LIKE '%hall%'`)).toEqual([]);
      // the foreign keys still hold, on the club and the facility
      expect(await rows(q, `SELECT conname, (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = conrelid AND a.attnum = ANY (conkey)) AS cols FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname LIKE '%\\_facility\\_id\\_club\\_fkey' ORDER BY 1`)).toEqual(
        ["calendar_entry", "session", "training_time"].map((t) => ({ conname: `${t}_facility_id_club_fkey`, cols: "{club_id,facility_id}" })));
      await expect(q.query("DELETE FROM facility WHERE id = $1", [ids.used])).rejects.toThrow(/session_facility_id_club_fkey/);
      await expect(q.query("DELETE FROM facility WHERE id = $1", [ids.archived])).rejects.toThrow(/training_time_facility_id_club_fkey/);
      await expect(q.query("DELETE FROM facility WHERE id = $1", [ids.empty])).rejects.toThrow(/calendar_entry_facility_id_club_fkey/);
      await expect(q.query("INSERT INTO facility (name) VALUES ('Alt')")).rejects.toThrow(/facility_name_key/);
      await q.query("DELETE FROM facility WHERE id = $1", [ids.unused]);
    });
  });
});

describe("migration 034_participation", () => {
  it("moves ugly data in one run: every group id is copied, the role becomes participant, and the old columns are gone", async () => {
    const ids: Record<string, string> = {};
    await at030(async (q) => {
      await q.query("INSERT INTO discipline (code, name, pos) VALUES ('Ba', 'Barren', 0), ('Re', 'Reck', 1), ('Bo', 'Boden', 2), ('SSB', 'Schulstufenbarren', 3), ('SR', 'Schaukelringe', 4), ('Sp', 'Sprung', 5)");
      const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
      ids.g1 = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'G1', 'x', 1, 0) RETURNING id", [tr]);
      ids.g2 = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos, archived) VALUES ($1, 'G2', 'x', 1, 1, true) RETURNING id", [tr]);
      const add = (name: string, roles: string, group: string | null, archived = false) =>
        one(q, "INSERT INTO person (name, roles, section, gymnast_group_id, gymnast_archived) VALUES ($1, $2::text[], 'Tu', $3, $4) RETURNING id", [name, roles, group, archived]);
      ids.plain = await add("Plain", "{gymnast}", ids.g1);
      ids.archived = await add("Archiviert", "{gymnast}", ids.g1, true);
      ids.inArchivedGroup = await add("Altgruppe", "{gymnast}", ids.g2);
      ids.coachWithGroup = await add("Leiter", "{coach}", ids.g1); // a group id on a person without the gymnast role
      ids.both = await add("Beides", "{coach,gymnast}", ids.g2);
      ids.none = await add("Ohne", "{gymnast}", null);
      const other = await one(q, "INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id");
      const trB = await one(q, "INSERT INTO training (club_id, name, pos) VALUES ($1, 'TB', 0) RETURNING id", [other]);
      ids.gB = await one(q, "INSERT INTO training_group (club_id, training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'GB', 'x', 1, 0) RETURNING id", [other, trB]);
      ids.pB = await one(q, "INSERT INTO person (club_id, name, roles, section, gymnast_group_id) VALUES ($1, 'Bea', '{gymnast}', 'Tu', $2) RETURNING id", [other, ids.gB]);
    }, async (p, q) => {
      await migrate(p);
      expect(await rows(q, "SELECT p.name, x.group_id, p.club_id = x.club_id AS same FROM participation x JOIN person p ON p.id = x.person_id ORDER BY p.name")).toEqual([
        { name: "Altgruppe", group_id: ids.g2, same: true }, { name: "Archiviert", group_id: ids.g1, same: true }, { name: "Beides", group_id: ids.g2, same: true },
        { name: "Bea", group_id: ids.gB, same: true }, { name: "Leiter", group_id: ids.g1, same: true }, { name: "Plain", group_id: ids.g1, same: true }].sort((a, b) => a.name.localeCompare(b.name)));
      expect(await rows(q, "SELECT name, roles, participant_archived FROM person ORDER BY name")).toEqual([
        { name: "Altgruppe", roles: ["participant"], participant_archived: false }, { name: "Archiviert", roles: ["participant"], participant_archived: true },
        { name: "Bea", roles: ["participant"], participant_archived: false }, { name: "Beides", roles: ["coach", "participant"], participant_archived: false },
        { name: "Leiter", roles: ["coach"], participant_archived: false }, { name: "Ohne", roles: ["participant"], participant_archived: false }, { name: "Plain", roles: ["participant"], participant_archived: false }]);
      expect(await rows(q, "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'person' AND (column_name LIKE 'gymnast%')")).toEqual([]);
      expect(await rows(q, "SELECT col_description('participation'::regclass, a.attnum) AS c FROM pg_attribute a WHERE a.attrelid = 'participation'::regclass AND a.attnum > 0 ORDER BY a.attnum")).toEqual([{ c: "class: structure" }, { c: "class: structure" }, { c: "class: structure" }]);
      // a group or a person takes its rows along, and a row cannot cross clubs
      await expect(q.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [ids.none, ids.gB])).rejects.toThrow(/participation_club_id_group_id_fkey/);
      await expect(q.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [ids.pB, ids.g1])).rejects.toThrow(/participation_club_id_person_id_fkey/);
      await expect(q.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [ids.plain, ids.g2])).rejects.toThrow(/participation_one_group/);
      await q.query("DELETE FROM person WHERE id = $1", [ids.plain]);
      await q.query("DELETE FROM training_group WHERE id = $1", [ids.g2]);
      expect(await rows(q, "SELECT p.name FROM participation x JOIN person p ON p.id = x.person_id WHERE p.club_id = x.club_id AND x.club_id = (SELECT id FROM club WHERE slug <> 'b') ORDER BY 1")).toEqual([{ name: "Archiviert" }, { name: "Leiter" }]);
    });
  });
});

describe("migration 035_getu_elements", () => {
  const TABLES = ["element", "element_abbreviation", "element_hint", "element_import", "element_list", "element_list_assignee", "element_list_item", "element_pictogram"];
  const plan = async (q: pg.Pool) => {
    await q.query("INSERT INTO discipline (code, name, pos) VALUES ('Ba', 'Barren', 0), ('Re', 'Reck', 1), ('Bo', 'Boden', 2), ('SSB', 'Schulstufenbarren', 3), ('SR', 'Schaukelringe', 4), ('Sp', 'Sprung', 5)");
    const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
    const g = await one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'G', 'x', 1, 0) RETURNING id", [tr]);
    const p = await one(q, "INSERT INTO person (name, roles, section) VALUES ('Karin', '{coach}', 'Tu') RETURNING id");
    return { g, p };
  };

  it("moves ugly data in one run: tables prefixed, apparatus upper case, every name and class carried along", async () => {
    const ids: Record<string, string> = {};
    await at030(async (q) => {
      const { g, p } = await plan(q);
      await q.query("INSERT INTO element_pictogram (sha256, png, thumb, bytes) VALUES ('aa', 'x', 'y', 1)");
      for (const [i, a] of ["Bo", "Re", "Ba", "SSB", "SR", "Sp", null].entries()) await q.query("INSERT INTO element (id, title, apparatus, pictogram) VALUES ($1, $2, $3, $4)", [i + 1, `E${i + 1}`, a, i === 0 ? "aa" : null]);
      await q.query("INSERT INTO element_abbreviation (abbr, expansion) VALUES ('zz', 'zzz')");
      await q.query("INSERT INTO element_hint (element_id, author_id, body) VALUES (1, $1, 'Tipp')", [p]);
      await q.query("INSERT INTO element_import (person_id, file_sha256, summary) VALUES ($1, 'f', '{}')", [p]);
      ids.routine = await one(q, "INSERT INTO element_list (kind, name, apparatus, category, updated_by) VALUES ('routine', 'Boden', 'Bo', 'K5', $1) RETURNING id", [p]);
      ids.list = await one(q, "INSERT INTO element_list (kind, name, apparatus, updated_by) VALUES ('list', 'Alles', NULL, $1) RETURNING id", [p]);
      for (const l of [ids.routine, ids.list]) await q.query("INSERT INTO element_list_item (list_id, position, element_id, note) VALUES ($1, 1, 1, 'n'), ($1, 2, 3, NULL)", [l]);
      await q.query("INSERT INTO element_list_assignee (list_id, person_id) VALUES ($1, $2)", [ids.routine, p]);
      await q.query("INSERT INTO element_list_assignee (list_id, group_id) VALUES ($1, $2)", [ids.list, g]);
      const other = await one(q, "INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id");
      await q.query("INSERT INTO element (club_id, id, title, apparatus) VALUES ($1, 1, 'B1', 'SR')", [other]); // the same catalogue id in another club
    }, async (p, q) => {
      await migrate(p);
      expect(await rows(q, "SELECT id, apparatus FROM packet_getu_element WHERE title NOT LIKE 'B%' ORDER BY id")).toEqual(
        ["BO", "RE", "BA", "SSB", "SR", "SP", null].map((apparatus, i) => ({ id: i + 1, apparatus })));
      expect(await rows(q, "SELECT name, apparatus FROM packet_getu_element_list ORDER BY name")).toEqual([{ name: "Alles", apparatus: null }, { name: "Boden", apparatus: "BO" }]);
      expect(await rows(q, "SELECT count(*)::int AS n FROM packet_getu_element_list_item")).toEqual([{ n: 4 }]);
      expect(await rows(q, "SELECT count(*)::int AS n FROM packet_getu_element_list_assignee")).toEqual([{ n: 2 }]);
      // nothing is called element any more: tables, constraints, indexes, sequences
      expect(await rows(q, `SELECT relname FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname ~ '^element'`)).toEqual([]);
      expect(await rows(q, `SELECT conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname ~ '^element'`)).toEqual([]);
      expect(await rows(q, `SELECT to_regclass('packet_getu_' || t) IS NOT NULL AS ok FROM unnest($1::text[]) t`.replace("$1", `ARRAY[${TABLES.map((t) => `'${t}'`)}]`))).toEqual(TABLES.map(() => ({ ok: true })));
      // the upper-case CHECKs
      for (const t of ["element", "element_list"]) {
        await expect(q.query(`UPDATE packet_getu_${t} SET apparatus = 'Bo' WHERE apparatus = 'BO'`)).rejects.toThrow(new RegExp(`packet_getu_${t}_apparatus_check`));
        await q.query(`UPDATE packet_getu_${t} SET apparatus = 'SP' WHERE apparatus = 'BO'`);
      }
      // a class on every column
      expect(await rows(q, `SELECT c.relname, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relname ~ '^packet_getu_element' AND c.relkind = 'r' AND coalesce(col_description(c.oid, a.attnum), '') !~ '^class: (meta|structure|club_words|personal|js)$'`)).toEqual([]);
      // row security, policies and grants survive the rename
      expect(await rows(q, `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced, (SELECT count(*)::int FROM pg_policy o WHERE o.polrelid = c.oid AND o.polname = 'club_isolation') AS pol,
          (SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) FROM information_schema.role_table_grants g WHERE g.table_schema = current_schema() AND g.table_name = c.relname AND g.grantee = 'getu_app') AS grants
        FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace AND c.relname ~ '^packet_getu_element' AND c.relkind = 'r' ORDER BY 1`)).toEqual(
        TABLES.map((t) => ({ relname: `packet_getu_${t}`, rls: true, forced: true, pol: 1, grants: "DELETE,INSERT,SELECT,UPDATE" })).sort((a, b) => (a.relname < b.relname ? -1 : 1)));
      // the foreign keys still hold
      await expect(q.query("DELETE FROM packet_getu_element WHERE id = 1")).rejects.toThrow(/packet_getu_element_hint_club_id_element_id_fkey/);
      await q.query("DELETE FROM packet_getu_element_list WHERE id = $1", [ids.list]);
      expect(await rows(q, "SELECT count(*)::int AS n FROM packet_getu_element_list_item")).toEqual([{ n: 2 }]); // the items of a list go with it
    });
  });

  it("raises on an apparatus that is not a GeTu code, naming the row, and leaves the 030 schema intact", async () => {
    let row = "";
    await at030(async (q) => {
      const { p } = await plan(q);
      await q.query("ALTER TABLE element_list DROP CONSTRAINT element_list_apparatus_check"); // 030 refuses it, a restored dump from before 013 might not
      row = (await q.query("INSERT INTO element_list (kind, name, apparatus, updated_by) VALUES ('list', 'Alt', 'Ri', $1) RETURNING club_id || '/' || id AS k", [p])).rows[0].k;
    }, async (p, q) => {
      await expect(migrate(p)).rejects.toThrow(`element_list ${row} has the apparatus "Ri"`);
      expect((await q.query("SELECT max(name) AS m FROM schema_migration")).rows[0].m).toBe("030_push_ios.sql");
      expect(await rows(q, "SELECT to_regclass('element') IS NOT NULL AS old, to_regclass('packet_getu_element') IS NULL AS no_new")).toEqual([{ old: true, no_new: true }]);
    });
  });
});

describe("migration 039_person_names", () => {
  it("splits on any whitespace, keeps full last names, computes each club alone and ends with the triggers", async () => {
    let second = "";
    await at030(
      async (q) => {
        for (const n of ["Lea Zimmermann", "Lea Meier", "  Anna \t Muster \n Frei ", "Solo"]) await q.query("INSERT INTO person (name, roles, section) VALUES ($1, '{coach}', 'Tu')", [n]);
      },
      async (p) => {
        // a second club with the same first name, written on the owner connection without a club scope
        second = (await p.query("INSERT INTO club (slug, name) VALUES ('zweiter', 'Zweiter') RETURNING id")).rows[0].id;
        await p.query("INSERT INTO person (club_id, name, roles, section) VALUES ($1, 'Lea Ruf', '{coach}', 'Tu')", [second]);
        await migrate(p);
        const r = (await p.query("SELECT club_id = $1 AS other, name, first_name, last_name FROM person ORDER BY other, last_name", [second])).rows;
        expect(r).toEqual([
          { other: false, name: "Solo", first_name: "Solo", last_name: "" },
          { other: false, name: "Lea M.", first_name: "Lea", last_name: "Meier" },
          { other: false, name: "Anna", first_name: "Anna", last_name: "Muster Frei" },
          { other: false, name: "Lea Z.", first_name: "Lea", last_name: "Zimmermann" },
          { other: true, name: "Lea", first_name: "Lea", last_name: "Ruf" }, // the first club's Leas do not touch it
        ]);
        expect((await p.query("SELECT tgname FROM pg_trigger WHERE tgrelid = 'person'::regclass AND NOT tgisinternal ORDER BY 1")).rows.map((x) => x.tgname)).toEqual(["person_names_lock", "person_names_sync", "person_split_name", "person_split_name_seal"]);
        expect((await p.query("SELECT current_setting('getu.names_sync', true) AS f")).rows[0].f).not.toBe("on");
      },
      to038,
    );
  });
});

describe("migration 041_group_color", () => {
  it("leaves existing groups without colour and the CHECK refuses anything but a key or #rrggbb", async () => {
    await at030(
      async (q) => {
        const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
        await q.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, 'G', 'x', 1, 0)", [tr]);
      },
      async (p, q) => {
        await migrate(p);
        expect(await rows(q, "SELECT color FROM training_group")).toEqual([{ color: null }]);
        await q.query("UPDATE training_group SET color = '#a1b2c3'");
        for (const bad of ["plum", "#A1B2C3", "#fff", "#a1b2c3\n"]) await expect(q.query("UPDATE training_group SET color = $1", [bad]), bad).rejects.toThrow(/training_group_color_check/);
      },
      (all) => all.filter((f) => f.name < "041"),
    );
  });
});

describe("migration 042_attendance_session", () => {
  it("gives every row the group's earliest planned session of its date and keeps a day without one as a day row", async () => {
    const ids: Record<string, string> = {};
    await at030(async (q) => {
      const hall = await one(q, "INSERT INTO hall (name) VALUES ('H') RETURNING id");
      const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id");
      const group = (name: string) => one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'x', 1, 0) RETURNING id", [tr, name]);
      const [g1, g2, g3, g4] = [await group("G1"), await group("G2"), await group("G3"), await group("G4")];
      const person = async (name: string) => one(q, "INSERT INTO person (name, roles, section) VALUES ($1, '{coach}', 'Tu') RETURNING id", [name]); // before the attendance key was (date, person)
      const session = (date: string, start: string, status = "planned") => one(q, "INSERT INTO session (training_id, date, start_time, end_time, hall_id, status) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [tr, date, start, `${start.slice(0, 2)}:59`, hall, status]);
      const gs = (x: string, g: string, status = "planned") => q.query("INSERT INTO group_session (session_id, group_id, status) VALUES ($1, $2, $3)", [x, g, status]);
      const D = "2026-12-07", E = "2026-12-08", F = "2026-12-09";
      // a group with two planned sessions on D, and G4 whose earlier group session is cancelled
      ids.early = await session(D, "17:00"); ids.late = await session(D, "19:00");
      for (const x of [ids.early, ids.late]) await gs(x, g1);
      await gs(ids.early, g4, "cancelled"); await gs(ids.late, g4);
      // a day with only a cancelled session, and a day without any session
      ids.cancelled = await session(E, "17:00", "cancelled");
      await gs(ids.cancelled, g2);
      ids.person = await person("P3");
      for (const [d, g, who] of [[D, g1, await person("P1")], [D, g4, await person("P4")], [E, g2, await person("P2")], [F, g3, ids.person]]) {
        await q.query("INSERT INTO attendance_group (date, group_id) VALUES ($1, $2)", [d, g]);
        await q.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3)", [d, who, g]);
        await q.query("INSERT INTO attendance_leader (date, group_id, person_id) VALUES ($1, $2, $3)", [d, g, who]);
      }
      Object.assign(ids, { g1, g2, g3, g4 });
      // a second club with a session of its own
      const other = await one(q, "INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id");
      const trB = await one(q, "INSERT INTO training (club_id, name, pos) VALUES ($1, 'TB', 0) RETURNING id", [other]);
      const hallB = await one(q, "INSERT INTO hall (club_id, name) VALUES ($1, 'HB') RETURNING id", [other]);
      ids.gB = await one(q, "INSERT INTO training_group (club_id, training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'GB', 'x', 1, 0) RETURNING id", [other, trB]);
      ids.sB = await one(q, "INSERT INTO session (club_id, training_id, date, start_time, end_time, hall_id) VALUES ($1, $2, $3, '17:00', '17:59', $4) RETURNING id", [other, trB, D, hallB]);
      await q.query("INSERT INTO group_session (club_id, session_id, group_id) VALUES ($1, $2, $3)", [other, ids.sB, ids.gB]);
    }, async (p, q) => {
      // a second pool on the same schema, to hear the NOTICE
      const notices: string[] = [];
      const p2 = new pg.Pool({ connectionString: URL_, options: `-c search_path=${(await p.query("SELECT current_schema() AS s")).rows[0].s}` });
      p2.on("connect", (c) => c.on("notice", (m) => notices.push(m.message)));
      await migrate(p2);
      await p2.end();
      expect(notices).toContain("attendance per session: attendance_group: 2 day rows; attendance: 2 day rows; attendance_leader: 2 day rows;");
      const want = [["G1", ids.early], ["G2", null], ["G3", null], ["G4", ids.late]];
      for (const t of ["attendance_group", "attendance", "attendance_leader"])
        expect(await rows(q, `SELECT g.name, r.session_id FROM ${t} r JOIN training_group g ON g.id = r.group_id ORDER BY g.name`), t).toEqual(want.map(([name, session_id]) => ({ name, session_id })));
      // a person is in one row per session, and one day row per date; the keys compare nulls equal
      await expect(q.query("INSERT INTO attendance (date, person_id, group_id) VALUES ('2026-12-09', $1, $2)", [ids.person, ids.g3])).rejects.toThrow(/attendance_session_key/);
      await expect(q.query("INSERT INTO attendance_group (date, group_id) VALUES ('2026-12-09', $1)", [ids.g3])).rejects.toThrow(/attendance_group_session_key/);
      await expect(q.query("INSERT INTO attendance_leader (date, group_id, person_id) VALUES ('2026-12-09', $1, $2)", [ids.g3, ids.person])).rejects.toThrow(/attendance_leader_session_key/);
      // a row's group is in its session and its date is the session's
      await expect(q.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ('2026-12-07', $1, $2, $3)", [ids.late, ids.person, ids.g2])).rejects.toThrow(/attendance_session_fkey/);
      await expect(q.query("INSERT INTO attendance_group (date, session_id, group_id) VALUES ('2026-12-10', $1, $2)", [ids.late, ids.g1])).rejects.toThrow(/attendance_group_session_date_fkey/);
      // a row cannot name a session or group of another club
      await expect(q.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ('2026-12-07', $1, $2, $3)", [ids.sB, ids.person, ids.g1])).rejects.toThrow(/attendance_session_(date_)?fkey/);
      await expect(q.query("INSERT INTO attendance_group (date, session_id, group_id) VALUES ('2026-12-07', $1, $2)", [ids.sB, ids.g1])).rejects.toThrow(/attendance_group_session_(date_)?fkey/);
      await expect(q.query("INSERT INTO attendance_leader (date, session_id, group_id, person_id) VALUES ('2026-12-07', $1, $2, $3)", [ids.sB, ids.g1, ids.person])).rejects.toThrow(/attendance_leader_session_(date_)?fkey/);
      // no cascade: a session with attendance is never deleted
      await expect(q.query("DELETE FROM session WHERE id = $1", [ids.early])).rejects.toThrow(/violates foreign key constraint/);
      expect(await rows(q, "SELECT col_description('attendance'::regclass, a.attnum) AS c FROM pg_attribute a WHERE a.attrelid = 'attendance'::regclass AND a.attname = 'session_id'")).toEqual([{ c: "class: structure" }]);
    });
  });
});

describe("migration 043_js_course_time", () => {
  it("copies a course to the slots of its groups' times and of its sessions, names a course cut by group, and keeps each club's rows apart", async () => {
    const ids: Record<string, string> = {};
    await at030(async (q) => {
      const hall = await one(q, "INSERT INTO facility (name) VALUES ('H') RETURNING id");
      const tr = await one(q, "INSERT INTO training (name, pos) VALUES ('T1', 0) RETURNING id");
      const tr2 = await one(q, "INSERT INTO training (name, pos) VALUES ('T2', 1) RETURNING id");
      const group = (t: string, name: string) => one(q, "INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'x', 1, 0) RETURNING id", [t, name]);
      const [g1, g2, g3] = [await group(tr, "G1"), await group(tr, "G2"), await group(tr2, "G3")];
      const time = (t: string, weekday: number, start: string) => one(q, "INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, $5) RETURNING id", [t, weekday, start, "21:00", hall]);
      const mon = await time(tr, 1, "18:00");
      await time(tr2, 3, "17:00");
      const session = async (t: string, g: string, date: string, start: string, tt: string | null) => {
        const x = await one(q, "INSERT INTO session (training_id, training_time_id, date, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, '21:00', $5) RETURNING id", [t, tt, date, start, hall]);
        await q.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2)", [x, g]);
        return x;
      };
      // 2026-12-08 is a Tuesday: a one-off, a session whose time was deleted (Friday 17:00), a moved session of the Monday time (on a Wednesday), and one outside the period
      await session(tr, g1, "2026-12-08", "19:00", null);
      await session(tr, g1, "2026-12-11", "17:00", null);
      await session(tr, g1, "2026-12-09", "20:00", mon);
      await session(tr, g1, "2027-06-01", "10:00", null);
      await session(tr, g2, "2026-12-07", "18:00", mon); // the group the course does not name
      await session(tr2, g3, "2026-12-09", "17:00", null);
      ids.cut = await one(q, "INSERT INTO js_course (name, date_from, date_to) VALUES ('Cut', '2026-12-01', '2026-12-31') RETURNING id");
      ids.whole = await one(q, "INSERT INTO js_course (name, date_from, date_to) VALUES ('Whole', '2026-12-01', '2026-12-31') RETURNING id");
      await q.query("INSERT INTO js_course_group (course_id, group_id) VALUES ($1, $2), ($3, $4)", [ids.cut, g1, ids.whole, g3]);
      Object.assign(ids, { tr, tr2 });
      // a second club with a course of its own
      const other = await one(q, "INSERT INTO club (slug, name) VALUES ('b', 'B') RETURNING id");
      const trB = await one(q, "INSERT INTO training (club_id, name, pos) VALUES ($1, 'TB', 0) RETURNING id", [other]);
      const gB = await one(q, "INSERT INTO training_group (club_id, training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'GB', 'x', 1, 0) RETURNING id", [other, trB]);
      const hallB = await one(q, "INSERT INTO facility (club_id, name) VALUES ($1, 'HB') RETURNING id", [other]);
      await q.query("INSERT INTO training_time (club_id, training_id, weekday, start_time, end_time, facility_id) VALUES ($1, $2, 5, '16:00', '17:00', $3)", [other, trB, hallB]);
      ids.b = await one(q, "INSERT INTO js_course (club_id, name, date_from, date_to) VALUES ($1, 'B', '2026-12-01', '2026-12-31') RETURNING id", [other]);
      await q.query("INSERT INTO js_course_group (club_id, course_id, group_id) VALUES ($1, $2, $3)", [other, ids.b, gB]);
      ids.other = other;
    }, async (p, q) => {
      const notices: string[] = [];
      const p2 = new pg.Pool({ connectionString: URL_, options: `-c search_path=${(await p.query("SELECT current_schema() AS s")).rows[0].s}` });
      p2.on("connect", (c) => c.on("notice", (m) => notices.push(m.message)));
      await migrate(p2);
      await p2.end();
      expect(notices.filter((n) => n.startsWith("js course"))).toEqual([`js course ${ids.cut} is cut by group in training ${ids.tr}`]);
      const slots = async (course: string) => (await rows(q, `SELECT weekday, to_char(start_time, 'HH24:MI') AS start FROM js_course_time WHERE course_id = '${course}' ORDER BY 1, 2`)).map((r) => `${r.weekday} ${r.start}`);
      expect(await slots(ids.cut)).toEqual(["1 18:00", "2 19:00", "5 17:00"]); // the Monday time, the one-off, the session of a deleted time; the moved session has the Monday slot; the session out of the period adds none
      expect(await slots(ids.whole)).toEqual(["3 17:00"]);
      expect(await rows(q, `SELECT club_id FROM js_course_time WHERE course_id = '${ids.b}'`)).toEqual([{ club_id: ids.other }]);
      expect((await rows(q, "SELECT to_regclass('js_course_group') AS t"))[0].t).toBeNull();
      expect(await rows(q, "SELECT col_description('js_course'::regclass, a.attnum) AS c FROM pg_attribute a WHERE a.attrelid = 'js_course'::regclass AND a.attname = 'place'")).toEqual([{ c: "class: js" }]);
      await expect(q.query("UPDATE js_course SET place = ' x'")).rejects.toThrow(/place/);
      await expect(q.query("INSERT INTO js_course_function (course_id, person_id, function) VALUES ($1, $1, 'x')", [ids.cut])).rejects.toThrow();
    }, to042);
  });
});

describe("a full migrate", () => {
  it("gives every club table row security, the club_isolation policy and exactly the four data grants of the app role", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await migrate(p);
      const rows = (await p.query(
        `SELECT c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
           (SELECT string_agg(pg_get_expr(o.polqual, o.polrelid), ' ') FROM pg_policy o WHERE o.polrelid = c.oid AND o.polname = 'club_isolation') AS policy,
           (SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) FROM information_schema.role_table_grants g WHERE g.table_schema = $1 AND g.table_name = c.relname AND g.grantee = 'getu_app') AS grants
         FROM pg_class c WHERE c.relnamespace = $1::regnamespace AND c.relkind = 'r'
           AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'club_id' AND NOT a.attisdropped)
           AND c.relname NOT IN ('login_session', 'invite') ORDER BY 1`, [sc],
      )).rows;
      expect(rows.length).toBeGreaterThan(30);
      for (const r of rows) expect({ ...r, policy: r.policy?.includes("app.club_id") }, r.t).toEqual({ t: r.t, rls: true, forced: true, policy: true, grants: ["audit_log", "attendance_log", "club_roster", "club_grant_log", "club_support_access_log"].includes(r.t) ? "INSERT,SELECT" : r.t === "club_log_anchor" ? "SELECT" : r.t === "club_grant_wrap" ? "DELETE,INSERT,SELECT" : "DELETE,INSERT,SELECT,UPDATE" });
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });

  it("leaves no schema_migration table behind when the first run fails, so the next start can succeed", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await expect(migrate(p, (all) => [...all.slice(0, 1), { name: "002_broken.sql", path: join(tmpdir(), "getu-no-such-file.sql") }])).rejects.toThrow(/ENOENT/);
      expect((await p.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1", [sc])).rows[0].n).toBe(0);
      await migrate(p);
      expect((await p.query("SELECT count(*)::int AS n FROM schema_migration")).rows[0].n).toBeGreaterThan(30);
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });

  it("refuses to start when a pending migration sorts below an applied one", async () => {
    const sc = `t_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${sc}`);
    const p = new pg.Pool({ connectionString: URL_, options: `-c search_path=${sc}` });
    try {
      await migrate(p);
      await p.query("DELETE FROM schema_migration WHERE name = '031_getu_group.sql'");
      await expect(migrate(p)).rejects.toThrow(/031_getu_group.sql is pending but 061_calendar_feeds.sql is already applied/);
    } finally {
      await p.end();
      await admin.query(`DROP SCHEMA ${sc} CASCADE`);
    }
  });
});

describe("migration 053_log_ids", () => {
  it("empties the two club logs, keeps the platform log without names, and needs no text any more", async () => {
    await at030(async () => {}, async (p, q) => {
      const g = (await q.query("INSERT INTO person (name, roles, section) VALUES ('Lea', '{coach}', 'Tu') RETURNING id")).rows[0].id;
      await q.query("INSERT INTO audit_log (person_id, actor, area, action, text) VALUES ($1, 'Lea', 'system', 'x', 't')", [g]);
      await q.query("INSERT INTO attendance_log (date, person_id, text) VALUES ('2026-12-07', $1, 't')", [g]);
      const acc = (await q.query("INSERT INTO account (email) VALUES ('lea@getu.test') RETURNING id")).rows[0].id;
      const row = (id: string | null, actor: string, action: string, text: string) => q.query("INSERT INTO platform_audit (account_id, actor, area, action, text) VALUES ($1, $2, 'clubs', $3, $4)", [id, actor, action, text]);
      await row(acc, "Lea", "member.add", "Mitglied «Tom» hinzugefügt");
      await row(null, "Plattform (CLI)", "club.create", "Verein «TV Musterdorf» angelegt, erster Admin: «Tom»");
      await row(null, "Karin", "member.remove", "Mitglied «Tom» entfernt");
      await row(null, "Karin", "member.update", "Person «Tom» geändert");
      const people = (await q.query("SELECT count(*)::int AS n FROM person")).rows[0].n;

      await migrate(p);

      expect((await q.query("SELECT (SELECT count(*) FROM audit_log)::int AS a, (SELECT count(*) FROM attendance_log)::int AS b, (SELECT count(*) FROM person)::int AS p")).rows[0]).toEqual({ a: 0, b: 0, p: people });
      expect((await q.query("SELECT actor, text FROM platform_audit ORDER BY id")).rows).toEqual([
        { actor: "lea@getu.test", text: "Mitglied hinzugefügt" },
        { actor: "Plattform (CLI)", text: "Verein «TV Musterdorf» angelegt" },
        { actor: "Gelöschtes Konto", text: "Mitglied entfernt" },
        { actor: "Gelöschtes Konto", text: "Mitglied geändert" },
      ]);
      await q.query("INSERT INTO audit_log (area, action) VALUES ('system', 'x')");
      await q.query("INSERT INTO attendance_log (date, person_id) VALUES ('2026-12-07', $1)", [g]);
    });
  });
});
