import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, haveCatalogue, keepData, loginV1, setup } from "./helpers.js";

// Records what v1 answers on the seeded club, so the move to the core and packet model (ADR 0014 decision 7) can prove v1 did not change.
// Fixed dates only: the test never reads today's date. Rerecord with `vitest -u` only for a reviewed change of the v1 wire.
const FROM = "2026-09-14";
const TO = "2026-10-31";
const DAY = "2026-09-14";
const FAR = { from: "2099-01-05", to: "2099-02-01" }; // far enough ahead that the plan preview accepts it whatever today is

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
// The seed sets usernameLoginUntil to today plus 42 days; the preview token hashes the stored codes and is left out.
// recordedAt, at and lastLoginAt are server-clock timestamps.
const VOLATILE = new Set(["createdAt", "lastOpened", "usernameLoginUntil", "recordedAt", "at", "lastLoginAt"]);

type Res = { statusCode: number; headers: Record<string, unknown>; body: string; json: () => any };

/** Each UUID becomes its first-seen index, since the seed ids are random. */
const normalise = (text: string) => {
  const seen = new Map<string, number>();
  return text.replace(UUID, (u) => `<id ${seen.get(u) ?? seen.set(u, seen.size).get(u)}>`);
};

async function golden(name: string, res: Res, status = 200) {
  expect(res.statusCode).toBe(status);
  const json = String(res.headers["content-type"]).includes("json");
  const text = json ? JSON.stringify(res.json(), (k, v) => (k === "token" ? undefined : VOLATILE.has(k) ? "<time>" : v), 2) : res.body;
  await expect(normalise(text) + "\n").toMatchFileSnapshot(`golden/v1/${name}.${json ? "json" : "csv"}`);
}

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>, marco: Awaited<ReturnType<typeof as>>;
const range = `from=${FROM}&to=${TO}`;
const groupId = async (name: string) => (await s.db.query("SELECT id FROM training_group WHERE name = $1", [name])).rows[0].id as string;

// Both blocks start from the seeded club, whichever runs first.
const reset = keepData(() => s.db);
beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea");
  marco = await as(s.app, "marco");
  await reset();
});
afterAll(() => s.close());

describe("v1 golden: reads on the seeded club", () => {
  beforeEach(reset);

  it("has sessions on the fixed dates", async () => {
    const plan = (await lea("GET", `/plan?${range}`)).json();
    expect(plan.length).toBeGreaterThan(10);
    expect(plan.find((d: any) => d.date === DAY)?.sessions.length).toBeGreaterThan(0);
  });

  it("answers me and login per role", async () => {
    for (const n of ["marco", "lea"]) await golden(`login-${n}`, (await loginV1(s.app, s.db, n)).res);
    await golden("me-marco", await marco("GET", "/me"));
    await golden("me-lea", await lea("GET", "/me"));
  });

  it("answers the club's rules and people", async () => {
    for (const p of ["people", "gymnasts", "gymnasts?archived=true", "groups", "trainings", "halls", "disciplines", "head-coaches"]) await golden(p.replace("?archived=true", "-archived"), await lea("GET", `/${p}`));
    await golden("people-marco", await marco("GET", "/people"));
    await golden("gymnasts-marco", await marco("GET", "/gymnasts"));
  });

  it("answers plan, coach slots, calendar and attendance for the fixed dates", async () => {
    await golden("plan", await lea("GET", `/plan?${range}`));
    await golden("coach-slots-open", await marco("GET", `/coach-slots?state=open&${range}`));
    await golden("coach-slots-mine", await marco("GET", `/coach-slots?state=mine&${range}`));
    await golden("calendar", await lea("GET", `/calendar?${range}`));
    await golden("attendance", await lea("GET", `/attendance?date=${DAY}`));
    await golden("attendance-calendar", await lea("GET", `/attendance/calendar?${range}`));
  });

  // The catalogue is not in the repository: with it the seed adds elements and lists whose content differs per machine.
  // shortcut: element goldens hold the catalogue-less answers only; the production drill covers a real catalogue. Upgrade if element reads change shape.
  it.skipIf(haveCatalogue)("answers the element catalogue and lists", async () => {
    await golden("elements", await lea("GET", "/elements"));
    await golden("element-lists", await lea("GET", "/element-lists"));
    await golden("element-abbreviations", await lea("GET", "/element-abbreviations"));
  });

  it("previews the plan on far-future dates", async () => {
    await golden("plan-preview", await lea("POST", "/plan/preview", FAR));
    await golden("plan-preview-rebuild", await lea("POST", "/plan/preview", { ...FAR, mode: "rebuild" }));
  });
});

