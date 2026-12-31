import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { packets } from "./packets.js";

export type Db = pg.Pool;
export type Q = pg.Pool | pg.PoolClient;

const repoRoot = new URL("../../../", import.meta.url); // Both src/ and dist/ sit in apps/api, so the repo root is three levels up.

/** What of an error may be logged. A database error keeps no message, `detail`, `where` or parameters, which can hold a value such as an e-mail address: only its names and the stack frames. */
export const logErr = (e: any) => {
  const db = !!e?.severity; // set on pg's DatabaseError
  const { name, code, table, constraint, column, routine, stack } = e ?? {};
  return { type: e?.constructor?.name, name, code, table, constraint, column, routine, message: db ? undefined : e?.message, stack: db ? String(stack).split("\n").filter((l) => /^\s+at /.test(l)).join("\n") : stack };
};

/** What a request may see: its club (club tables) and, for the club list, its account's own person rows, plus the one join link of `tokenHash`. An empty scope shows nothing. `v2` marks a request to `/api/v2`, whose answers use the stored codes and role names. */
export type Scope = { clubId?: string; accountId?: string; tokenHash?: string; v2?: boolean };
/** One mutable scope per request (created in app.ts); the auth hook fills in the club. */
export const requestScope = new AsyncLocalStorage<Scope>();

const setScope = (c: pg.PoolClient, s: Scope) => c.query("SELECT set_config('app.club_id', $1, true), set_config('app.account_id', $2, true), set_config('app.token_hash', $3, true)", [s.clubId ?? "", s.accountId ?? "", s.tokenHash ?? ""]);

/** A transaction. SET LOCAL dies with it, so a pooled connection never keeps a club. `s` defaults to the request's scope. */
export async function tx<T>(pool: Db, fn: (c: pg.PoolClient) => Promise<T>, s: Scope | undefined = requestScope.getStore()): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if (s) await setScope(c, s);
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

/** Work in one club: every club table shows only that club's rows, inserts get its id. */
export const withClub = <T>(pool: Db, clubId: string, fn: (c: pg.PoolClient) => Promise<T>) => tx(pool, fn, { clubId });
/** Work on the global tables only (account, login_session, invite, login_attempt, club, platform_setting); club tables show nothing. */
export const withPlatform = <T>(pool: Db, fn: (c: pg.PoolClient) => Promise<T>) => tx(pool, fn, {});
/** Reads the account's own person rows across clubs (the memberships); club tables stay closed. */
export const withAccount = <T>(pool: Db, accountId: string, fn: (c: pg.PoolClient) => Promise<T>) => tx(pool, fn, { accountId });

/** A pool whose plain `query` runs in the request's scope (one short transaction), so route code needs no club handling. Without a scope it is the plain pool: club tables stay closed. */
export const scoped = (pool: Db): Db => new Proxy(pool, {
  get(t, k) {
    if (k === "query") return (...a: unknown[]) => (requestScope.getStore()?.clubId ? tx(t, (c) => (c.query as any)(...a)) : (t.query as any)(...a));
    const v = Reflect.get(t, k, t);
    return typeof v === "function" ? v.bind(t) : v;
  },
});

/** The club of a single-club installation (seed, bootstrap, tests): the first one; scopes the open transaction `c` to it. */
export async function useClub(c: pg.PoolClient): Promise<string> {
  const id = (await c.query("SELECT id FROM club ORDER BY created_at, id LIMIT 1")).rows[0]?.id ?? (await c.query("INSERT INTO club (slug, name) VALUES ('club', 'TV Musterdorf') RETURNING id")).rows[0].id;
  await c.query("SELECT set_config('app.club_id', $1, true)", [id]);
  return id;
}

/** Creates the role of the API's request path (idempotent) and sets its password from DB_APP_PASSWORD. The PostgreSQL advisory lock keeps parallel starts apart. */
async function ensureAppRole(pool: Db) {
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(hashtext('getu-app-role'))");
    if (!(await c.query("SELECT 1 FROM pg_roles WHERE rolname = 'getu_app'")).rowCount) await c.query("CREATE ROLE getu_app LOGIN NOBYPASSRLS");
    const pw = process.env.DB_APP_PASSWORD;
    if (pw) await c.query((await c.query("SELECT format('ALTER ROLE getu_app PASSWORD %L', $1::text) AS q", [pw])).rows[0].q);
    await c.query("SELECT pg_advisory_unlock(hashtext('getu-app-role'))");
  } finally {
    c.release();
  }
}

