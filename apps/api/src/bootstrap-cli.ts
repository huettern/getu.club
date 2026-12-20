import pg from "pg";
import { prepareDatabase, tx, useClub, type Db } from "./db.js";
import { newToken, sha256 } from "./password.js";
import { getSettings } from "./settings.js";
import { loadSheet } from "./seed.js";

/** First run on an EMPTY database: rules, people and sessions from seed/, no logins; `admin` becomes platform admin and club admin (with a verified e-mail) and gets one invite. Returns the invite token. */
export async function bootstrap(pool: Db, admin: string, email: string): Promise<string> {
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error(`Invalid e-mail address "${email}".`);
  return tx(pool, async (c) => {
    const clubId = await useClub(c);
    if ((await c.query("SELECT 1 FROM person LIMIT 1")).rowCount) throw new Error("Bootstrap refused: the database already has people.");
    const ids = await loadSheet(c, null);
    const id = ids.get(admin);
    if (!id) throw new Error(`Unknown name "${admin}". Known: ${[...ids.keys()].join(", ")}`);
    // Verified up front: the admin proves the address by opening the printed link.
    const account = (await c.query("INSERT INTO account (email, email_verified_at, platform_admin) VALUES ($1, now(), true) RETURNING id", [email.toLowerCase()])).rows[0].id;
    await c.query("UPDATE person SET roles = ARRAY['coach','head_coach','club_admin'], account_id = $2 WHERE id = $1", [id, account]);
    const t = newToken();
    await c.query("INSERT INTO invite (token_hash, person_id, account_id, club_id, email, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))", [sha256(t), id, account, clubId, email.toLowerCase(), (await getSettings(c)).inviteDays]);
    return t;
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const i = process.argv.indexOf("--admin");
    const name = process.argv[i + 1];
    const email = process.argv[process.argv.indexOf("--email") + 1];
    if (i < 0 || !name || process.argv.indexOf("--email") < 0 || !email) throw new Error('Usage: bootstrap-cli --admin "<name>" --email <address>');
    // The marker check refuses a database that belongs to another environment.
    await prepareDatabase(pool, process.env.APP_ENV ?? "");
    const t = await bootstrap(pool, name, email);
    console.log(`${process.env.PUBLIC_URL ?? "http://localhost:8080"}/einladung/${t}`);
  } catch (e) {
    console.error(String(e));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
