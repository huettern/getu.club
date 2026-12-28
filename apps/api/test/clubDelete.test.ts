import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clubRowCounts, createClub, deleteClub } from "../src/clubs.js";
import { withClub } from "../src/db.js";
import { setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { s = await setup(); });
afterAll(() => s.close());

describe("deleteClub", () => {
  it("removes every row of the club and the accounts left without a club, keeps the other club and the audit history", async () => {
    const b = (await createClub(s.db, { slug: "b-club", name: "B Club", adminEmail: "bea@example.test", adminName: "Bea" }, "http://x", "Plattform (CLI)")).club.id;
    await withClub(s.db, b, async (c) => {
      await c.query("INSERT INTO facility (name) VALUES ('Halle B')");
      const t = (await c.query("INSERT INTO training (name, pos) VALUES ('T', 0) RETURNING id")).rows[0].id;
      const g = (await c.query("INSERT INTO training_group (name, level, coaches_needed, training_id, pos) VALUES ('G', 'x', 1, $1, 0) RETURNING id", [t])).rows[0].id;
      const p = (await c.query("INSERT INTO person (name, roles, section) VALUES ('Turner', '{participant}', 'Tu') RETURNING id")).rows[0].id;
      await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [p, g]);
      await c.query("INSERT INTO audit_log (actor, area, action, text) VALUES ('x', 'system', 'only.b', 'nur B')");
    });
    // lea (another club) and a platform admin join B: both accounts stay, Bea's goes.
    await s.db.query("INSERT INTO account (email, platform_admin) VALUES ('pia@example.test', true)");
    await s.db.query("INSERT INTO person (club_id, name, roles, section, account_id) SELECT $1, email, '{coach}', 'Tu', id FROM account WHERE email IN ('lea@getu.test', 'pia@example.test')", [b]);
    const before = await clubRowCounts(s.db, "a-club-does-not-exist");
    expect(before).toBeNull();
    const a = (await s.db.query("SELECT slug FROM club WHERE id = $1", [s.clubId])).rows[0].slug;
    const aBefore = (await clubRowCounts(s.db, a))!.counts;
    const accounts = (await s.db.query("SELECT count(*)::int AS n FROM account")).rows[0].n;
    const bInfo = (await clubRowCounts(s.db, "b-club"))!;
    expect(bInfo.counts.facility).toBe(1);
    expect(bInfo.counts.person).toBe(4);

    await deleteClub(s.db, "b-club", "Plattform (CLI)");

    expect((await s.db.query("SELECT 1 FROM club WHERE id = $1", [b])).rowCount).toBe(0);
    for (const t of Object.keys(bInfo.counts)) expect((await s.db.query(`SELECT count(*)::int AS n FROM ${t} WHERE club_id = $1`, [b])).rows[0].n, t).toBe(0);
    expect((await clubRowCounts(s.db, a))!.counts).toEqual(aBefore);
    expect((await s.db.query("SELECT count(*)::int AS n FROM account")).rows[0].n).toBe(accounts - 1);
    expect((await s.db.query("SELECT email FROM account WHERE email IN ('bea@example.test', 'pia@example.test', 'lea@getu.test') ORDER BY 1")).rows.map((r) => r.email)).toEqual(["lea@getu.test", "pia@example.test"]);
    const log = (await s.db.query("SELECT action, target_club_id FROM platform_audit WHERE action IN ('club.create', 'club.delete') AND detail->>'slug' = 'b-club' ORDER BY id")).rows;
    expect(log).toEqual([{ action: "club.create", target_club_id: null }, { action: "club.delete", target_club_id: null }]);
    await expect(deleteClub(s.db, "b-club", "Plattform (CLI)")).rejects.toThrow();
  });
});
