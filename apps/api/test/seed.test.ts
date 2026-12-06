import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareDatabase } from "../src/db.js";
import { seed } from "../src/seed.js";
import { findClashes } from "../src/plan.js";
import { as, assertTestUrl, haveCatalogue, setup, ymd } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
afterAll(() => s.close());

describe("seed", () => {
  it("loads the real Leiterplanung", async () => {
    expect((await s.db.query("SELECT count(*)::int AS n FROM group_session")).rows[0].n).toBe(772); // 1020 sheet rows minus the ones in holidays
    const marco = await as(s.app, "marco");
    const day = (await marco("GET", "/plan?from=2026-11-13&to=2026-11-13")).json()[0];
    const slot = (name: string) => day.sessions.flatMap((x: any) => x.groups).find((g: any) => g.group.name === name).slots;
    expect(slot("Tu 1")).toMatchObject([{ person: { name: "Marco" }, origin: "regular" }]);
    expect(slot("Tu 3")).toMatchObject([{ person: { name: "Timo" }, origin: "regular" }]);
    expect(slot("Tu/Ti")).toMatchObject([{ person: null, origin: null }]);
  });

  it("loads the gymnasts per group and links Urs, Timo and the sheet's gymnasts", async () => {
    const { rows } = await s.db.query("SELECT g.name, count(*)::int AS n FROM person p JOIN participation x ON x.person_id = p.id JOIN training_group g ON g.id = x.group_id WHERE 'participant' = ANY(p.roles) GROUP BY g.name");
    expect(Object.fromEntries(rows.map((r) => [r.name, r.n]))).toEqual({ "Tu 1": 8, "Tu 2": 6, "Tu 3": 5, "Tu/Ti": 12, "Ti 1": 6, "Ti 2": 4, "Ti 3": 4, "Ti 4": 4 });
    expect((await s.db.query("SELECT count(*)::int AS n FROM person WHERE 'participant' = ANY(roles) AND NOT EXISTS (SELECT 1 FROM participation WHERE person_id = person.id)")).rows[0].n).toBe(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM person WHERE cardinality(roles) <> (SELECT count(DISTINCT r) FROM unnest(roles) r)")).rows[0].n).toBe(0); // no role twice
    expect((await s.db.query("SELECT count(*)::int AS n FROM person WHERE name IN ('Urs', 'Timo')")).rows[0].n).toBe(2);
    expect((await s.db.query("SELECT p.roles, a.username IS NOT NULL AS login FROM person p LEFT JOIN account a ON a.id = p.account_id WHERE p.name = 'Urs'")).rows[0]).toEqual({ roles: ["coach", "participant"], login: true });
    expect((await s.db.query("SELECT count(*)::int AS n FROM person WHERE name = 'Laura'")).rows[0].n).toBe(2); // the coach and the gymnast
  });

  it("gives every login a verified e-mail, except the username-only coach", async () => {
    const q = async (w: string) => (await s.db.query(`SELECT count(*)::int AS n FROM account WHERE username IS NOT NULL AND ${w}`)).rows[0].n;
    expect(await q("email = username || '@getu.test' AND email_verified_at IS NOT NULL")).toBe(await q("username <> 'umsteiger'"));
    expect((await s.db.query("SELECT username, email FROM account WHERE username IN ('umsteiger', 'lea') ORDER BY 1")).rows).toEqual([{ username: "lea", email: "lea@getu.test" }, { username: "umsteiger", email: null }]);
    expect((await s.db.query("SELECT value FROM platform_setting WHERE key = 'usernameLoginUntil'")).rows[0].value).toBe(ymd(42));
  });

  it("has no discipline clashes on any seeded date", async () => {
    const { rows } = await s.db.query(`SELECT x.date::text AS date, json_build_object('id', h.id, 'name', h.name) AS hall, to_char(x.start_time, 'HH24:MI') AS start, to_char(x.end_time, 'HH24:MI') AS "end",
      t.name AS training, g.name AS "group", gs.resources AS disciplines, (x.status = 'planned' AND gs.status = 'planned') AS planned
      FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN facility h ON h.id = x.facility_id JOIN training t ON t.id = x.training_id JOIN training_group g ON g.id = gs.group_id`);
    const resources = Object.fromEntries((await s.db.query("SELECT id, resources FROM facility")).rows.map((h) => [h.id, h.resources]));
    const byDate = Map.groupBy(rows, (r) => r.date);
    const clashes = [...byDate.values()].flatMap((day) => findClashes(day, resources));
    expect([...new Set(clashes.map((c) => c.date))]).toEqual([]);
  });

  it.skipIf(!haveCatalogue)("loads the element catalogue once, without a person", async () => {
    const n = async (t: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
    expect([await n("packet_getu_element"), await n("packet_getu_element_pictogram")]).toEqual([888, 721]);
    expect((await s.db.query("SELECT person_id FROM packet_getu_element_import")).rows).toEqual([{ person_id: null }]);
  });

  it("is idempotent", async () => {
    expect(await seed(s.db)).toBe(false);
    expect((await s.db.query("SELECT count(*)::int AS n FROM group_session")).rows[0].n).toBe(772); // 1020 sheet rows minus the ones in holidays
  });

  it("loads the rules and the calendar, and no sheet row is edited", async () => {
    const lea = await as(s.app, "lea");
    const trainings = (await lea("GET", "/trainings")).json();
    expect(trainings.map((t: any) => t.name)).toEqual(["Turner Jugend", "Aktive", "Turnerinnen Jugend 1", "Turnerinnen Jugend 2"]);
    expect(trainings.map((t: any) => t.color)).toEqual(["petrol", "slate", "plum", "plum"]);
    expect(trainings[2].times).toMatchObject([{ weekday: 5, startTime: "17:15", endTime: "18:45" }]);
    expect(trainings[0].groups[0]).toMatchObject({ name: "Tu 1", regularCoaches: expect.any(Array) });
    expect((await lea("GET", "/calendar?from=2026-09-28&to=2026-09-28")).json()).toMatchObject([{ from: "2026-09-28", to: "2026-10-09", label: "Herbstferien", kind: "school_holidays", noTraining: true }]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM session s JOIN calendar_entry c ON s.date BETWEEN c.from_date AND c.to_date WHERE c.no_training")).rows[0].n).toBe(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM session WHERE edited OR training_time_id IS NULL")).rows[0].n).toBe(0);
  });

  it("generates all four trainings for a year after the sheet ends", async () => {
    if (ymd(0) > "2028-01-03") return; // the range must not lie in the past
    const lea = await as(s.app, "lea");
    const r = { from: "2028-01-03", to: "2029-01-02" };
    const p = (await lea("POST", "/plan/preview", r)).json();
    expect(new Set(p.items.map((i: any) => i.training))).toEqual(new Set(["Turner Jugend", "Aktive", "Turnerinnen Jugend 1", "Turnerinnen Jugend 2"]));
    expect(p.items.filter((i: any) => i.date === "2028-01-03" || i.date === "2028-01-07")).toHaveLength(7); // Mon: 3 trainings, Fri: 4
    expect((await lea("POST", "/plan/generate", { ...r, token: p.token })).json()).toEqual(p.summary);
    expect((await s.db.query("SELECT count(*)::int AS n FROM session WHERE date >= '2028-01-03'")).rows[0].n).toBe(p.items.filter((i: any) => i.action === "create").length);
  }, 30_000);
});

describe("environment guards", () => {
  it("seed refuses a prod marker and a missing marker", async () => {
    const e = await setup({ seed: false });
    try {
      await e.db.query("UPDATE app_environment SET env = 'prod'");
      await expect(seed(e.db)).rejects.toThrow(/production/);
      await e.db.query("DELETE FROM app_environment");
      await expect(seed(e.db)).rejects.toThrow(/marker/);
      expect((await e.db.query("SELECT count(*)::int AS n FROM person")).rows[0].n).toBe(0);
    } finally {
      await e.close();
    }
  });

  it("test setup refuses a database whose name lacks 'test'", () => {
    expect(() => assertTestUrl("postgres://getu:getu-dev@127.0.0.1:54320/getu")).toThrow(/test/);
    expect(() => assertTestUrl("postgres://u:p@h:1/getu_test")).not.toThrow();
  });
});
