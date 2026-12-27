import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { baspoMinutes, formatSheet, parseTeilnehmende } from "../src/nds.js";
import { addLogin, as, joinGroup, makeTraining, setup } from "./helpers.js";

const SAMPLE = readFileSync(new URL("../../../docs/nds/sample-teilnehmende.csv", import.meta.url));
const DAY = "2026-03-02";
let s: Awaited<ReturnType<typeof setup>>;
let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>;
const pid = async (name: string) => (await s.db.query("SELECT id FROM person WHERE name = $1", [name])).rows[0].id as string;
const js = (name: string, n: string | null) => s.db.query("UPDATE person SET js_number = $2 WHERE btrim(first_name || ' ' || last_name) = $1", [name, n]);
const save = (groups: object[]) => lea("PUT", `/attendance/${DAY}`, { kind: "Training", durationMin: null, drivers: [], groups });
const exp = (q: string) => lea("GET", `/attendance/export?format=nds&${q}`);

beforeAll(async () => {
  s = await setup();
  [marco, lea] = [await as(s.app, "marco"), await as(s.app, "lea")];
  const [noel, moritz, samuel, livio, urs, marcoId, nils, leaId] = await Promise.all(["Noel", "Moritz", "Samuel", "Livio", "Urs", "Marco", "Nils", "Lea"].map(pid));
  for (const [n, v] of [["Noel", "1000001"], ["Moritz", "1000002"], ["Livio", "1000003"], ["Marco", "2000001"], ["Urs", "2000002"], ["Lea", "2000003"]]) await js(n, v);
  // A and B share date, start and hall: one activity; C is a second activity; D is recorded empty; E is cancelled afterwards
  const [a, b, c, d, e] = [
    await makeTraining(s.db, DAY, "18:30", [], "20:00"), await makeTraining(s.db, DAY, "18:30", [], "20:00"),
    await makeTraining(s.db, DAY, "20:30", [], "21:15"), await makeTraining(s.db, DAY, "21:30", [], "22:30"), await makeTraining(s.db, DAY, "22:30", [], "23:30"),
  ];
  const gid = async (x: { groupSessionId: string }) => (await s.db.query("SELECT group_id FROM group_session WHERE id = $1", [x.groupSessionId])).rows[0].group_id as string;
  const [ga, gb, gc, gd, ge] = [await gid(a), await gid(b), await gid(c), await gid(d), await gid(e)];
  // Leitung is per group: Marco and Urs lead A (one activity with B), Lea leads C
  const r = await save([
    { groupId: ga, added: [noel, urs], removed: [], leaders: [marcoId, urs] }, { groupId: gb, added: [moritz, samuel], removed: [] },
    { groupId: gc, added: [livio], removed: [], leaders: [leaId] }, { groupId: gd, added: [], removed: [], empty: true }, { groupId: ge, added: [nils], removed: [] },
  ]);
  expect(r.statusCode).toBe(200);
  await s.db.query("UPDATE session SET status = 'cancelled' WHERE id = $1", [e.sessionId]);
  // fixed names for the spreadsheet golden file
  for (const [g, n] of [[ga, "A"], [gb, "B"], [gc, "C"], [gd, "D"], [ge, "E"]]) {
    await s.db.query("UPDATE training SET name = $2 WHERE id = (SELECT training_id FROM training_group WHERE id = $1)", [g, `Training ${n}`]);
    await s.db.query("UPDATE training_group SET name = $2 WHERE id = $1", [g, `Gruppe ${n}`]);
  }
  (globalThis as any).__g = { ga, gc };
});
afterAll(() => s.close());

