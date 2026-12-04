import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareDatabase } from "../src/db.js";
import { assertTestUrl } from "./helpers.js";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://getu_test:getu_test@127.0.0.1:54329/getu_test";
let admin: pg.Pool;
beforeAll(() => {
  assertTestUrl(URL_);
  admin = new pg.Pool({ connectionString: URL_, max: 1 });
});
afterAll(() => admin.end());

/** Runs fn against a fresh empty schema; returns the table list helper too. */
async function withSchema(fn: (db: pg.Pool, tables: () => Promise<string[]>) => Promise<void>) {
  const schema = `t_${randomUUID().replace(/-/g, "")}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = new pg.Pool({ connectionString: URL_, options: `-c search_path=${schema}` });
  const tables = async () =>
    (await admin.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1", [schema])).rows.map((r) => r.table_name);
  try {
    await fn(db, tables);
  } finally {
    await db.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  }
}

describe("prepareDatabase", () => {
  it("migrates an empty schema, sets the marker, and is a no-op the second time", () =>
    withSchema(async (db, tables) => {
      await prepareDatabase(db, "test");
      expect((await db.query("SELECT env FROM app_environment")).rows).toEqual([{ env: "test" }]);
      const before = await tables();
      await prepareDatabase(db, "test");
      expect(await tables()).toEqual(before);
    }));

  it("refuses a wrong marker and writes nothing", () =>
    withSchema(async (db, tables) => {
      await db.query("CREATE TABLE app_environment (env text)");
      await db.query("INSERT INTO app_environment VALUES ('dev')");
      await expect(prepareDatabase(db, "test")).rejects.toThrow(/"dev".*"test"/);
      expect(await tables()).toEqual(["app_environment"]);
      expect((await db.query("SELECT env FROM app_environment")).rows).toEqual([{ env: "dev" }]);
    }));

  it("refuses an unmarked, non-empty schema and writes nothing", () =>
    withSchema(async (db, tables) => {
      await db.query("CREATE TABLE unrelated (x int)");
      await expect(prepareDatabase(db, "test")).rejects.toThrow(/unmarked/);
      expect(await tables()).toEqual(["unrelated"]);
    }));
});
