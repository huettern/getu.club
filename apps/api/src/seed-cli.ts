import pg from "pg";
import { prepareDatabase } from "./db.js";
import { seed } from "./seed.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await prepareDatabase(pool, process.env.APP_ENV ?? "");
  console.log((await seed(pool)) ? "seeded" : "skipped: database already has people");
} catch (e) {
  console.error(String(e));
  process.exitCode = 1;
} finally {
  await pool.end();
}
