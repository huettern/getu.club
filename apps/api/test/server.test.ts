import { writeFileSync } from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, guardPool, type Config } from "../src/app.js";
import { hasRecentDump, listBackups, runBackup, startBackupTimer } from "../src/backup.js";
import { setNow } from "../src/clock.js";
import { readLogo } from "../src/system.js";
import { appUrl, as, keepData, NOW, setup } from "./helpers.js";

const fakeDb = (query: () => Promise<unknown>) => ({ query }) as any;
const cfg = { appEnv: "test", version: "v", trustProxy: "" } as Config;

describe("answers", () => {
  it("are not cached unless the route says so", async () => {
    const app = buildApp(fakeDb(async () => ({})), cfg);
    app.get("/api/v2/own", async (_req, reply) => reply.header("Cache-Control", "private, no-cache").send({}));
    const header = async (url: string) => (await app.inject({ url })).headers["cache-control"];
    expect(await header("/api/v2/healthz")).toBe("private, no-store");
    expect(await header("/api/v2/nothing.csv")).toBe("private, no-store");
    expect(await header("/api/v2/own")).toBe("private, no-cache");
  });

  it("healthz answers 503 when the database does not", async () => {
    const app = buildApp(fakeDb(async () => { throw new Error("down"); }), cfg);
    for (const v of ["v1", "v2"]) expect((await app.inject({ url: `/api/${v}/healthz` })).statusCode).toBe(503);
  });
});

describe("logo check", () => {
  const svg = (text: string) => ({ body: Buffer.from(text), headers: { "content-type": "image/svg+xml" } }) as any;
  it("reads leading comments in linear time", () => {
    const start = performance.now();
    expect(() => readLogo(svg("<!---->".repeat(40) + "x"))).toThrow();
    expect(performance.now() - start).toBeLessThan(1000);
    expect(readLogo(svg("<!-- a --> <!----> <svg>")).type).toBe("image/svg+xml");
  });
});

describe("database", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let dump: string[];
  const reset = keepData(() => s.db);
  beforeAll(async () => {
    s = await setup();
    dump = s.cfg.dump;
  });
  // The clock, the dump command and the backup folder are not in the database.
  beforeEach(async () => {
    await reset();
    setNow(NOW);
    s.cfg.dump = dump;
    for (const file of await readdir(s.cfg.backupDir)) await rm(`${s.cfg.backupDir}/${file}`);
  });
  afterAll(async () => {
    setNow(NOW);
    await s.close();
  });
  const later = (minutes: number) => setNow(new Date(NOW.getTime() + minutes * 60_000));

  it("a connection that the server drops does not end the process", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = new pg.Pool({ connectionString: appUrl() });
    guardPool(pool);
    const client = await pool.connect();
    const pid = (await client.query("SELECT pg_backend_pid() AS p")).rows[0].p;
    await s.db.query("SELECT pg_terminate_backend($1)", [pid]); // Checked out and idle, as between two queries of a transaction.
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    client.release(true);
    expect((await pool.query("SELECT 1 AS x")).rows[0].x).toBe(1);
    await pool.end();
    logged.mockRestore();
  });

  it("a failing daily backup is retried hourly, one at a time, and logged once a day", async () => {
    const good = s.cfg.dump;
    const calls = `${s.cfg.backupDir}/calls`;
    s.cfg.dump = ["sh", "-c", `echo x >> ${calls}; exit 1`];
    // Old dumps, all past retention: the newest three stay while new ones fail.
    for (const d of [1, 2, 3, 4, 5]) writeFileSync(`${s.cfg.backupDir}/getu-2026090${d}T010000Z-auto.dump`, "x");
    await writeFile(`${s.cfg.backupDir}/.getu-20260901T010000Z-auto.dump.tmp`, "x");
    const tick = startBackupTimer(s.appDb, s.cfg);
    const attempts = async () => (await readFile(calls, "utf8")).length / 2;
    const logged = async () => (await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'backup.auto'")).rows[0].n;
    await Promise.all([tick(), tick()]);
    later(59);
    await tick();
    expect([await attempts(), await logged()]).toEqual([1, 1]);
    later(61);
    await tick();
    expect([await attempts(), await logged()]).toEqual([2, 1]);
    later(24 * 60);
    await tick();
    expect([await attempts(), await logged()]).toEqual([3, 2]);
    expect((await readdir(s.cfg.backupDir)).filter((f) => f.includes("getu-")).sort()).toEqual([3, 4, 5].map((d) => `getu-2026090${d}T010000Z-auto.dump`));
    later(400 * 24 * 60); // Past a year even the newest three go.
    await tick();
    expect((await readdir(s.cfg.backupDir)).filter((f) => f.includes("getu-"))).toEqual([]);
    s.cfg.dump = good;
    setNow(NOW);
  });

  it("an auto dump's name ends in -auto.dump, and a name without the random part still lists", async () => {
    const old = "getu-20260901T010000Z-auto.dump";
    await writeFile(`${s.cfg.backupDir}/${old}`, "x");
    const { name } = await runBackup(s.appDb, s.cfg, "auto");
    expect(name).toMatch(/^getu-\d{8}T\d{6}Z-[0-9a-f]{6}-auto\.dump$/);
    expect((await listBackups(s.appDb, s.cfg)).map((b) => b.name)).toEqual([name, old]);
  });

  it("a dump that never ends is killed, recorded as failed and leaves no file", async () => {
    const good = s.cfg.dump;
    s.cfg.dump = ["sleep", "60"];
    const before = await readdir(s.cfg.backupDir);
    await expect(runBackup(s.appDb, s.cfg, "auto", undefined, 200)).rejects.toThrow("SIGKILL");
    expect(await readdir(s.cfg.backupDir)).toEqual(before);
    expect((await s.db.query("SELECT value FROM platform_setting WHERE key = 'lastBackup'")).rows[0].value).toMatchObject({ ok: false });
    s.cfg.dump = good;
  });

  it("dumps of one second keep apart, and a recent one before a generation counts for five minutes", async () => {
    const lea = await as(s.app, "lea");
    expect(await hasRecentDump(s.appDb, s.cfg)).toBe(false);
    const [a, b] = await Promise.all([runBackup(s.appDb, s.cfg, "before_generate"), runBackup(s.appDb, s.cfg, "before_generate")]);
    expect(a.name).not.toBe(b.name);
    expect((await lea("GET", `/backups/${a.name}`)).statusCode).toBe(200);
    expect((await lea("GET", "/audit.csv")).headers["cache-control"]).toBe("private, no-store");
    later(4);
    expect(await hasRecentDump(s.appDb, s.cfg)).toBe(true);
    later(6);
    expect(await hasRecentDump(s.appDb, s.cfg)).toBe(false);
    setNow(NOW);
  });
});
