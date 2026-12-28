import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { addLogin, as, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>, head: Awaited<ReturnType<typeof as>>, jsOnly: Awaited<ReturnType<typeof as>>;

beforeAll(async () => {
  s = await setup();
  await addLogin(s.db, { username: "kopf", roles: "{coach,head_coach}" });
  await addLogin(s.db, { username: "jsc", roles: "{coach,js_coach}" });
  [marco, lea, head, jsOnly] = [await as(s.app, "marco"), await as(s.app, "lea"), await as(s.app, "kopf"), await as(s.app, "jsc")];
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("season setting", () => {
  it("defaults to 1 August and is readable by any member", async () => {
    for (const call of [marco, lea, head]) expect((await call("GET", "/settings/season")).json()).toEqual({ startMonth: 8, startDay: 1 });
    expect((await s.app.inject({ method: "GET", url: "/api/v1/settings/season" })).statusCode).toBe(401);
  });

  it("a club admin or a J+S-Coach changes it, others get 403; the change is audited in area settings", async () => {
    expect((await marco("PUT", "/settings/season", { startMonth: 9, startDay: 1 })).statusCode).toBe(403);
    expect((await head("PUT", "/settings/season", { startMonth: 9, startDay: 1 })).statusCode).toBe(403);
    expect((await lea("PUT", "/settings/season", { startMonth: 9, startDay: 15 })).json()).toEqual({ startMonth: 9, startDay: 15 });
    expect((await jsOnly("PUT", "/settings/season", { startMonth: 1, startDay: 1 })).statusCode).toBe(200);
    expect((await marco("GET", "/settings/season")).json()).toEqual({ startMonth: 1, startDay: 1 });
    const log = (await s.db.query("SELECT area, action, detail FROM audit_log WHERE area = 'settings' ORDER BY at, id")).rows;
    expect(log).toEqual([
      { area: "settings", action: "season.update", detail: { from: { startMonth: 8, startDay: 1 }, to: { startMonth: 9, startDay: 15 } } },
      { area: "settings", action: "season.update", detail: { from: { startMonth: 9, startDay: 15 }, to: { startMonth: 1, startDay: 1 } } },
    ]);
    await lea("PUT", "/settings/season", { startMonth: 1, startDay: 1 }); // no change, no log line
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE area = 'settings'")).rows[0].n).toBe(2);
  });

  it("refuses days that do not exist in the month", async () => {
    for (const body of [{ startMonth: 2, startDay: 29 }, { startMonth: 4, startDay: 31 }, { startMonth: 13, startDay: 1 }, { startMonth: 8, startDay: 0 }, { startMonth: 8 }])
      expect((await lea("PUT", "/settings/season", body)).statusCode, JSON.stringify(body)).toBe(400);
    expect((await lea("PUT", "/settings/season", { startMonth: 2, startDay: 28 })).statusCode).toBe(200);
  });
});