describe("NDS export", () => {
  it("is byte-identical to the golden file: BOM, CRLF, final CRLF, order, omissions", async () => {
    const r = await exp(`from=${DAY}&to=${DAY}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="awk-${DAY}-${DAY}.csv"`);
    expect(r.rawPayload.equals(readFileSync(new URL("./golden/awk-2026-03-02.csv", import.meta.url)))).toBe(true);
  });

  it("checks: row count and the people left out", async () => {
    const r = (await lea("GET", `/attendance/export/check?format=nds&from=${DAY}&to=${DAY}`)).json();
    expect(r.rows).toBe(6);
    expect(r.warnings).toEqual([{ personId: await pid("Samuel"), name: "Samuel", issue: "missing" }]);
  });

  it("a group filter keeps only that group's activity, with the leaders of its groups", async () => {
    const { gc } = (globalThis as any).__g;
    const lines = (await exp(`from=${DAY}&to=${DAY}&group=${gc}`)).body.split("\r\n");
    expect(lines.slice(1, -1).map((l: string) => l.split(";")[0] + ";" + l.split(";")[1])).toEqual(["2000003;Leiter/in", "1000003;Teilnehmer/in"]);
  });

  it("exports nothing outside the range and for a day that is not a Training day", async () => {
    expect((await lea("GET", `/attendance/export/check?format=nds&from=2026-03-03&to=2026-03-09`)).json()).toEqual({ rows: 0, warnings: [] });
    await s.db.query("UPDATE attendance_day SET kind = 'Wettkampf' WHERE date = $1", [DAY]);
    expect((await lea("GET", `/attendance/export/check?format=nds&from=${DAY}&to=${DAY}`)).json().rows).toBe(0);
    await s.db.query("UPDATE attendance_day SET kind = 'Training' WHERE date = $1", [DAY]);
  });

  it("needs the J+S-Coach role, which a head coach or admin without it does not have, and a sane range", async () => {
    const admin = await addLogin(s.db, { username: "adminohne", roles: "{coach,head_coach,club_admin}" });
    expect(admin.id).toBeTruthy();
    const noJs = await as(s.app, "adminohne");
    for (const url of [`/attendance/export?format=nds&from=${DAY}&to=${DAY}`, `/attendance/export/check?format=sheet&from=${DAY}&to=${DAY}`]) expect((await noJs("GET", url)).statusCode).toBe(403);
    expect((await noJs("POST", "/people/js-numbers/import", { file: SAMPLE.toString("base64"), dryRun: true })).statusCode).toBe(403);
    expect((await marco("GET", `/attendance/export?format=nds&from=${DAY}&to=${DAY}`)).statusCode).toBe(403);
    expect((await marco("GET", `/attendance/export/check?format=nds&from=${DAY}&to=${DAY}`)).statusCode).toBe(403);
    expect((await exp(`from=${DAY}&to=2026-03-01`)).statusCode).toBe(400);
    expect((await exp(`from=2025-01-01&to=2026-03-01`)).statusCode).toBe(400);
    expect((await lea("GET", `/attendance/export?from=${DAY}&to=${DAY}`)).statusCode).toBe(400);
  });

  it("rounds a length to the nearest BASPO value, ties down, clamped", () => {
    expect([44, 52, 53, 105, 135, 150, 400, 10].map(baspoMinutes)).toEqual([45, 45, 60, 90, 120, 150, 300, 45]);
  });
});

