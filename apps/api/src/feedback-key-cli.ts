import { randomBytes } from "node:crypto";
import pg from "pg";
import { prepareDatabase } from "./db.js";
import { sha256 } from "./password.js";

/** A new read-only feedback key; the token is returned once and only its hash is stored. */
export async function createKey(pool: pg.Pool, name: string) {
  const token = `gtfk_${randomBytes(32).toString("base64url")}`;
  await pool.query("INSERT INTO feedback_api_key (name, token_hash) VALUES ($1, $2)", [name, sha256(token)]);
  return token;
}
export const listKeys = async (pool: pg.Pool) => (await pool.query('SELECT name, created_at AS "createdAt", last_used_at AS "lastUsedAt", revoked_at AS "revokedAt" FROM feedback_api_key ORDER BY created_at')).rows;
export const revokeKey = async (pool: pg.Pool, name: string) => !!(await pool.query("UPDATE feedback_api_key SET revoked_at = now() WHERE name = $1 AND revoked_at IS NULL", [name])).rowCount;

const USAGE = "feedback-key create <name> | list | revoke <name>";
if (import.meta.url === `file://${process.argv[1]}`) {
  // The owner connection (DATABASE_URL): the API role may not create or delete keys.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const [cmd, name = ""] = process.argv.slice(2);
    if (!["create", "list", "revoke"].includes(cmd ?? "") || (cmd !== "list" && (name.length < 1 || name.length > 100))) throw new Error(`Usage: ${USAGE}`);
    await prepareDatabase(pool, process.env.APP_ENV ?? "");
    if (cmd === "create") console.log(`${await createKey(pool, name)}\nShown once; store it now. It reads feedback only (GET /api/v2/feedback-export).`);
    else if (cmd === "revoke") { if (!(await revokeKey(pool, name))) throw new Error(`No active key named "${name}".`); console.log("Revoked."); }
    else for (const k of await listKeys(pool)) console.log([k.name, k.createdAt.toISOString(), `last used ${k.lastUsedAt?.toISOString() ?? "never"}`, k.revokedAt ? `revoked ${k.revokedAt.toISOString()}` : "active"].join("  "));
  } catch (e) {
    console.error(String(e));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
