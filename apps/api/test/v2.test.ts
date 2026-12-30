import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { below } from "../src/clients.js";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { appUrl, as, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const counts = async (where = "true") => (await s.db.query(`SELECT prefix, route, client, count::int FROM request_count_day WHERE ${where} ORDER BY 1, 2, 3`)).rows;

describe("X-Client", () => {
  it("compares dotted versions", () => {
    expect(below("0.1.9", "0.1.10")).toBe(true);
    expect(below("1.0", "1.0.0")).toBe(false);
    expect(below("2", "1.9.9")).toBe(false);
  });

  it("counts platform and numeric version of a logged-in client, and everything else as unknown", async () => {
    const h = (x: string) => ({ "x-client": x });
    for (const [v, c] of [["v1", undefined], ["v2", "web/core-move-2"], ["v2", "web/0.1.30-abc123"], ["v2", undefined]] as const) {
      const lea = await as(s.app, "lea", v, c ? h(c) : {});
      expect((await lea("GET", "/people")).statusCode).toBe(200);
    }
    expect((await s.app.inject({ method: "GET", url: "/api/v2/public/login-page", headers: h("web/9.9.9") })).statusCode).toBe(200);
    await expect.poll(async () => (await counts("route = 'GET /public/login-page'")).length).toBe(1);
    await expect.poll(async () => (await counts("route = 'GET /people'")).reduce((n, r) => n + r.count, 0)).toBe(4);
    expect(await counts("route = 'GET /people'")).toEqual([
      { prefix: "/api/v1", route: "GET /people", client: "unknown", count: 1 },
      { prefix: "/api/v2", route: "GET /people", client: "unknown", count: 2 },
      { prefix: "/api/v2", route: "GET /people", client: "web/0.1.30", count: 1 },
    ]);
    expect(await counts("route = 'GET /public/login-page'")).toEqual([{ prefix: "/api/v2", route: "GET /public/login-page", client: "unknown", count: 1 }]); // no session
  });

  it("answers 426 below the platform minimum on v2 only, never for healthz or web, and checks the leading numbers of a build suffix", async () => {
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('minAndroidVersion', '\"0.2.0\"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
    const get = (v: string, c: string, path = "/public/login-page") => s.app.inject({ method: "GET", url: `/api/${v}${path}`, headers: { "x-client": c } });
    const old = await get("v2", "android/0.1.9");
    expect(old.statusCode).toBe(426);
    expect(old.json()).toMatchObject({ status: 426, code: "client_outdated" });
    expect((await get("v2", "android/0.2.0")).statusCode).toBe(200);
    expect((await get("v2", "android/0.1.9", "/healthz")).statusCode).toBe(200);
    expect((await get("v2", "web/0.0.1")).statusCode).toBe(200);
    expect((await get("v2", "android/0.1.9-abc")).statusCode).toBe(426);
    expect((await get("v2", "android/nightly")).statusCode).toBe(200);
    expect((await get("v1", "android/0.1.9")).statusCode).toBe(200);
    await s.db.query("DELETE FROM platform_setting WHERE key = 'minAndroidVersion'");
  });

  it("platform settings carry the minimums in v2 only", async () => {
    const lea = await as(s.app, "lea", "v2");
    expect((await lea("GET", "/platform/settings")).json()).toMatchObject({ minAndroidVersion: "0", minIosVersion: "0" });
    expect((await lea("PATCH", "/platform/settings", { minIosVersion: "1.2" })).json().minIosVersion).toBe("1.2");
    expect((await lea("PATCH", "/platform/settings", { minIosVersion: "abc" })).statusCode).toBe(400);
    expect((await (await as(s.app, "lea"))("GET", "/platform/settings")).json()).not.toHaveProperty("minIosVersion");
    await lea("PATCH", "/platform/settings", { minIosVersion: "0" });
  });

  it("switches the privacy gate on and off through privacyVersion", async () => {
    const lea = await as(s.app, "lea", "v2");
    expect((await lea("GET", "/platform/settings")).json().privacyVersion).toBeNull();
    expect((await lea("PATCH", "/platform/settings", { privacyVersion: "" })).statusCode).toBe(400);
    expect((await lea("PATCH", "/platform/settings", { privacyVersion: "2027-01" })).json().privacyVersion).toBe("2027-01");
    expect((await lea("GET", "/people")).json()).toMatchObject({ code: "privacy_acceptance_required" }); // the gate applies to the admin too
    expect((await lea("PATCH", "/platform/settings", { privacyVersion: null })).json().privacyVersion).toBeNull(); // without accepting
  });
});

describe("minimum versions and who may set them", () => {
  it("only a platform admin sets them, and not through the club settings", async () => {
    await s.db.query("UPDATE account SET platform_admin = false WHERE id = (SELECT account_id FROM person WHERE name = 'Lea' LIMIT 1)");
    const lea = await as(s.app, "lea", "v2");
    expect((await lea("PATCH", "/platform/settings", { minAndroidVersion: "9.0" })).statusCode).toBe(403);
    expect((await lea("PATCH", "/settings", { minAndroidVersion: "9.0" })).statusCode).toBe(400);
    await s.db.query("UPDATE account SET platform_admin = true WHERE id = (SELECT account_id FROM person WHERE name = 'Lea' LIMIT 1)");
  });

  it("the app role (not the owner) reads the minimum on every android request", async () => {
    const asApp = new pg.Pool({ connectionString: appUrl(), options: (s.appDb as any).options?.options });
    const app = buildApp(asApp, s.cfg);
    await app.ready();
    const get = (c: string) => app.inject({ method: "GET", url: "/api/v2/public/login-page", headers: { "x-client": c } });
    try {
      expect((await get("android/0.1.0")).statusCode).toBe(200);
      await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('minAndroidVersion', '\"1.0\"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
      expect((await get("android/0.1.0")).statusCode).toBe(426);
      expect((await get("android/1.0.1")).statusCode).toBe(200);
    } finally {
      await s.db.query("DELETE FROM platform_setting WHERE key = 'minAndroidVersion'");
      await app.close();
      await asApp.end();
    }
  });
});

describe("links to the test versions of the apps", () => {
  const empty = { androidTestGroupUrl: "", androidTestUrl: "", iosTestUrl: "" };
  const set = { androidTestGroupUrl: "https://example.org/group", androidTestUrl: "https://example.org/play", iosTestUrl: "https://example.org/flight" };

  it("are empty by default, set by the platform admin, read by any login, v2 only", async () => {
    const lea = await as(s.app, "lea", "v2");
    const marco = await as(s.app, "marco", "v2");
    expect((await marco("GET", "/app-links")).json()).toEqual(empty);
    expect((await lea("PATCH", "/platform/settings", set)).json()).toMatchObject(set);
    expect((await marco("GET", "/app-links")).json()).toEqual(set);
    expect((await marco("PATCH", "/platform/settings", empty)).statusCode).toBe(403);
    expect((await s.app.inject({ method: "GET", url: "/api/v2/app-links" })).statusCode).toBe(401);
    expect((await (await as(s.app, "marco"))("GET", "/app-links")).statusCode).toBe(404);
    expect((await s.app.inject({ method: "GET", url: "/api/v2/public/login-page" })).body).not.toContain("example.org");
  });

  it("take https only", async () => {
    const lea = await as(s.app, "lea", "v2");
    for (const k of Object.keys(empty)) for (const v of ["http://example.org", "javascript:alert(1)", `https://example.org/${"a".repeat(500)}`])
      expect((await lea("PATCH", "/platform/settings", { [k]: v })).statusCode, `${k} ${v.slice(0, 30)}`).toBe(400);
  });
});

describe("v2 shapes", () => {
  it("me and people have no section, people list groupIds, the role is participant", async () => {
    const lea = await as(s.app, "lea", "v2");
    expect((await lea("GET", "/me")).json()).not.toHaveProperty("section");
    const people = (await lea("GET", "/people")).json();
    expect(people.every((p: any) => !("section" in p) && !("gymnastGroupId" in p) && Array.isArray(p.groupIds))).toBe(true);
    expect(people.find((p: any) => p.roles.includes("participant")).groupIds).toHaveLength(1);
    expect(people.some((p: any) => p.roles.includes("gymnast"))).toBe(false);
  });

  it("participants take groupIds, at most one", async () => {
    const lea = await as(s.app, "lea", "v2");
    const list = (await lea("GET", "/participants")).json();
    expect(list[0]).toMatchObject({ groupIds: [expect.any(String)], archived: false });
    expect((await lea("GET", "/gymnasts")).statusCode).toBe(404);
    const [g1, g2] = (await lea("GET", "/groups")).json().map((g: any) => g.id);
    expect((await lea("POST", "/participants", { firstName: "Neu", lastName: "Test", groupIds: [g1, g2] })).statusCode).toBe(400);
    expect((await lea("POST", "/participants", { firstName: "Neu", lastName: "Test", groupIds: [] })).statusCode).toBe(400);
    const made = await lea("POST", "/participants", { firstName: "Neu", lastName: "Test", groupIds: [g1] });
    expect(made.statusCode).toBe(201);
    const id = made.json().id;
    expect((await lea("PATCH", `/participants/${id}`, { groupIds: [g2] })).json().groupIds).toEqual([g2]);
    expect((await lea("PATCH", `/participants/${id}`, { archived: true })).json().groupIds).toEqual([g2]);
    expect((await lea("PATCH", `/participants/${id}`, { groupIds: [] })).statusCode).toBe(400); // a pure participant keeps a group
  });

  it("facilities hold a map of upper-case codes that a write replaces", async () => {
    const lea = await as(s.app, "lea", "v2");
    const made = (await lea("POST", "/facilities", { name: "Halle V2" })).json();
    expect(made.resources).toEqual({ BA: 1, RE: 1, BO: 1, SSB: 0, SR: 1, SP: 1 });
    expect((await lea("PATCH", `/facilities/${made.id}`, { resources: { BA: 3 } })).json().resources).toEqual({ BA: 3 });
    expect((await lea("PATCH", `/facilities/${made.id}`, { resources: { Ba: 3 } })).statusCode).toBe(400);
    expect((await lea("GET", "/halls")).statusCode).toBe(404);
  });

  it("groups lose their plan settings, which live under /packets/getu/groups", async () => {
    const lea = await as(s.app, "lea", "v2");
    const g = (await lea("GET", "/groups")).json()[0];
    expect(g).toHaveProperty("participantCount");
    expect(g).not.toHaveProperty("rotation");
    expect(g).not.toHaveProperty("gymnastCount");
    const all = (await lea("GET", "/packets/getu/groups")).json();
    expect(all.find((x: any) => x.groupId === g.id)).toEqual({ groupId: g.id, rotation: expect.any(Array), perSession: expect.any(Number) });
    const put = await lea("PUT", `/packets/getu/groups/${g.id}`, { rotation: ["BO", "SP"], perSession: 1 });
    expect(put.json()).toEqual({ groupId: g.id, rotation: ["BO", "SP"], perSession: 1 });
    expect((await lea("PUT", `/packets/getu/groups/${g.id}`, { rotation: ["Bo"], perSession: 1 })).statusCode).toBe(400);
    expect((await lea("PUT", `/packets/getu/groups/${g.id}`, { rotation: ["BO"], perSession: 2 })).statusCode).toBe(400);
    expect((await (await as(s.app, "lea"))("GET", "/groups")).json().find((x: any) => x.id === g.id)).toMatchObject({ rotation: ["Bo", "Sp"], perSession: 1 });
    expect((await (await as(s.app, "marco", "v2"))("PUT", `/packets/getu/groups/${g.id}`, { rotation: [], perSession: 0 })).statusCode).toBe(403);
  });

  it("a group has a colour (ADR 0017): set, changed, cleared, validated, v2 only; the training colour is v1 only", async () => {
    const lea = await as(s.app, "lea", "v2");
    const v1 = await as(s.app, "lea");
    const tid = (await lea("GET", "/trainings")).json()[0].id;
    const mk = (b: object) => lea("POST", `/trainings/${tid}/groups`, { name: "Farbe", level: "L", coachesNeeded: 1, ...b });
    const plain = (await mk({})).json();
    expect(plain.color).toBeNull();
    const free = (await mk({ color: "#a1b2c3" })).json();
    expect(free.color).toBe("#a1b2c3");
    const patch = (b: object) => lea("PATCH", `/groups/${free.id}`, b);
    expect((await patch({ color: "wood" })).json().color).toBe("wood");
    expect((await patch({ name: "Farbe 2" })).json().color).toBe("wood"); // absent: unchanged
    expect((await patch({ color: null })).json().color).toBeNull();
    for (const bad of ["plum", "#A1B2C3", "#fff", "#a1b2c3\n", "red; background:url(x)", "url(x)"]) {
      expect((await patch({ color: bad })).json().code, bad).toBe("validation");
      expect((await mk({ color: bad })).statusCode, bad).toBe(400);
      await expect(s.db.query("UPDATE training_group SET color = $1 WHERE id = $2", [bad, free.id]), bad).rejects.toThrow(/check/i);
    }
    expect((await (await as(s.app, "marco", "v2"))("PATCH", `/groups/${free.id}`, { color: "olive" })).statusCode).toBe(403);
    await patch({ color: "violet" });
    expect((await lea("GET", "/groups")).json().find((g: any) => g.id === free.id).color).toBe("violet");
    const day = (await lea("GET", "/plan?from=2026-09-14&to=2026-09-14")).json()[0];
    expect(day.sessions[0].groups[0].group).toHaveProperty("color");
    expect(day.sessions[0].training).not.toHaveProperty("color");
    expect((await lea("GET", "/trainings")).json()[0]).not.toHaveProperty("color");
    const pv = (await lea("POST", "/plan/preview", { from: "2099-01-05", to: "2099-02-01" })).json(); // far ahead: the preview refuses past dates, and no test reads today
    expect(pv.items.length).toBeGreaterThan(0);
    for (const i of pv.items) expect(i).not.toHaveProperty("color");
    expect((await lea("POST", "/trainings", { name: "X", color: "plum" })).statusCode).toBe(400);
    expect((await lea("PATCH", `/trainings/${tid}`, { color: "plum" })).statusCode).toBe(400);
    expect((await lea("GET", `/attendance?date=2026-09-14`)).json().groups[0].group).toHaveProperty("color");
    const old = (await v1("GET", "/groups")).json().find((g: any) => g.id === free.id);
    expect(old).not.toHaveProperty("color");
    expect((await v1("GET", "/trainings")).json()[0]).toHaveProperty("color");
    expect((await v1("PATCH", `/groups/${free.id}`, { color: "wood" })).statusCode).toBe(400);
  });

  it("calendar, sessions and plan use facility and resource names", async () => {
    const lea = await as(s.app, "lea", "v2");
    const f = (await lea("GET", "/facilities")).json()[0];
    const c = (await lea("POST", "/calendar", { from: "2026-12-01", to: "2026-12-01", label: "zu", noTraining: true, facilityId: f.id, kind: "facility_closed" })).json();
    expect(c).toMatchObject({ facilityId: f.id, trainingId: null, kind: "facility_closed" });
    expect((await lea("PATCH", `/calendar/${c.id}`, { label: "zu 2" })).json()).toMatchObject({ facilityId: null, trainingId: null, kind: "facility_closed" }); // PATCH replaces the scope
    expect((await (await as(s.app, "lea"))("GET", `/calendar?from=2026-12-01&to=2026-12-01`)).json()[0]).toMatchObject({ hallId: null, kind: "hall_closed" });
    expect((await lea("GET", "/plan?from=2026-12-01&to=2026-12-01")).json()[0].calendar).toMatchObject([{ id: c.id, label: "zu 2" }]); // a sealed label resolves by this id
    expect((await (await as(s.app, "lea"))("GET", "/plan?from=2026-12-01&to=2026-12-01")).json()[0].calendar[0]).not.toHaveProperty("id"); // v1 unchanged
    const day = (await lea("GET", "/plan?from=2026-09-14&to=2026-09-14")).json()[0];
    const g = day.sessions[0].groups[0];
    expect(day.sessions[0]).toHaveProperty("facility");
    expect(day.sessions[0]).not.toHaveProperty("hall");
    expect(g.resources.every((r: string) => r === r.toUpperCase())).toBe(true);
    expect((await lea("PATCH", `/group-sessions/${g.id}`, { resources: ["Ba"] })).statusCode).toBe(400);
    expect((await lea("PATCH", `/group-sessions/${g.id}`, { resources: ["BA"] })).json().resources).toEqual(["BA"]);
  });

  it("absent nullable properties mean null in PUT bodies", async () => {
    const lea = await as(s.app, "lea", "v2");
    const id = (await s.db.query("SELECT cs.id FROM coach_slot cs WHERE cs.person_id IS NOT NULL ORDER BY cs.id LIMIT 1")).rows[0].id; // an assigned slot: the PUT must free it
    expect((await lea("PUT", `/coach-slots/${id}/assignee`, {})).json().person).toBeNull();
  });

  it("a participant with another role can lose the role with groupIds []", async () => {
    const lea = await as(s.app, "lea", "v2");
    const g = (await lea("GET", "/groups")).json()[0].id;
    const p = (await lea("POST", "/people", { firstName: "Doppel", lastName: "Rolle", roles: ["coach", "participant"] })).json();
    expect((await lea("PATCH", `/participants/${p.id}`, { groupIds: [g] })).json().groupIds).toEqual([g]);
    const r = await lea("PATCH", `/participants/${p.id}`, { groupIds: [] });
    expect(r.statusCode).toBe(200);
    expect(r.json().roles).toEqual(["coach"]);
  });

  it("has no /disciplines", async () => {
    expect((await (await as(s.app, "lea", "v2"))("GET", "/disciplines")).statusCode).toBe(404);
  });
});

describe("v2 routes are classified and guarded", () => {
  it("the element routes live under /packets/getu and need the packet", async () => {
    const lea = await as(s.app, "lea", "v2");
    expect((await lea("GET", "/elements")).statusCode).toBe(404);
    expect((await lea("GET", "/packets/getu/elements")).statusCode).toBe(200);
    expect((await lea("GET", "/packets/getu/elements?apparatus=Bo")).statusCode).toBe(400);
    const before = (await s.db.query("SELECT features FROM club")).rows[0].features;
    await s.db.query("UPDATE club SET features = '{trainingsplan,attendance}', packets = '{}'");
    expect((await lea("GET", "/packets/getu/groups")).statusCode).toBe(403);
    await s.db.query("UPDATE club SET features = $1, packets = '{getu}'", [before]);
  });
});

describe("the v2 contract", () => {
  it("lists no nullable property as required", () => {
    // line scan of the bundle, whose block style is fixed by redocly: schemas at 4 spaces, properties at 8
    const lines = readFileSync(new URL("../../../api/v2/openapi.yaml", import.meta.url), "utf8").split("\n");
    const start = lines.indexOf("  schemas:");
    const bad: string[] = [];
    let schema = "", section = "", required: string[] = [], prop = "";
    const nullable = new Set<string>();
    const close = () => { for (const r of required) if (nullable.has(r)) bad.push(`${schema}.${r}`); required = []; nullable.clear(); };
    for (const l of lines.slice(start + 1)) {
      if (/^\S/.test(l)) break;
      let m: RegExpMatchArray | null;
      if ((m = l.match(/^ {4}(\w+):$/))) { close(); schema = m[1]; section = ""; }
      else if ((m = l.match(/^ {6}(\w+):/))) section = m[1];
      else if (section === "required" && (m = l.match(/^ {8}- (\w+)$/))) required.push(m[1]);
      else if (section === "properties" && (m = l.match(/^ {8}(\w+):/))) prop = m[1];
      else if (section === "properties" && /^ {12}- 'null'$/.test(l)) nullable.add(prop);
    }
    close();
    expect(bad).toEqual([]);
  });
});