describe("Spreadsheet export", () => {
  const sheet = (q: string) => lea("GET", `/attendance/export?format=sheet&${q}`);

  it("is byte-identical to the golden file: long format, leaders first, absent, kein Training, quoting", async () => {
    const { ga } = (globalThis as any).__g;
    const [noel, nils] = [await pid("Noel"), await pid("Nils")];
    // a double name with `;` and `"` is quoted; Nils is an active member of group A who did not come
    await s.db.query("UPDATE person SET name = 'Noel Muster; \"Jr\"' WHERE id = $1", [noel]);
    await s.db.query("DELETE FROM attendance WHERE person_id = $1", [nils]);
    await joinGroup(s.db, nils, ga);
    const r = await sheet(`from=${DAY}&to=${DAY}`);
    await s.db.query("UPDATE person SET name = 'Noel' WHERE id = $1", [noel]);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="anwesenheit-${DAY}-${DAY}.csv"`);
    expect(r.rawPayload.equals(readFileSync(new URL("./golden/sheet-2026-03-02.csv", import.meta.url)))).toBe(true);
  });

  it("checks without warnings and counts the rows", async () => {
    const r = (await lea("GET", `/attendance/export/check?format=sheet&from=${DAY}&to=${DAY}`)).json();
    expect(r.warnings).toEqual([]);
    expect(r.rows).toBeGreaterThan(5);
  });

  it("a group filter keeps that group's rows, nothing outside the range, head coach only", async () => {
    const { gc } = (globalThis as any).__g;
    expect((await sheet(`from=${DAY}&to=${DAY}&group=${gc}`)).body.split("\r\n").slice(1, -1).map((l: string) => l.split(";")[5])).toEqual(["Gruppe C", "Gruppe C"]);
    expect((await sheet("from=2026-03-03&to=2026-03-09")).body).toBe("﻿Datum;Wochentag;Beginn;Ende;Training;Gruppe;Halle;Rolle;Nachname;Vorname;Status\r\n");
    expect((await marco("GET", `/attendance/export?format=sheet&from=${DAY}&to=${DAY}`)).statusCode).toBe(403);
  });
});

describe("J+S number", () => {
  it("is unique per club: 409 on both PATCH routes, a person keeps their own number", async () => {
    const [nils, noel] = [await pid("Nils"), await pid("Noel")];
    const home = async (id: string) => (await s.db.query("SELECT (SELECT group_id FROM participation WHERE person_id = $1) AS g", [id])).rows[0].g;
    for (const [url, body] of [[`/gymnasts/${nils}`, { groupId: await home(nils), jsNumber: "1000001" }], [`/people/${nils}`, { jsNumber: "1000001" }]] as const) {
      const r = await lea("PATCH", url, body);
      expect([r.statusCode, r.json().code]).toEqual([409, "js_number_taken"]);
    }
    expect((await lea("PATCH", `/gymnasts/${noel}`, { groupId: await home(noel), jsNumber: "1000001" })).statusCode).toBe(200);
    expect((await s.db.query("SELECT js_number FROM person WHERE id = $1", [nils])).rows[0].js_number).toBeNull();
  });

  it("is validated and can be cleared on people and gymnasts", async () => {
    const id = await pid("Nils");
    const group = (await s.db.query("SELECT (SELECT group_id FROM participation WHERE person_id = $1) AS g", [id])).rows[0].g;
    for (const bad of ["12", "12345678901", "12a456"]) expect((await lea("PATCH", `/gymnasts/${id}`, { groupId: group, jsNumber: bad })).statusCode).toBe(400);
    expect((await lea("PATCH", `/gymnasts/${id}`, { groupId: group, jsNumber: "1234567" })).json().jsNumber).toBe("1234567");
    expect((await lea("GET", "/gymnasts")).json().find((g: any) => g.id === id).jsNumber).toBe("1234567");
    expect((await lea("PATCH", `/people/${id}`, { jsNumber: "7654321" })).json().jsNumber).toBe("7654321");
    expect((await lea("GET", "/people")).json().find((g: any) => g.id === id).jsNumber).toBe("7654321");
    expect((await marco("GET", "/gymnasts")).json().find((g: any) => g.id === id).jsNumber).toBeNull(); // plain coaches do not see numbers
    expect((await marco("GET", "/people")).json().find((g: any) => g.id === id).jsNumber).toBeNull();
    expect((await lea("PATCH", `/gymnasts/${id}`, { groupId: group, jsNumber: null })).json().jsNumber).toBeNull();
  });
});

describe("NDS Teilnehmende file", () => {
  const expected = [["1000001", "Noel", "Muster"], ["1000002", "Moritz", "Beispiel"], ["1000003", "Samuel", "Probe"], ["1000004", "Tina", "Muster; Huber"], ["1000005", "Chloé", "Exempel"]];
  const flat = (r: ReturnType<typeof parseTeilnehmende>) => r.map((e) => [e.jsNumber, e.first, e.last]);

  it("reads the sample: quotes, duplicate and nameless-number lines dropped", () => expect(flat(parseTeilnehmende(SAMPLE))).toEqual(expected));
  it("reads a Windows-1252 file", () => {
    const cp = Buffer.from(SAMPLE.toString("utf8"), "latin1");
    expect(cp.includes(0xe9)).toBe(true);
    expect(flat(parseTeilnehmende(cp))).toEqual(expected);
  });
  it("strips a BOM and detects tab and comma", () => {
    const text = SAMPLE.toString("utf8");
    expect(flat(parseTeilnehmende(Buffer.from("﻿" + text)))).toEqual(expected);
    expect(flat(parseTeilnehmende(Buffer.from(text.replace(/"Muster; Huber"/, "Muster Huber").replace(/;/g, "\t"))))[3]).toEqual(["1000004", "Tina", "Muster Huber"]);
    expect(parseTeilnehmende(Buffer.from('PERSONENNUMMER,NAME,VORNAME\n1234,"A, B",C\n'))[0]).toMatchObject({ first: "C", last: "A, B" });
  });
  it("refuses a file without the three columns", () => expect(() => parseTeilnehmende(Buffer.from("A;B\n1;2\n"))).toThrow());

  it("matches people, previews, never overwrites a different number, then applies", async () => {
    const add = (name: string) => s.db.query("INSERT INTO person (name, roles, section) VALUES ($1, '{participant}', 'Tu')", [name]);
    for (const n of ["Muster Noel", "Moritz Beispiel", "Tina Muster Huber", "Chloe Exempel", "Probe Samuel", "Samuel Probe"]) await add(n);
    await js("Moritz Beispiel", "1999999");
    const file = SAMPLE.toString("base64");
    const call = (dryRun: boolean) => lea("POST", "/people/js-numbers/import", { file, dryRun });
    const by = (r: any) => Object.fromEntries(r.entries.map((e: any) => [e.name, e.result]));
    const want = { "Noel Muster": "taken" /* held by the gymnast Noel */, "Moritz Beispiel": "conflict", "Samuel Probe": "ambiguous", "Tina Muster; Huber": "set", "Chloé Exempel": "set" };
    const dry = (await call(true)).json();
    expect(dry.applied).toBe(false);
    expect(by(dry)).toEqual(want);
    expect(dry.entries.find((e: any) => e.name === "Moritz Beispiel")).toMatchObject({ current: "1999999", jsNumber: "1000002", personName: "Moritz B." });
    expect((await s.db.query("SELECT js_number FROM person WHERE first_name = 'Muster'")).rows[0].js_number).toBeNull();
    expect((await call(false)).json().applied).toBe(true);
    expect((await s.db.query("SELECT first_name || ' ' || last_name AS name, js_number FROM person WHERE first_name || ' ' || last_name IN ('Muster Noel', 'Chloe Exempel', 'Moritz Beispiel') ORDER BY 1")).rows).toEqual([
      { name: "Chloe Exempel", js_number: "1000005" }, { name: "Moritz Beispiel", js_number: "1999999" }, { name: "Muster Noel", js_number: null }]);
    expect(by((await call(true)).json())).toEqual({ ...want, "Chloé Exempel": "same", "Tina Muster; Huber": "same" });
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'person.js_import'")).rows[0].n).toBe(1);
  });

  it("needs a head coach and a readable file", async () => {
    const body = { file: SAMPLE.toString("base64"), dryRun: true };
    expect((await marco("POST", "/people/js-numbers/import", body)).statusCode).toBe(403);
    expect((await lea("POST", "/people/js-numbers/import", { file: Buffer.from("A;B\n1;2").toString("base64"), dryRun: true })).statusCode).toBe(400);
  });
});

describe("formatSheet", () => {
  it("quotes only when needed and defuses spreadsheet formulas", () => {
    const out = formatSheet([["2026-03-02", "=HYPERLINK(1)", "a;b", 'say "hi"', "@x", "-1", "Lea"]]);
    expect(out.split("\r\n")[1]).toBe(`2026-03-02;'=HYPERLINK(1);"a;b";"say ""hi""";'@x;'-1;Lea`);
  });
});

