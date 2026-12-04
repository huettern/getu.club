import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/db.js";
import { assertTestUrl } from "./helpers.js";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://getu_test:getu_test@127.0.0.1:54329/getu_test";
// Matches the data classes defined in docs/privacy/data-inventory.md.
const CLASS = /^class: (meta|structure|club_words|personal|js)$/;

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

describe("data class comments", () => {
  it("every column of every table has a class, except the columns that existed at migration 030", async () => {
    await migrate(db);
    const cols = (
      await db.query(
        `SELECT c.table_name, c.column_name, col_description(format('%I.%I', c.table_schema, c.table_name)::regclass, c.ordinal_position) AS comment
           FROM information_schema.columns c
           JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
          WHERE c.table_schema = $1 AND t.table_type = 'BASE TABLE'`,
        [schema],
      )
    ).rows;
    const key = (r: { table_name: string; column_name: string }) => `${r.table_name}.${r.column_name}`;
    const allowed = readFileSync(new URL("class-comment-allowlist.txt", import.meta.url), "utf8")
      .split("\n")
      .filter((l) => l && !l.startsWith("#"));
    const unclassed = cols.filter((r) => !CLASS.test(r.comment ?? "") && !allowed.includes(key(r))).map(key);
    const gone = allowed.filter((k) => !cols.some((r) => key(r) === k));
    expect(unclassed, "columns without a class comment (COMMENT ON COLUMN … IS 'class: <class>')").toEqual([]);
    expect(gone, "allowlisted columns that no longer exist (remove them from class-comment-allowlist.txt)").toEqual([]);
  });
});
