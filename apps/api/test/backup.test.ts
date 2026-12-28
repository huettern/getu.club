import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isoWeekday } from "../src/plan.js";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { backupRecipients, hasRecentDump, listBackups, runBackup, startBackupTimer } from "../src/backup.js";
import { as, keepData, pgRestore, restoreList, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea");
});
afterAll(() => s.close());

describe("backups", () => {
  const reset = keepData(() => s.db);
  beforeEach(async () => {
    await reset();
    for (const f of readdirSync(s.cfg.backupDir)) rmSync(`${s.cfg.backupDir}/${f}`);
  });

  it("a manual backup is a real dump, listed, downloadable and audited", async () => {
    const r = await lea("POST", "/backups");
    expect(r.statusCode).toBe(201);
    const b = r.json();
    expect(b).toMatchObject({ trigger: "manual", person: "lea@getu.test" });
    expect(b.size).toBeGreaterThan(0);
    const list = (await lea("GET", "/backups")).json();
    expect(list.map((x: { name: string }) => x.name)).toContain(b.name);
    const dl = await lea("GET", `/backups/${b.name}`);
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.length).toBe(b.size);
    const listing = restoreList(dl.rawPayload);
    if (listing) { expect(listing.status, listing.stderr).toBe(0); expect(listing.stdout).toContain("TABLE"); }
    else console.warn("no pg_restore and no test database container: only checked that the dump is non-empty");
    const log = (await lea("GET", "/platform/audit?area=backup")).json().items;
    expect(log.some((e: { action: string }) => e.action === "backup.create")).toBe(true);
  });

  it("names are matched against the listing, never used as a path", async () => {
    for (const n of ["..%2Fx", "%2E%2E%2Fpackage.json", "nope.dump", "getu-20260101T000000Z-auto.dump"])
      expect((await lea("GET", `/backups/${n}`)).statusCode, n).toBe(404);
  });

  it("status has the documented shape", async () => {
    expect((await lea("POST", "/backups")).statusCode).toBe(201);
    const st = (await lea("GET", "/admin/status")).json();
    expect(st).toMatchObject({ env: "test", version: "abc1234", buildDate: "2026-11-12", publicUrl: "http://localhost:8080", database: { reachable: true }, lastBackup: { ok: true } });
    expect(st.database.migration).toMatch(/^\d{3}_.*\.sql$/);
    expect(st.sessions).toBeGreaterThan(0);
  });

  it("a second manual backup within 5 minutes answers with the first and writes nothing", async () => {
    const first = (await lea("POST", "/backups")).json();
    const logged = async () => (await lea("GET", "/platform/audit?area=backup")).json().items.length;
    const before = await logged();
    const r = await lea("POST", "/backups");
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual(first);
    expect((await lea("GET", "/backups")).json()).toHaveLength(1);
    expect(await logged()).toBe(before);
  });

  it("a failing dump is reported in the status and fails the request", async () => {
    const good = s.cfg.dump.slice();
    s.cfg.dump.splice(0, s.cfg.dump.length, "false");
    expect((await lea("POST", "/backups")).statusCode).toBe(500);
    s.cfg.dump.splice(0, s.cfg.dump.length, ...good);
    expect((await lea("GET", "/admin/status")).json().lastBackup.ok).toBe(false);
  });

  it("generate takes a backup first, and does not apply when the backup fails", async () => {
    await s.db.query("UPDATE training SET archived = true");
    const hall = (await lea("POST", "/halls", { name: "BH" })).json();
    const t = (await lea("POST", "/trainings", { name: "Backup Test" })).json();
    // a fixed school week: the seeded holidays (Weihnachtsferien) would skip the real-clock range around Christmas
    const range = { from: "2031-03-03", to: "2031-03-12" };
    await lea("POST", `/trainings/${t.id}/times`, { weekday: isoWeekday(range.from), startTime: "18:00", endTime: "19:00", hallId: hall.id });
    await lea("POST", `/trainings/${t.id}/groups`, { name: "BT", level: "x", coachesNeeded: 1, rotation: ["Ba"], perSession: 1 });
    const p = (await lea("POST", "/plan/preview", range)).json();
    const sessions = async () => (await s.db.query("SELECT count(*)::int AS n FROM session")).rows[0].n;
    const before = await sessions();
    const good = s.cfg.dump.slice();
    s.cfg.dump.splice(0, s.cfg.dump.length, "false");
    expect((await lea("POST", "/plan/generate", { ...range, token: p.token })).statusCode).toBe(500);
    expect(await sessions()).toBe(before);
    s.cfg.dump.splice(0, s.cfg.dump.length, ...good);
    expect((await lea("POST", "/plan/generate", { ...range, token: p.token })).statusCode).toBe(200);
    expect(await sessions()).toBeGreaterThan(before);
    expect((await lea("GET", "/backups")).json().some((x: { trigger: string }) => x.trigger === "before_generate")).toBe(true);
  });
});

