import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgePlatformAudit } from "../src/audit.js";
import { purgeFeedback } from "../src/feedback.js";
import { NOW, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { s = await setup(); });
afterAll(() => s.close());

const DAY = 86400_000;
/** `years` before NOW, one day short of it or one day past it. */
const age = (years: number, past: boolean) => new Date(Date.UTC(NOW.getUTCFullYear() - years, NOW.getUTCMonth(), NOW.getUTCDate()) + (past ? -DAY : 2 * DAY));

describe("retention jobs", () => {
  it("delete feedback with its screenshot 12 months after it was sent", async () => {
    for (const [text, past] of [["alt", true], ["jung", false]] as const)
      await s.db.query("INSERT INTO feedback (at, kind, text, env, screenshot, screenshot_type) VALUES ($1, 'bug', $2, 'test', '\\x89', 'image/png')", [age(1, past), text]);
    await purgeFeedback(s.db, NOW);
    expect((await s.db.query("SELECT text FROM feedback")).rows).toEqual([{ text: "jung" }]);
  });

  it("delete platform log entries after 3 years", async () => {
    await s.db.query("DELETE FROM platform_audit");
    for (const [text, past] of [["alt", true], ["jung", false]] as const)
      await s.db.query("INSERT INTO platform_audit (at, actor, area, action, text) VALUES ($1, 'x', 'system', 'x', $2)", [age(3, past), text]);
    await purgePlatformAudit(s.db, NOW);
    expect((await s.db.query("SELECT text FROM platform_audit")).rows).toEqual([{ text: "jung" }]);
  });
});
