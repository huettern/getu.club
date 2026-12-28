import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, createReadStream, openSync, readdirSync, unlinkSync } from "node:fs";
import { mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { Config } from "./app.js";
import { withClub, type Db, type Q, logErr } from "./db.js";
import { audit } from "./audit.js";
import { getSettings } from "./settings.js";
import { accountName } from "./clubs.js";
import { now } from "./clock.js";

export type Trigger = "auto" | "before_generate" | "manual";
const NAME = /^getu-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(?:[0-9a-f]{6}-)?(auto|before_generate|manual)(?:-([0-9a-f-]{36}))?\.dump(\.age)?$/;

/** The keys of `BACKUP_AGE_RECIPIENT`, separated by spaces or commas. Only age's own two kinds, X25519 and the post-quantum `age1pq1` that newer `age-keygen` makes: the image has no plugins, and a private key pasted here by mistake must not be accepted. */
export function backupRecipients(env = "") {
  const keys = env.split(/[\s,]+/).filter(Boolean);
  if (!keys.every((k) => /^age1(?:[02-9ac-hj-np-z]{58}|pq1[02-9ac-hj-np-z]{1952})$/.test(k))) throw new Error("BACKUP_AGE_RECIPIENT must hold age public keys (age1...), separated by spaces or commas.");
  return keys;
}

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
    encrypted: m[9] !== undefined,
    size: (await stat(`${cfg.backupDir}/${f}`)).size,
  })));
  return rows.sort((a, b) => b.name.localeCompare(a.name));
}

export const openBackup = (cfg: Config, name: string) => createReadStream(`${cfg.backupDir}/${name}`);