describe("BACKUP_AGE_RECIPIENT", () => {
  it("takes age public keys only", () => {
    const key = `age1${"q".repeat(58)}`;
    expect(backupRecipients(undefined)).toEqual([]);
    expect(backupRecipients(` ${key}, ${key} `)).toEqual([key, key]);
    for (const bad of ["age1short", `AGE-SECRET-KEY-1${"Q".repeat(58)}`, `${key} -o`]) expect(() => backupRecipients(bad), bad).toThrow("BACKUP_AGE_RECIPIENT");
  });
});

const hasAge = ["age", "age-keygen"].every((c) => !spawnSync(c, ["--version"]).error);

describe.skipIf(!hasAge)("encrypted backups (skipped where age and age-keygen are not installed)", () => {
  let dir: string;
  let identity: string;
  beforeAll(async () => {
    dir = await mkdtemp(`${tmpdir()}/getu-age-`);
    identity = `${dir}/key`;
    execFileSync("age-keygen", ["-o", identity], { stdio: "ignore" });
    s.cfg.backupRecipients = [execFileSync("age-keygen", ["-y", identity], { encoding: "utf8" }).trim()];
    for (const f of readdirSync(s.cfg.backupDir)) rmSync(`${s.cfg.backupDir}/${f}`);
  });
  afterAll(async () => {
    delete s.cfg.backupRecipients;
    await rm(dir, { recursive: true, force: true });
  });

  it("the key age-keygen makes here is accepted", () => {
    expect(backupRecipients(s.cfg.backupRecipients![0])).toEqual(s.cfg.backupRecipients);
  });

  it("a dump is written encrypted, listed and downloadable, and restores after decryption", async (ctx) => {
    const b = await runBackup(s.appDb, s.cfg, "before_generate");
    expect(b).toMatchObject({ encrypted: true, name: expect.stringMatching(/-before_generate\.dump\.age$/) });
    expect(await hasRecentDump(s.appDb, s.cfg)).toBe(true);
    const file = await readFile(`${s.cfg.backupDir}/${b.name}`);
    expect(file.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
    expect((await lea("GET", `/backups/${b.name}`)).rawPayload).toEqual(file);
    const dump = execFileSync("age", ["-d", "-i", identity], { input: file, maxBuffer: 1 << 28 });

    const schema: string = (await s.db.query("SELECT current_schema() AS s")).rows[0].s;
    const count = async (of: string) => (await s.db.query(`SELECT (SELECT count(*) FROM ${of}.person)::int AS people, (SELECT count(*) FROM ${of}.account)::int AS accounts`)).rows[0];
    // the original moves aside, so the restore builds a second schema under the dumped name; then they swap back
    await s.db.query(`ALTER SCHEMA ${schema} RENAME TO ${schema}_orig`);
    try {
      const r = pgRestore(dump);
      if (!r) return ctx.skip();
      expect(r.status, r.stderr).toBe(0);
      const restored = await count(schema);
      expect(restored).toEqual(await count(`${schema}_orig`));
      expect(restored.people).toBeGreaterThan(0);
    } finally {
      await s.db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; ALTER SCHEMA ${schema}_orig RENAME TO ${schema}`);
    }
  });

  it("a failure of pg_dump or of age fails the backup and leaves no file", async () => {
    const before = readdirSync(s.cfg.backupDir);
    const good = s.cfg.dump;
    const keys = s.cfg.backupRecipients!;
    s.cfg.dump = ["sh", "-c", "echo half; exit 1"];
    await expect(runBackup(s.appDb, s.cfg, "auto")).rejects.toThrow("pg_dump exited with 1");
    s.cfg.dump = ["head", "-c", "10000000", "/dev/zero"]; // more than a pipe holds
    s.cfg.backupRecipients = ["age1wrong"];
    await expect(runBackup(s.appDb, s.cfg, "auto", undefined, 10_000)).rejects.toThrow("age exited with 1");
    s.cfg.dump = good;
    s.cfg.backupRecipients = keys;
    expect(readdirSync(s.cfg.backupDir)).toEqual(before);
  });

  it("plain and encrypted dumps age out together, and a cut-off encrypted one is cleaned up", async () => {
    for (const f of readdirSync(s.cfg.backupDir)) rmSync(`${s.cfg.backupDir}/${f}`);
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('backupEnabled', 'false') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
    const names = ["getu-20250101T010000Z-auto.dump", "getu-20250102T010000Z-auto.dump.age", "getu-20250103T010000Z-auto.dump", "getu-20250104T010000Z-auto.dump.age", "getu-20250105T010000Z-auto.dump.age"];
    for (const f of [...names, ".getu-20250106T010000Z-auto.dump.age.tmp"]) writeFileSync(`${s.cfg.backupDir}/${f}`, "x");
    const tick = startBackupTimer(s.appDb, s.cfg);
    expect(readdirSync(s.cfg.backupDir).sort()).toEqual(names);
    expect((await listBackups(s.appDb, s.cfg)).map((b) => b.encrypted)).toEqual([true, true, false, true, false]);
    await tick();
    expect(readdirSync(s.cfg.backupDir)).toEqual([]); // all older than a year
  });
});
