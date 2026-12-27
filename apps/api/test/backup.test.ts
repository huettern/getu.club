import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isoWeekday } from "../src/plan.js";
import { as, restoreList, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea");
});
afterAll(() => s.close());

describe("backups", () => {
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
    const st = (await lea("GET", "/admin/status")).json();
    expect(st).toMatchObject({ env: "test", version: "abc1234", buildDate: "2026-11-12", publicUrl: "http://localhost:8080", database: { reachable: true }, lastBackup: { ok: true } });
    expect(st.database.migration).toMatch(/^\d{3}_.*\.sql$/);
    expect(st.sessions).toBeGreaterThan(0);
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