const record = (db: Q, v: object) => db.query("INSERT INTO platform_setting (key, value) VALUES ('lastBackup', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(v)]);

/** Resolves when the process exits with status 0, else rejects with what it wrote to stderr. */
const exited = (p: ChildProcess, what: string) => new Promise<void>((ok, fail) => {
  let err = "";
  p.stderr!.on("data", (d) => (err += d));
  p.on("error", fail);
  p.on("close", (code, signal) => (code === 0 ? ok() : fail(new Error(`${what} exited with ${code ?? signal}: ${err.trim()}`))));
});

/** Runs pg_dump in custom format (-Fc) into the backup directory, through `age` when there are recipients, so plaintext never reaches the disk. Writes under a temporary name and renames at the end, so a half-written file never shows up in the listing. Throws when the dump fails or passes the deadline: a hung one would hold the timer's `busy` flag until a restart. */
export async function runBackup(db: Db, cfg: Config, trigger: Trigger, personId?: string, timeoutMs = 30 * 60_000) {
  const keys = cfg.backupRecipients ?? [];
  const stamp = now().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  // The random part keeps two dumps of the same second apart; a deploy script may look for names that end in `-auto.dump` or `-auto.dump.age`.
  const name = `getu-${stamp}-${randomBytes(3).toString("hex")}-${trigger}${personId ? `-${personId}` : ""}.dump${keys.length ? ".age" : ""}`;
  const tmp = `${cfg.backupDir}/.${name}.tmp`;
  try {
    await mkdir(cfg.backupDir, { recursive: true });
    const fd = openSync(tmp, "w");
    try {
      const limit = { timeout: timeoutMs, killSignal: "SIGKILL" as const };
      const dump = spawn(cfg.dump[0], cfg.dump.slice(1), { stdio: ["ignore", keys.length ? "pipe" : fd, "pipe"], ...limit });
      const done = [exited(dump, "pg_dump")];
      if (keys.length) {
        const age = spawn("age", keys.flatMap((k) => ["-r", k]), { stdio: ["pipe", fd, "pipe"], ...limit });
        done.push(exited(age, "age"));
        // A failure is reported by the exit of either process; the pipeline also closes the pipe, so pg_dump cannot block on a dead age.
        pipeline(dump.stdout!, age.stdin!).catch(() => {});
      }
      // Both must succeed: age happily encrypts the first half of a failed dump. Both must have ended before the file is renamed or removed.
      const failed = (await Promise.allSettled(done)).flatMap((r) => (r.status === "rejected" ? [(r.reason as Error).message] : []));
      if (failed.length) throw new Error(failed.join("; "));
    } finally {
      closeSync(fd);
    }
    await rename(tmp, `${cfg.backupDir}/${name}`);
    await record(db, { at: now().toISOString(), ok: true });
    return (await listBackups(db, cfg)).find((b) => b.name === name)!;
  } catch (e) {
    await unlink(tmp).catch(() => {});
    await record(db, { at: now().toISOString(), ok: false, error: String(e).slice(0, 500) }).catch(() => {});
    throw e;
  }
}

const zurich = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Europe/Zurich" }); // Local Europe/Zurich time, as "2026-11-12 03:00:00".

/** A dump of the same kind from the last 5 minutes is still a way back, so repeated clicks and generations do not fill the disk. */
export const recentDump = async (db: Db, cfg: Config, trigger: Trigger) =>
  (await listBackups(db, cfg)).find((b) => b.trigger === trigger && now().getTime() - Date.parse(b.at) < 5 * 60_000);
export const hasRecentDump = async (db: Db, cfg: Config) => !!(await recentDump(db, cfg, "before_generate"));

/** Retention keeps this many dumps beyond `backupKeepDays`: while new ones fail, the old ones are all there is. */
const ALWAYS_KEPT = 3;
/** Even those go after a year, because a backup still holds deleted accounts for at most 12 months (ADR 0027). */
const MAX_DAYS = 365;

/** Once a minute: the daily backup at `backupTime` (or later the same day, if the API was down then), retried hourly while it fails, and retention. Returns the tick for tests.
 * shortcut: one API instance is assumed (two would both back up) and the retry state is in memory (a restart tries and logs again); upgrade to a database lock when the API is scaled out. */
export function startBackupTimer(db: Db, cfg: Config) {
  if (!cfg.backupRecipients?.length) console.warn("BACKUP_AGE_RECIPIENT is not set: backups are written unencrypted.");
  // A dump cut off by a stop leaves its temporary file, and nothing is being written yet.
  try {
    for (const f of readdirSync(cfg.backupDir)) if (/^\.getu-.*\.dump(\.age)?\.tmp$/.test(f)) unlinkSync(`${cfg.backupDir}/${f}`);
  } catch { /* No backup directory yet. */ }
  let busy = false;
  let attempted = 0;
  let failedDay = "";
  const tick = async () => {
    if (busy) return; // A dump may take longer than a minute.
    busy = true;
    try {
      const s = await getSettings(db);
      const list = await listBackups(db, cfg);
      const at = now();
      const [day, time] = zurich(at).split(" ");
      if (s.backupEnabled && time.slice(0, 5) >= s.backupTime && at.getTime() - attempted >= 3600_000 && !list.some((b) => b.trigger === "auto" && zurich(new Date(b.at)).startsWith(day))) {
        attempted = at.getTime();
        const ok = await runBackup(db, cfg, "auto").then(() => true, () => false);
        // One dump holds every club, so every club's log records it; that log cannot be pruned, so a failure is written once a day.
        if (ok || failedDay !== day) for (const c of (await db.query("SELECT id FROM club")).rows) await withClub(db, c.id, (q) => audit(q, "system", "system", "backup.auto", { ok }));
        if (!ok) failedDay = day;
      }
      for (const [i, b] of list.entries()) {
        const days = i < ALWAYS_KEPT ? MAX_DAYS : s.backupKeepDays;
        if (Date.parse(b.at) < at.getTime() - days * 86400_000) await unlink(`${cfg.backupDir}/${b.name}`);
      }
    } catch (e) {
      console.error("backup timer:", logErr(e));
    } finally {
      busy = false;
    }
  };
  setInterval(tick, 60_000).unref();
  return tick;
}
