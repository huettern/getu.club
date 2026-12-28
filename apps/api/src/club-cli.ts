import { createInterface } from "node:readline/promises";
import pg from "pg";
import { clubRowCounts, createClub, deleteClub } from "./clubs.js";
import { prepareDatabase } from "./db.js";

// Platform task that runs without the API: `create` (the default) makes a club and prints the invite link of its first club admin; `delete <slug>` removes a club with all its data.
const CREATE_USAGE = 'club-cli --slug <a-z0-9-> --name "<Club>" --admin-email <address> [--admin-name "<Name>"]   (--admin-name only for an address without an account)';
const DELETE_USAGE = "club-cli delete <slug> [--yes]";
if (import.meta.url === `file://${process.argv[1]}`) {
  // The owner connection (DATABASE_URL) crosses row-level security (RLS), which delete needs.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const args = process.argv.slice(2);
    const arg = (k: string) => { const i = args.indexOf(`--${k}`); return i < 0 ? "" : args[i + 1] ?? ""; };
    if (args[0] === "delete") {
      const slug = args[1] ?? "";
      if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new Error(`Usage: ${DELETE_USAGE}`);
      await prepareDatabase(pool, process.env.APP_ENV ?? "");
      const info = await clubRowCounts(pool, slug);
      if (!info) throw new Error(`No club with slug "${slug}".`);
      console.log(`Club «${info.name}» (${slug}) would be deleted, with every account that has no other club, and:\n${Object.entries(info.counts).filter(([, n]) => n).map(([t, n]) => `  ${t}: ${n}`).join("\n") || "  (no rows)"}`);
      let ok = args.includes("--yes");
      if (!ok && process.stdin.isTTY) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        ok = (await rl.question("This cannot be undone. Type the slug to confirm: ")).trim() === slug;
        rl.close();
      }
      if (!ok) { console.error("Nothing deleted. Confirm with --yes, or type the slug when asked."); process.exitCode = 1; }
      else { await deleteClub(pool, slug, "Plattform (CLI)"); console.log("Deleted."); }
    } else {
      const [slug, name, adminEmail, adminName] = ["slug", "name", "admin-email", "admin-name"].map(arg);
      if (![slug, name, adminEmail].every((v) => v && !v.startsWith("--")) || adminName.startsWith("--") || !/^[a-z0-9-]{2,40}$/.test(slug) || !/^\S+@\S+\.\S+$/.test(adminEmail)) throw new Error(`Usage: ${CREATE_USAGE}\n       ${DELETE_USAGE}`);
      // The marker check refuses a database that belongs to another environment.
      await prepareDatabase(pool, process.env.APP_ENV ?? "");
      const r = await createClub(pool, { slug, name, adminEmail, adminName: adminName || undefined }, process.env.PUBLIC_URL ?? "http://localhost:8080", "Plattform (CLI)");
      console.log(r.inviteUrl ?? `Club created; ${adminEmail} already has a login and can choose it after login.`);
    }
  } catch (e) {
    console.error(String(e));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
