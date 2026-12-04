import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { packets } from "./packets.js";

export type Db = pg.Pool;
export type Q = pg.Pool | pg.PoolClient;

const repoRoot = new URL("../../../", import.meta.url); // src/ and dist/ both sit in apps/api

/** What a request may see: its club (club tables) and, for the club list, its account's own person rows. Empty = nothing. */
export type Scope = { clubId?: string; accountId?: string };
/** One mutable scope per request (created in app.ts); the auth hook fills in the club. */
export const requestScope = new AsyncLocalStorage<Scope>();

const setScope = (c: pg.PoolClient, s: Scope) => c.query("SELECT set_config('app.club_id', $1, true), set_config('app.account_id', $2, true)", [s.clubId ?? "", s.accountId ?? ""]);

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

/** Creates the role of the API's request path (idempotent) and sets its password from DB_APP_PASSWORD. The advisory lock keeps parallel starts apart. */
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

export type Migration = { name: string; url: URL };

/** The migrations of the core (`apps/api/migrations/`) and of every registered packet (`packets/<id>/migrations/`), in lexical order of file name. A missing packet folder or a repeated number refuses. */
export function migrationFiles(ids: string[] = Object.keys(packets), root = repoRoot): Migration[] {
  const dirs = [new URL("apps/api/migrations/", root), ...ids.map((id) => new URL(`packets/${id}/migrations/`, root))];
  for (const d of dirs) if (!existsSync(d)) throw new Error(`Refusing to start: migrations folder ${d.pathname} is missing.`);
  const all = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".sql")).map((name) => ({ name, url: new URL(name, d) })));
  all.sort((a, b) => (a.name < b.name ? -1 : 1));
  const dup = all.find((f, i) => i > 0 && f.name.split("_")[0] === all[i - 1].name.split("_")[0]);
  if (dup) throw new Error(`Refusing to start: two migrations share the number of ${dup.name}.`);
  return all;
}

/** Applies every pending migration in one transaction: a failed release leaves the previous schema intact. `select` narrows the file list (tests stop at an older schema). */
export async function migrate(pool: Db, select: (all: Migration[]) => Migration[] = (all) => all): Promise<void> {
  const files = select(migrationFiles()); // before any write, so a missing folder changes nothing
  await ensureAppRole(pool);
  await pool.query("CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY)");
  const done = new Set((await pool.query("SELECT name FROM schema_migration")).rows.map((r) => r.name));
  const pending = files.filter((f) => !done.has(f.name));
  if (!pending.length) return;
  await tx(pool, async (c) => {
    for (const f of pending) {
      await c.query(readFileSync(f.url, "utf8"));
      await c.query("INSERT INTO schema_migration (name) VALUES ($1)", [f.name]);
      await c.query("SELECT set_config('app.club_id', '', true)"); // 014 sets the club for its own file; each file starts without one, as when files ran in their own transactions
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
  // Re-read: covers a concurrent start with another environment.
  const { rows } = await pool.query("SELECT env FROM app_environment");
  if (rows[0].env !== appEnv) throw mismatch(rows[0].env, appEnv);
}
