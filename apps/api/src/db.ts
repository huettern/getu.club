import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";

export type Db = pg.Pool;
export type Q = pg.Pool | pg.PoolClient;

const migrationsDir = new URL("../migrations/", import.meta.url);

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

export async function migrate(pool: Db): Promise<void> {
  await ensureAppRole(pool);
  await pool.query("CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY)");
  const done = new Set((await pool.query("SELECT name FROM schema_migration")).rows.map((r) => r.name));
  for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    await tx(pool, async (c) => {
      await c.query(readFileSync(new URL(f, migrationsDir), "utf8"));
      await c.query("INSERT INTO schema_migration (name) VALUES ($1)", [f]);
    }, {});
  }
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