export type Migration = { name: string; path: string };

const NAME = /^\d{3}_[a-z0-9_]+\.sql$/;

/** Lists the migrations of the core and of every registered packet in lexical order of file name; a missing packet folder, a malformed name or a repeated number refuses. */
export function migrationFiles(ids: string[] = Object.keys(packets), root = repoRoot): Migration[] {
  const dirs = [new URL("apps/api/migrations/", root), ...ids.map((id) => new URL(`packets/${id}/migrations/`, root))];
  for (const d of dirs) if (!existsSync(d)) throw new Error(`Refusing to start: migrations folder ${d.pathname} is missing.`);
  const all = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".sql")).map((name) => ({ name, path: fileURLToPath(new URL(name, d)) })));
  const bad = all.find((f) => !NAME.test(f.name));
  if (bad) throw new Error(`Refusing to start: the migration name ${bad.name} does not match ${NAME}.`);
  all.sort((a, b) => (a.name < b.name ? -1 : 1));
  const dup = all.find((f, i) => i > 0 && f.name.split("_")[0] === all[i - 1].name.split("_")[0]);
  if (dup) throw new Error(`Refusing to start: two migrations share the number of ${dup.name}.`);
  return all;
}

/** Applies every pending migration in one transaction, so a failed release leaves the previous schema intact. `select` narrows the file list, which lets tests stop at an older schema. */
export async function migrate(pool: Db, select: (all: Migration[]) => Migration[] = (all) => all): Promise<void> {
  const files = select(migrationFiles()); // Read the file list before any write, so a missing folder changes nothing.
  await ensureAppRole(pool);
  await tx(pool, async (c) => {
    // A stuck lock or statement must fail the start instead of hanging it.
    await c.query("SET LOCAL lock_timeout = '10s'");
    await c.query("SET LOCAL statement_timeout = '10min'");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('getu-migrate'))");
    // Created inside the transaction, so a failed first run leaves no table that makes the database look non-empty.
    await c.query("CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY)");
    const done = new Set((await c.query("SELECT name FROM schema_migration")).rows.map((r) => r.name as string));
    const pending = files.filter((f) => !done.has(f.name));
    if (!pending.length) return;
    const last = [...done].sort().pop();
    if (last && pending[0].name < last) throw new Error(`Refusing to start: ${pending[0].name} is pending but ${last} is already applied.`);
    for (const f of pending) {
      await c.query(readFileSync(f.path, "utf8"));
      await c.query("INSERT INTO schema_migration (name) VALUES ($1)", [f.name]);
      // Migration 014 sets the club, and migration 031 turns row-level security off; both last for the rest of the transaction, so each file starts clean.
      await c.query("SELECT set_config('app.club_id', '', true), set_config('row_security', 'on', true)");
    }
  }, {});
}

const tables = async (pool: Db) =>
  (await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()")).rows.map((r) => r.table_name as string);

const mismatch = (found: string, appEnv: string) =>
  new Error(`Database belongs to environment "${found}" but APP_ENV is "${appEnv}". Refusing to run.`);

/** Check the environment marker BEFORE migrating (nothing is written on refusal), then migrate and set the marker. */
export async function prepareDatabase(pool: Db, appEnv: string): Promise<void> {
  const existing = await tables(pool);
  if (existing.includes("app_environment")) {
    const row = (await pool.query("SELECT env FROM app_environment")).rows[0];
    if (row && row.env !== appEnv) throw mismatch(row.env, appEnv);
  } else if (existing.length > 0) {
    throw new Error("Refusing to run: unmarked, non-empty database (no app_environment table).");
  }
  await migrate(pool);
  await pool.query("INSERT INTO app_environment (env) VALUES ($1) ON CONFLICT DO NOTHING", [appEnv]);
  // Read the marker again: this covers a concurrent start with another environment.
  const { rows } = await pool.query("SELECT env FROM app_environment");
  if (rows[0].env !== appEnv) throw mismatch(rows[0].env, appEnv);
}
