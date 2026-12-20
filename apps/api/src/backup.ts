import { spawn } from "node:child_process";
import { closeSync, createReadStream, openSync } from "node:fs";
import { mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import type { Config } from "./app.js";
import { withClub, type Db, type Q } from "./db.js";
import { audit } from "./audit.js";
import { getSettings } from "./settings.js";
import { accountName } from "./clubs.js";

export type Trigger = "auto" | "before_generate" | "manual";
const NAME = /^getu-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(auto|before_generate|manual)(?:-([0-9a-f-]{36}))?\.dump$/;

/** Existing backups, newest first. The listing is the only source of names: a requested name is matched against it, never joined into a path. */
export async function listBackups(db: Db, cfg: Config) {
  const files = (await readdir(cfg.backupDir).catch(() => [] as string[])).flatMap((f) => { const m = NAME.exec(f); return m ? [{ f, m }] : []; });
  // The id in the name is the account of the platform admin who started the backup. A backup from before platform admins existed carries a person id, which names nobody here.
  const ids = [...new Set(files.flatMap(({ m }) => (m[8] ? [m[8]] : [])))];
  const names = new Map(await Promise.all(ids.map(async (id) => [id, await accountName(db, id)] as const)));
  const rows = await Promise.all(files.map(async ({ f, m }) => ({
    name: f,
    at: new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`).toISOString(),
    trigger: m[7] as Trigger,
    person: (m[8] && names.get(m[8])) || null,
    size: (await stat(`${cfg.backupDir}/${f}`)).size,
  })));
  return rows.sort((a, b) => b.name.localeCompare(a.name));
}

export const openBackup = (cfg: Config, name: string) => createReadStream(`${cfg.backupDir}/${name}`);

const record = (db: Q, v: object) => db.query("INSERT INTO platform_setting (key, value) VALUES ('lastBackup', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(v)]);

/** Runs pg_dump in custom format (-Fc) into the backup directory. Writes under a temporary name and renames at the end, so a half-written file never shows up in the listing. Throws when the dump fails. */
export async function runBackup(db: Db, cfg: Config, trigger: Trigger, personId?: string) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const name = `getu-${stamp}-${trigger}${personId ? `-${personId}` : ""}.dump`;
  const tmp = `${cfg.backupDir}/.${name}.tmp`;
  try {
    await mkdir(cfg.backupDir, { recursive: true });
    const fd = openSync(tmp, "w");
    let err = "";
    try {
      await new Promise<void>((ok, fail) => {
        const p = spawn(cfg.dump[0], cfg.dump.slice(1), { stdio: ["ignore", fd, "pipe"] });
        p.stderr!.on("data", (d) => (err += d));
        p.on("error", fail);
        p.on("close", (code) => (code === 0 ? ok() : fail(new Error(`pg_dump exited with ${code}: ${err.trim()}`))));
      });
    } finally {
      closeSync(fd);
    }
    await rename(tmp, `${cfg.backupDir}/${name}`);
    await record(db, { at: new Date().toISOString(), ok: true });
    return (await listBackups(db, cfg)).find((b) => b.name === name)!;
  } catch (e) {
    await unlink(tmp).catch(() => {});
    await record(db, { at: new Date().toISOString(), ok: false, error: String(e).slice(0, 500) }).catch(() => {});
    throw e;
  }
}

const zurich = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Europe/Zurich" }); // Local Europe/Zurich time, as "2026-11-12 03:00:00".

/** Once a minute: the daily backup at `backupTime` (or later the same day, if the API was down then), and retention.
 * shortcut: one API instance is assumed (two would both back up), and a restart after backupTime backs up again only if none ran today; upgrade to a database lock when the API is scaled out. */
export function startBackupTimer(db: Db, cfg: Config) {
  const tick = async () => {
    try {
      const s = await getSettings(db);
      const list = await listBackups(db, cfg);
      const now = new Date();
      const [day, time] = zurich(now).split(" ");
      if (s.backupEnabled && time.slice(0, 5) >= s.backupTime && !list.some((b) => b.trigger === "auto" && zurich(new Date(b.at)).startsWith(day))) {
        const ok = await runBackup(db, cfg, "auto").then(() => true, () => false);
        // One dump holds every club, so every club's log records it.
        for (const c of (await db.query("SELECT id FROM club")).rows) await withClub(db, c.id, (q) => audit(q, "System", "system", "backup.auto", `Automatische Sicherung: ${ok ? "erfolgreich" : "fehlgeschlagen"}`, { ok }));
      }
      for (const b of list) if (Date.parse(b.at) < now.getTime() - s.backupKeepDays * 86400_000) await unlink(`${cfg.backupDir}/${b.name}`);
    } catch (e) {
      console.error("backup timer:", String(e));
    }
  };
  setInterval(tick, 60_000).unref();
}
