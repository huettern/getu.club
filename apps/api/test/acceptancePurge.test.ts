import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeClosedAcceptances } from "../src/crypto.js";
import { setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { s = await setup(); });
afterAll(() => s.close());

describe("purgeClosedAcceptances", () => {
  it("deletes proofs closed over 3 years ago, keeps younger ones and those of a live account", async () => {
    const add = async (email: string) => (await s.db.query("INSERT INTO account (email) VALUES ($1) RETURNING id", [`${email}@example.test`])).rows[0].id as string;
    const [old, young, live] = [await add("old"), await add("young"), await add("live")];
    for (const id of [old, young, live]) await s.db.query("INSERT INTO privacy_acceptance (account_id, version, channel) VALUES ($1, '1', 'web')", [id]);
    await s.db.query("DELETE FROM account WHERE id = ANY($1)", [[old, young]]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM privacy_acceptance WHERE closed_at IS NOT NULL AND account_id = ANY($1)", [[old, young]])).rows[0].n).toBe(2);
    const closed = new Date("2030-01-10T12:00:00Z");
    await s.db.query("UPDATE privacy_acceptance SET closed_at = $2 WHERE account_id = $1", [old, "2027-01-09T12:00:00Z"]); // 3 years + 1 day before `at`
    await s.db.query("UPDATE privacy_acceptance SET closed_at = $2 WHERE account_id = $1", [young, "2027-01-11T12:00:00Z"]); // 3 years - 1 day
    expect(await purgeClosedAcceptances(s.db, closed)).toBe(1);
    const left = (await s.db.query("SELECT account_id FROM privacy_acceptance WHERE account_id = ANY($1)", [[old, young, live]])).rows.map((r) => r.account_id).sort();
    expect(left).toEqual([young, live].sort());
  });

  it("stamps a proof inserted after its account was deleted, so it is purged later", async () => {
    const orphan = "00000000-0000-4000-8000-0000000000aa";
    await s.db.query("INSERT INTO privacy_acceptance (account_id, version, channel) VALUES ($1, '1', 'web')", [orphan]);
    expect(await purgeClosedAcceptances(s.db, new Date("2020-01-01T00:00:00Z"))).toBe(0);
    expect((await s.db.query("SELECT closed_at IS NOT NULL AS stamped FROM privacy_acceptance WHERE account_id = $1", [orphan])).rows).toEqual([{ stamped: true }]);
    expect(await purgeClosedAcceptances(s.db, new Date("2999-01-01T00:00:00Z"))).toBeGreaterThanOrEqual(1);
    expect((await s.db.query("SELECT 1 FROM privacy_acceptance WHERE account_id = $1", [orphan])).rowCount).toBe(0);
  });
});