describe("J+S-Coach role and coach function", () => {
  it("only a J+S-Coach sees or writes numbers; an admin without the role gets null and 403", async () => {
    const id = await pid("Nils");
    await js("Nils", "1234567");
    const group = (await s.db.query("SELECT (SELECT group_id FROM participation WHERE person_id = $1) AS g", [id])).rows[0].g;
    await addLogin(s.db, { username: "adminohne2", roles: "{coach,head_coach,club_admin}" });
    const noJs = await as(s.app, "adminohne2");
    for (const url of ["/people", "/gymnasts"]) expect((await noJs("GET", url)).json().find((p: any) => p.id === id).jsNumber, url).toBeNull();
    expect((await noJs("PATCH", `/people/${id}`, { jsNumber: "7654321" })).statusCode).toBe(403);
    expect((await noJs("PATCH", `/gymnasts/${id}`, { groupId: group, jsNumber: "7654321" })).statusCode).toBe(403);
    expect((await noJs("PATCH", `/people/${id}`, { name: "Nils" })).json().jsNumber).toBeNull();
    expect((await lea("GET", "/people")).json().find((p: any) => p.id === id).jsNumber).toBe("1234567");
    await js("Nils", null);
  });

  it("an admin sets J+S-Coach (next to a coach role) and the function; both show in the list and the log", async () => {
    const who = await addLogin(s.db, { username: "jsperson", roles: "{coach}" });
    const r = await lea("PATCH", `/people/${who.id}`, { roles: ["coach", "js_coach"], coachFunction: "hilfsleiter" });
    expect(r.json()).toMatchObject({ roles: ["coach", "js_coach"], coachFunction: "hilfsleiter" });
    expect((await lea("GET", "/people")).json().find((p: any) => p.id === who.id)).toMatchObject({ coachFunction: "hilfsleiter" });
    expect((await marco("GET", "/people")).json().find((p: any) => p.id === who.id)).toMatchObject({ roles: ["coach", "js_coach"], coachFunction: "hilfsleiter" });
    expect((await s.db.query("SELECT detail FROM audit_log WHERE area = 'people' ORDER BY at DESC, id LIMIT 1")).rows[0].detail).toEqual({ personId: who.id, fields: ["roles", "coachFunction"], roles: ["coach", "js_coach"] });
    // the new J+S-Coach can export; without a coach role the flag is refused; a plain coach cannot give it to themselves
    expect((await (await as(s.app, "jsperson"))("GET", `/attendance/export/check?format=sheet&from=${DAY}&to=${DAY}`)).statusCode).toBe(200);
    expect((await lea("PATCH", `/people/${who.id}`, { roles: ["gymnast", "js_coach"] })).statusCode).toBe(400);
    expect((await marco("PATCH", `/people/${who.id}`, { roles: ["coach", "js_coach"] })).statusCode).toBe(403);
    expect((await lea("PATCH", `/people/${who.id}`, { coachFunction: "chef" })).statusCode).toBe(400);
  });
});
