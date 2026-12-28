import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import pg from "pg";
import { expect, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { prepareDatabase } from "../src/db.js";
import { seed, DEV_SALT } from "../src/seed.js";
import { deriveAuthKey, hashPassword } from "../src/password.js";
import { toV1 } from "../src/codes.js";
import { setNow, zurichToday } from "../src/clock.js";
import { addDays } from "../src/plan.js";

/** The STV catalogue is not in the repository; tests that need its elements skip without it. */
export const haveCatalogue = existsSync(new URL("../../../seed/stv-elements/elements.json", import.meta.url));

/** The catalogue file with its codes in the frozen v1 spelling, as a v1 import takes it. */
export const catalogueV1 = () => {
  const f = JSON.parse(readFileSync(new URL("../../../seed/stv-elements/elements.json", import.meta.url), "utf8"));
  for (const e of f.elements) e.apparatus = toV1(e.apparatus);
  return f;
};

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://getu_test:getu_test@127.0.0.1:54329/getu_test";

/** Refuse anything that is not clearly a test database. */
export function assertTestUrl(url: string) {
  const name = new URL(url).pathname.slice(1);
  if (!name.includes("test")) throw new Error(`Refusing database "${name}": name must contain "test".`);
}

const has = (cmd: string) => spawnSync(cmd, ["--version"]).status === 0;
/** The container that publishes the port of the test database URL, whatever its Compose project is called; empty without one. */
let found: string | undefined;
const container = () => (found ??= spawnSync("docker", ["ps", "--filter", `publish=${new URL(URL_).port || 5432}`, "--format", "{{.Names}}"]).stdout?.toString().split("\n")[0] ?? "");
/** Local pg_dump if there is one, else the one inside the test database container (the tests need a real dump, not a stub). Only the test's own schema is dumped. */
const dumpCommand = (schema: string) =>
  has("pg_dump") ? ["pg_dump", "-Fc", "-n", schema, "--dbname", URL_] : ["docker", "exec", container(), "pg_dump", "-Fc", "-n", schema, "-U", new URL(URL_).username, "-d", new URL(URL_).pathname.slice(1)];
/** Output of `pg_restore --list` for a dump file's bytes, or null when neither a local client nor the container is available. */
export function restoreList(dump: Buffer) {
  const cmd = has("pg_restore") ? ["pg_restore", "--list"] : container() ? ["docker", "exec", "-i", container(), "pg_restore", "--list"] : null;
  return cmd && spawnSync(cmd[0], cmd.slice(1), { input: dump, encoding: "utf8" });
}

/** Restores a dump file's bytes into the test database (into the schema the dump was taken of), or null like `restoreList`. */
export function pgRestore(dump: Buffer) {
  const db = new URL(URL_).pathname.slice(1);
  const cmd = has("pg_restore") ? ["pg_restore", "--exit-on-error", "--dbname", URL_] : container() ? ["docker", "exec", "-i", container(), "pg_restore", "--exit-on-error", "-U", new URL(URL_).username, "-d", db] : null;
  return cmd && spawnSync(cmd[0], cmd.slice(1), { input: dump, encoding: "utf8" });
}

/** The request path connects as getu_app, the role that row-level security binds (the owner of the test database is a superuser and would bypass it). */
export const appUrl = () => {
  const u = new URL(URL_);
  u.username = "getu_app";
  u.password = process.env.DB_APP_PASSWORD!;
  return u.toString();
};

/** Fresh schema in the test database, migrated and (optionally) seeded, plus an app on top. `db` is the owner with the club preset (direct SQL in tests); `appDb` is what the app uses. */
export async function setup(opts: { seed?: boolean } = {}) {
  assertTestUrl(URL_);
  const admin = new pg.Pool({ connectionString: URL_, max: 1 });
  const hasMarker = (await admin.query("SELECT to_regclass('public.app_environment') AS t")).rows[0].t;
  const marker = hasMarker && (await admin.query("SELECT env FROM public.app_environment")).rows[0]?.env;
  if (marker && marker !== "test") throw new Error(`Refusing database with environment marker "${marker}".`);
  const schema = `t_${randomUUID().replace(/-/g, "")}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const boot = new pg.Pool({ connectionString: URL_, options: `-c search_path=${schema}` });
  await prepareDatabase(boot, "test");
  if (opts.seed !== false) await seed(boot);
  const clubId: string = (await boot.query("SELECT id FROM club")).rows[0].id;
  await boot.end();
  const db = new pg.Pool({ connectionString: URL_, options: `-c search_path=${schema} -c app.club_id=${clubId}` });
  const appDb = new pg.Pool({ connectionString: appUrl(), options: `-c search_path=${schema}` });
  const cfg = { appEnv: "test", trustProxy: "127.0.0.1", preloginSecret: "test-prelogin-secret-0123456789", publicUrl: "http://localhost:8080", version: "abc1234", buildDate: "2026-11-12", backupDir: await mkdtemp(`${tmpdir()}/getu-backups-`), dump: dumpCommand(schema), mailEnabled: false, smtpHost: "", smtpPort: 1025, smtpUser: "", smtpPassword: "", mailFrom: "GeTu <noreply@getu.test>" };
  const app = buildApp(appDb, cfg);
  await app.ready();
  return {
    app,
    db,
    appDb,
    clubId,
    cfg,
    async close() {
      await app.close();
      await appDb.end();
      await db.end();
      await rm(cfg.backupDir, { recursive: true, force: true });
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}

/** Gives a person without login data an account that holds only this (unverified) address. */
export async function giveEmail(db: pg.Pool, personId: string, email: string) {
  const acc = (await db.query("INSERT INTO account (email) VALUES ($1) RETURNING id", [email])).rows[0].id;
  await db.query("UPDATE person SET account_id = $2 WHERE id = $1", [personId, acc]);
}

/** An open one-time link for a person (the account and club come from the person). */
export const addInvite = (db: pg.Pool, hash: string, personId: string, purpose: string, email: string | null, expires = "1 day") =>
  db.query("INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at) SELECT $1, p.id, p.account_id, p.club_id, $3, $4, now() + $5::interval FROM person p WHERE p.id = $2", [hash, personId, purpose, email, expires]);

/** Puts a person in a group (their only one), as the owner without a club scope. */
export const joinGroup = async (db: pg.Pool, personId: string, groupId: string) => {
  await db.query("DELETE FROM participation WHERE person_id = $1", [personId]);
  await db.query("INSERT INTO participation (club_id, person_id, group_id) SELECT club_id, id, $2 FROM person WHERE id = $1", [personId, groupId]);
};

/** The `authKey` (base64url) of the dev password for the seeded accounts' salt, as a client derives it. */
let devKey: Promise<string> | undefined;
export const devAuthKey = () => (devKey ??= deriveAuthKey("getu-dev", DEV_SALT).then((k) => Buffer.from(k).toString("base64url")));
let legacy: Promise<string> | undefined;

/** A person in the one club with an account whose password is the dev password as a legacy (scrypt) hash, so v1 logs it in; the seeded people have an Argon2id verifier instead (unless `pw` is false). */
export async function addLogin(db: pg.Pool, o: { name?: string; username?: string | null; email?: string | null; verified?: boolean; roles?: string; pw?: boolean; locked?: boolean } = {}) {
  const acc = (await db.query(
    "INSERT INTO account (username, email, email_verified_at, password_hash, login_locked) VALUES ($1, $2, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN $6 END, $5) RETURNING id",
    [o.username ?? null, o.email ?? null, o.verified ?? false, o.pw ?? true, o.locked ?? false, await (legacy ??= hashPassword("getu-dev"))],
  )).rows[0].id as string;
  const id = (await db.query("INSERT INTO person (name, account_id, roles, section) VALUES ($1, $2, $3::text[], 'Tu') RETURNING id", [o.name ?? o.username ?? "Person", acc, o.roles ?? "{coach}"])).rows[0].id as string;
  return { id, accountId: acc };
}

type App = Awaited<ReturnType<typeof setup>>["app"];

/** How a person last logged in, per app: each failed attempt counts for the lockout, so a known way goes first. */
const via = new WeakMap<App, Map<string, number>>();

export async function login(app: App, who: string, password = "getu-dev", version?: "v1" | "v2") {
  // a fresh client IP per login, so the per-IP limit (30 per 10 minutes) does not trip over the many logins of a test file
  const ip = () => `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
  const mail = who.includes("@") ? who : `${who}@getu.test`; // seeded people log in with <name>@getu.test; people the tests create have only a username (or a full address)
  const post = (l: string) => app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: l, password }, headers: { "x-forwarded-for": ip() } });
  // The seeded people have an Argon2id verifier, which only /api/v2 checks (the cookie works on both).
  const ways = [async () => app.inject({ method: "POST", url: "/api/v2/auth/session", payload: { login: mail, authKey: await devAuthKey() }, headers: { "x-forwarded-for": ip() } }), () => post(mail), () => post(who)];
  const known = via.get(app)?.get(who);
  const order = [...ways.keys()].filter((k) => k !== known);
  if (known !== undefined) order.unshift(known);
  let r!: Awaited<ReturnType<typeof post>>;
  for (const k of order) {
    if (version && (k === 0) !== (version === "v2")) continue;
    if (k === 0 && password !== "getu-dev") continue; // the key is that of the dev password
    if (k === 2 && who.includes("@")) continue;
    r = await ways[k]();
    if (r.statusCode !== 401) {
      if (!via.has(app)) via.set(app, new Map());
      via.get(app)!.set(who, k);
      break;
    }
  }
  const c = r.cookies.find((c) => c.name === "getu_session");
  return { res: r, cookie: c ? { getu_session: c.value } : {} };
}