// One story: each golden file holds the writes of the tests before it.
describe("v1 golden: writes, each followed by the reads it changes", { shuffle: false }, () => {
  beforeAll(reset);

  it("adds a gymnast without a group and a hall with an SSB resource (fixture additions)", async () => {
    await s.db.query("INSERT INTO person (name, roles, section) VALUES ('Golden Ohne Gruppe', '{participant}', 'Tu')");
    await golden("hall-create", await lea("POST", "/halls", { name: "Golden Halle", resources: { Ba: 1, Re: 1, Bo: 1, SSB: 1, SR: 1, Sp: 1 } }), 201);
    await golden("halls-after-create", await lea("GET", "/halls"));
    await golden("gymnasts-after-fixture", await lea("GET", "/gymnasts"));
  });

  it("creates and patches people and gymnasts", async () => {
    const person = (await lea("POST", "/people", { name: "Golden Leiter", roles: ["coach"] })).json();
    await golden("person-patch", await lea("PATCH", `/people/${person.id}`, { name: "Golden Hilfsleiter", roles: ["coach", "head_coach"], coachFunction: "hilfsleiter" }));
    const g = await lea("POST", "/gymnasts", { name: "Golden Neu", groupId: await groupId("Tu 2") });
    await golden("gymnast-create", g, 201);
    await golden("gymnast-move", await lea("PATCH", `/gymnasts/${g.json().id}`, { groupId: await groupId("Ti 4"), name: "Golden Verschoben" }));
    const orphan = (await lea("GET", "/gymnasts")).json().find((x: any) => x.name.startsWith("Golden O")); // «Golden O.» once the Goldens share a first name
    await golden("gymnast-orphan-gets-group", await lea("PATCH", `/gymnasts/${orphan.id}`, { groupId: await groupId("Tu 3") }));
    await golden("gymnast-existing-person", await lea("POST", "/gymnasts", { personId: person.id, groupId: await groupId("Tu 1") }), 201);
    await golden("gymnast-archive", await lea("PATCH", `/gymnasts/${g.json().id}`, { groupId: await groupId("Ti 4"), archived: true }));
    await golden("people-after", await lea("GET", "/people"));
    await golden("gymnasts-after", await lea("GET", "/gymnasts"));
    await golden("groups-after", await lea("GET", "/groups"));
  });

  it("patches group-session disciplines, SSB included, and reports the clashes", async () => {
    const hall = (await lea("GET", "/halls")).json().find((h: any) => h.name === "Golden Halle");
    const training = (await lea("GET", "/trainings")).json()[0];
    const made = await lea("POST", "/sessions", { trainingId: training.id, date: DAY, startTime: "21:00", endTime: "22:30", hallId: hall.id });
    await golden("session-create", made, 201);
    const [a, b] = made.json().groups;
    await golden("group-session-ssb", await lea("PATCH", `/group-sessions/${a.id}`, { disciplines: ["SSB", "Ba"] }));
    await golden("group-session-ssb-clash", await lea("PATCH", `/group-sessions/${b.id}`, { disciplines: ["SSB", "Re", "Bo"] }));
    await golden("plan-after-sessions", await lea("GET", `/plan?${range}`));
  });

  it("creates a calendar entry", async () => {
    await golden("calendar-create", await lea("POST", "/calendar", { from: "2026-10-05", to: "2026-10-06", label: "Golden Pause", noTraining: true }), 201);
    await golden("calendar-after", await lea("GET", `/calendar?${range}`));
    await golden("plan-after-calendar", await lea("GET", `/plan?${range}`));
  });

  it("records attendance and exports it", async () => {
    const day = (await lea("GET", `/attendance?date=${DAY}`)).json();
    const g = day.groups.find((x: any) => x.members.length > 1);
    const present = g.members.slice(0, 2).map((m: any) => m.id);
    await golden("attendance-put", await lea("PUT", `/attendance/${DAY}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: g.group.id, added: present, removed: [] }] }));
    await golden("attendance-after", await lea("GET", `/attendance?date=${DAY}`));
    await golden("attendance-calendar-after", await lea("GET", `/attendance/calendar?${range}`));
    for (const format of ["nds", "sheet"]) {
      await golden(`attendance-export-check-${format}`, await lea("GET", `/attendance/export/check?format=${format}&${range}`));
      await golden(`attendance-export-${format}`, await lea("GET", `/attendance/export?format=${format}&${range}`));
    }
    const course = await lea("POST", "/js/courses", { name: "Golden Kurs", from: FROM, to: TO, groupIds: [g.group.id] });
    await golden("js-course-create", course, 201);
    const id = course.json().id;
    await golden("js-course-people", await lea("GET", `/js/courses/${id}/people`));
    await golden("js-course-export", await lea("GET", `/js/courses/${id}/export`));
    await golden("js-course-export-nds", await lea("GET", `/js/courses/${id}/export.csv?format=nds`));
    await golden("js-course-export-sheet", await lea("GET", `/js/courses/${id}/export.csv?format=sheet`));
  });
});