/** Returns a request helper bound to one user's cookie. */
export async function as(app: App, username: string, version: "v1" | "v2" = "v1", headers: Record<string, string> = {}) {
  const { cookie } = await login(app, username);
  return (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/${version}${url}`, cookies: cookie, payload: payload as any, headers });
}

/** Waits for what a route does after its reply (reset and registration mail): until then it holds or awaits a connection of the app's pool, and no timer runs between two of its queries. */
export const settled = (db: pg.Pool) => vi.waitFor(() => expect(db.totalCount - db.idleCount + db.waitingCount).toBe(0), { timeout: 10_000, interval: 5 });

/** The fixed instant every test runs at (Zurich winter, midday): no test reads the real date. */
export const NOW = new Date("2026-11-14T12:00:00+01:00");
setNow(NOW);
/** Zurich date `offsetDays` from the fixed clock, YYYY-MM-DD. */
export const ymd = (offsetDays: number) => addDays(zurichToday(), offsetDays);

/** A session on its own training and group (so it cannot clash with the seed), with one slot per `people` entry (null = open). */
export async function makeTraining(db: pg.Pool, date: string, start: string, people: (string | null)[], end = "23:59") {
  const t = (await db.query("INSERT INTO training (name, pos) VALUES ($1, 0) RETURNING id", [`T${randomUUID()}`])).rows[0].id;
  const g = (await db.query("INSERT INTO training_group (training_id, name, level, coaches_needed, pos) VALUES ($1, $2, 'x', 1, 0) RETURNING id", [t, `G${randomUUID()}`])).rows[0].id;
  const h = (await db.query("INSERT INTO facility (name) VALUES ('H') ON CONFLICT (club_id, name) DO UPDATE SET name = 'H' RETURNING id")).rows[0].id;
  const x = (await db.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, $5) RETURNING id", [t, date, start, end, h])).rows[0].id;
  const gs = (await db.query("INSERT INTO group_session (session_id, group_id) VALUES ($1, $2) RETURNING id", [x, g])).rows[0].id;
  const slots: string[] = [];
  for (const name of people) {
    const pid = name && (await db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = $1", [name])).rows[0].id;
    slots.push((await db.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, $3) RETURNING id", [gs, pid, pid ? "regular" : null])).rows[0].id);
  }
  return { sessionId: x as string, groupSessionId: gs as string, slots };
}

/** A training time with the slot of the session (its weekday and start), and the session on it: a course that covers the session's training then covers it by time. */
export async function addTime(db: pg.Pool, sessionId: string) {
  const id = (await db.query(
    "INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) SELECT training_id, extract(isodow FROM date), start_time, end_time, facility_id FROM session WHERE id = $1 RETURNING id", [sessionId])).rows[0].id as string;
  await db.query("UPDATE session SET training_time_id = $2 WHERE id = $1", [sessionId, id]);
  return id;
}

/** A v1 login of a seeded person, whose Argon2id verifier v1 cannot check: the legacy hash stands in for the call. */
export async function loginV1(app: App, db: pg.Pool, who: string) {
  const old = (await db.query("SELECT password_hash FROM account WHERE username = $1", [who])).rows[0].password_hash;
  await db.query("UPDATE account SET password_hash = $2 WHERE username = $1", [who, await (legacy ??= hashPassword("getu-dev"))]);
  try {
    return await login(app, who, "getu-dev", "v1");
  } finally {
    await db.query("UPDATE account SET password_hash = $2 WHERE username = $1", [who, old]);
  }
}

/** For `beforeEach`: the first call notes the rows of every table, each later one puts them back, so a test finds the data of `beforeAll` whatever ran before it. */
export function keepData(db: () => pg.Pool) {
  let kept: { t: string; cols: string; rows: string | null }[] | undefined;
  return async () => {
    const c = await db().connect();
    try {
      if (!kept) {
        // This empties tables, so never outside the schema that `setup` made.
        if (!/^t_[0-9a-f]{32}$/.test((await c.query("SELECT current_schema() AS s")).rows[0].s)) throw new Error("keepData: not a test schema");
        const all: NonNullable<typeof kept> = (await c.query("SELECT table_name AS t, string_agg(quote_ident(column_name), ', ') AS cols FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND is_generated = 'NEVER' GROUP BY 1")).rows;
        for (const k of all) k.rows = (await c.query(`SELECT json_agg(x)::text AS j FROM "${k.t}" x`)).rows[0].j;
        kept = all;
        return;
      }
      await c.query("SET session_replication_role = replica"); // no triggers and no foreign key checks while the tables are filled
      await c.query(`TRUNCATE ${kept.map((k) => `"${k.t}"`).join(", ")}`);
      for (const k of kept) if (k.rows) await c.query(`INSERT INTO "${k.t}" (${k.cols}) OVERRIDING SYSTEM VALUE SELECT ${k.cols} FROM json_populate_recordset(NULL::"${k.t}", $1)`, [k.rows]);
    } finally {
      await c.query("SET session_replication_role = DEFAULT");
      c.release();
    }
  };
}
