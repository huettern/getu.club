import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addLogin, addTime, as, joinGroup, makeTraining, setup, ymd, keepData } from "./helpers.js";

// ADR 0020 pull request 7, second part: the routes with a Ct, the null rule through other paths, reseal and its limits.
let s: Awaited<ReturnType<typeof setup>>;
let adm: Awaited<ReturnType<typeof as>>, hc: Awaited<ReturnType<typeof as>>;
let a1: { id: string; accountId: string }, a2: { id: string; accountId: string };

const ct = (scope: number, epoch = 1, size = 90) => { const b = randomBytes(size); b[0] = 1; b[1] = scope; b.writeUInt32BE(epoch, 2); return b.toString("base64url"); };
const b32 = () => randomBytes(32).toString("base64url");
const Q = (sql: string, a: unknown[] = []) => s.db.query(sql, a).then((r) => r.rows);
const key = (accountId: string) => Q("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [accountId, randomBytes(32), randomBytes(32), randomBytes(64), randomBytes(105)]);
const person = async (name: string, roles: string, extra = "") => (await Q(`INSERT INTO person (name, first_name, last_name, roles, section${extra ? ", coach_function" : ""}) VALUES ($1, $1, 'Z', $2::text[], 'Tu'${extra ? ", $3" : ""}) RETURNING id`, extra ? [name, roles, extra] : [name, roles]))[0].id as string;

beforeAll(async () => {
  s = await setup();
  a1 = await addLogin(s.db, { username: "m1", roles: "{club_admin,js_coach}" });
  a2 = await addLogin(s.db, { username: "m2", roles: "{club_admin}" });
  await addLogin(s.db, { username: "m3", roles: "{head_coach}" });
  adm = await as(s.app, "m1", "v2");
  hc = await as(s.app, "m3", "v2");
  await key(a1.accountId);
  for (const sc of [1, 2, 3]) await Q("INSERT INTO club_scope (scope, epoch) VALUES ($1, 1) ON CONFLICT DO NOTHING", [sc]);
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const openGate = async () => {
  await key(a2.accountId);
  for (const a of [a1.accountId, a2.accountId]) await Q("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES (2, 1, $1, '\\x01', $2, $3)", [a, a1.accountId, randomBytes(64)]);
};

describe("reseal below two keyed admins", () => {
  it("is 409 key_setup_required for a people item, and club-scope items still go", async () => {
    const p = await person("Gate P", "{coach}");
    const r = (await adm("GET", "/club/reseal?limit=500")).json();
    expect(r.items.some((i: any) => i.rowId === p && i.field === "person.first_name")).toBe(true);
    const it1 = r.items.find((i: any) => i.rowId === p && i.field === "person.first_name");
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "person.first_name", rowId: p, token: it1.token, ct: ct(2) }] })).json()).toMatchObject({ status: 409, code: "key_setup_required" });
  });
});

describe("reseal", () => {
  beforeEach(openGate);

  it("writes two fields of one row in one batch, refuses a JS number without its index, and skips a current-epoch row at its true token", async () => {
    const p = await person("Two F", "{coach}");
    const items = (await adm("GET", "/club/reseal?limit=500")).json().items.filter((i: any) => i.rowId === p && /name$/.test(i.field));
    expect(items.map((i: any) => i.field).sort()).toEqual(["person.first_name", "person.last_name"]);
    const w = items.map((i: any) => ({ field: i.field, rowId: p, token: i.token, ct: ct(2) }));
    expect((await adm("PUT", "/club/reseal", { items: w })).json()).toEqual({ written: 2, skipped: 0 });
    expect((await Q("SELECT first_name_ct IS NOT NULL AND last_name_ct IS NOT NULL AS both FROM person WHERE id = $1", [p]))[0].both).toBe(true);
    // current epoch now: the same (still true) token is of no use
    const tok = (await Q("SELECT xmin::text AS t FROM person WHERE id = $1", [p]))[0].t;
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "person.first_name", rowId: p, token: tok, ct: ct(2) }] })).json()).toEqual({ written: 0, skipped: 1 });
    // the JS number needs its index, and only it
    const j = await person("Js R", "{coach}");
    await Q("UPDATE person SET js_number = '55555555' WHERE id = $1", [j]);
    const ji = (await adm("GET", "/club/reseal?limit=500")).json().items.find((i: any) => i.rowId === j && i.field === "person.js_number");
    expect(ji.plain).toBe("55555555");
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "person.js_number", rowId: j, token: ji.token, ct: ct(3) }] })).statusCode).toBe(400);
    const bidx = b32();
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "person.js_number", rowId: j, token: ji.token, ct: ct(3), bidx }] })).json()).toEqual({ written: 1, skipped: 0 });
    // the same index on another person: js_number_taken
    const k = await person("Js K", "{coach}");
    await Q("UPDATE person SET js_number = '66666666' WHERE id = $1", [k]);
    const ki = (await adm("GET", "/club/reseal?limit=500")).json().items.find((i: any) => i.rowId === k && i.field === "person.js_number");
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "person.js_number", rowId: k, token: ki.token, ct: ct(3), bidx }] })).json()).toMatchObject({ status: 409, code: "js_number_taken" });
  });

  it("lists pay rates in Rappen, an attendance list and assignees as canonical JSON", async () => {
    expect((await adm("PUT", "/pay/rates", { leiter: 52.5, hilfsleiter: 41, fahrt: 0.7 })).statusCode).toBe(200);
    const { sessionId, groupSessionId } = await makeTraining(s.db, ymd(-5), "18:00", []);
    const g = (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [groupSessionId]))[0].g as string;
    const p1 = await person("Pr1", "{participant}"), p2 = await person("Pr2", "{participant}");
    await Q("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $5), ($1, $2, $4, $5)", [ymd(-5), sessionId, p1, p2, g]);
    await Q("INSERT INTO attendance_group (date, session_id, group_id, recorded_by, recorded_at) VALUES ($1, $2, $3, $4, now())", [ymd(-5), sessionId, g, a1.id]);
    const l = (await Q("INSERT INTO packet_getu_element_list (kind, name, updated_by) VALUES ('list', 'L', $1) RETURNING id", [a1.id]))[0].id;
    await Q("INSERT INTO packet_getu_element_list_assignee (list_id, person_id) VALUES ($1, $2)", [l, p2]);
    const items = (await adm("GET", "/club/reseal?limit=500")).json().items;
    expect(items.find((i: any) => i.field === "setting.value").plain).toBe('{"fahrt":70,"hilfsleiter":4100,"leiter":5250}');
    expect(JSON.parse(items.find((i: any) => i.field === "attendance_group.present").plain)).toEqual([p1, p2].sort());
    expect(JSON.parse(items.find((i: any) => i.rowId === l && i.field === "packet_getu_element_list.assignees").plain)).toEqual({ groups: [], people: [p2] });
  });

  it("answers 413 for a body over 1 MiB", async () => {
    const r = await adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: randomUUID(), token: "1", ct: "A".repeat(1.2e6) }] });
    expect(r.statusCode).toBe(413);
    expect(r.json()).toMatchObject({ status: 413, code: "validation" });
  });

  it("is 403 for an admin acting as head coach, on both methods", async () => {
    expect((await adm("PUT", "/me/acting-role", { role: "head_coach" })).statusCode).toBe(200);
    expect((await adm("GET", "/club/reseal")).statusCode).toBe(403);
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: randomUUID(), token: "1", ct: ct(1) }] })).statusCode).toBe(403);
    await adm("DELETE", "/me/acting-role");
  });
});

describe("pay rates with a null valueCt", () => {
  it("stores the plaintext and no ciphertext", async () => {
    expect((await adm("PUT", "/pay/rates", { leiter: 50, hilfsleiter: 40, fahrt: 1, valueCt: null })).json()).toMatchObject({ leiter: 50, valueCt: null });
  });
});

describe("club-scope names on trainings, groups and calendar", () => {
  it("round-trips nameCt, levelCt and labelCt, and clears them with a plaintext-only PATCH", async () => {
    const tid = randomUUID(), n1 = ct(1);
    expect((await adm("POST", "/trainings", { id: tid, name: "Tr sealed", nameCt: n1 })).json()).toMatchObject({ id: tid });
    expect((await Q("SELECT b64u(name_ct) AS c FROM training WHERE id = $1", [tid]))[0].c).toBe(n1);
    expect((await adm("GET", "/trainings")).json().find((t: any) => t.id === tid)).toMatchObject({ nameCt: n1 });
    await adm("PATCH", `/trainings/${tid}`, { name: "Tr sealed 2" });
    expect((await Q("SELECT name_ct FROM training WHERE id = $1", [tid]))[0].name_ct).toBeNull();
    const gid = randomUUID(), g1 = ct(1), g2 = ct(1);
    expect((await adm("POST", `/trainings/${tid}/groups`, { id: gid, name: "Gr", level: "L1", coachesNeeded: 1, nameCt: g1, levelCt: g2 })).statusCode).toBe(201);
    expect((await Q("SELECT b64u(name_ct) AS n, b64u(level_ct) AS l FROM training_group WHERE id = $1", [gid]))[0]).toEqual({ n: g1, l: g2 });
    const g3 = ct(1);
    expect((await adm("PATCH", `/groups/${gid}`, { name: "Gr 2", nameCt: g3 })).statusCode).toBe(200);
    expect((await Q("SELECT b64u(name_ct) AS n, b64u(level_ct) AS l FROM training_group WHERE id = $1", [gid]))[0]).toEqual({ n: g3, l: g2 });
    const cid = randomUUID(), c1 = ct(1);
    expect((await adm("POST", "/calendar", { id: cid, from: ymd(3), to: ymd(3), label: "Fest", labelCt: c1 })).statusCode).toBe(201);
    expect((await adm("GET", `/calendar?from=${ymd(0)}&to=${ymd(10)}`)).json().find((e: any) => e.id === cid)).toMatchObject({ labelCt: c1 });
    await adm("PATCH", `/calendar/${cid}`, { label: "Fest 2" });
    expect((await Q("SELECT label_ct FROM calendar_entry WHERE id = $1", [cid]))[0].label_ct).toBeNull();
    expect((await adm("POST", "/calendar", { id: randomUUID(), from: ymd(3), to: ymd(3), label: "X", labelCt: ct(2) })).statusCode).toBe(400);
  });
});

describe("J+S courses", () => {
  let courseId: string, trainingPerson: string;
  beforeEach(openGate);
  /** A training with a time and one participant in its group; returns the body of a course on it. */
  const arrange = async () => {
    const { sessionId, groupSessionId } = await makeTraining(s.db, ymd(-3), "18:00", []);
    const tt = await addTime(s.db, sessionId);
    const t = (await Q("SELECT training_id, weekday, to_char(start_time, 'HH24:MI') AS st FROM training_time WHERE id = $1", [tt]))[0];
    const g = (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [groupSessionId]))[0].g as string;
    trainingPerson = await person("Kurs P", "{participant}");
    await joinGroup(s.db, trainingPerson, g);
    return { name: "Kurs", from: ymd(-10), to: ymd(10), times: [{ trainingId: t.training_id, weekday: t.weekday, startTime: t.st }] };
  };
  const course = async () => {
    courseId = randomUUID();
    expect((await adm("POST", "/js/courses", { ...(await arrange()), id: courseId })).statusCode).toBe(201);
  };

  it("takes course Cts: 400 next to an empty value and without id, nulled by a plaintext PATCH", async () => {
    const base = await arrange();
    const [n, d, pl] = [ct(3), ct(3), ct(3)];
    expect((await adm("POST", "/js/courses", { ...base, ndsNumber: "123", place: "Ort", nameCt: n, ndsNumberCt: d, placeCt: pl })).statusCode).toBe(400); // no id
    expect((await adm("POST", "/js/courses", { ...base, id: randomUUID(), ndsNumber: "", nameCt: n, ndsNumberCt: d })).statusCode).toBe(400); // next to an empty value
    courseId = randomUUID();
    expect((await adm("POST", "/js/courses", { ...base, id: courseId, ndsNumber: "123", place: "Ort", nameCt: n, ndsNumberCt: d, placeCt: pl })).statusCode).toBe(201);
    expect((await Q("SELECT b64u(name_ct) AS n, b64u(nds_number_ct) AS d, b64u(place_ct) AS p FROM js_course WHERE id = $1", [courseId]))[0]).toEqual({ n, d, p: pl });
    expect((await adm("GET", "/js/courses")).json().find((c: any) => c.id === courseId)).toMatchObject({ nameCt: n, ndsNumberCt: d, placeCt: pl });
    const n2 = ct(3);
    expect((await adm("PATCH", `/js/courses/${courseId}`, { name: "Kurs 2", nameCt: n2 })).statusCode).toBe(200);
    await adm("PATCH", `/js/courses/${courseId}`, { place: "Anderswo" });
    expect((await Q("SELECT b64u(name_ct) AS n, place_ct FROM js_course WHERE id = $1", [courseId]))[0]).toEqual({ n: n2, place_ct: null });
    expect((await adm("PATCH", `/js/courses/${courseId}`, { ndsNumber: null, ndsNumberCt: ct(3) })).statusCode).toBe(400);
  });

  it("stores a course function with its id and Ct and serves both back", async () => {
    await course();
    const f = `/js/courses/${courseId}/functions/${trainingPerson}`;
    const id = randomUUID(), c1 = ct(2);
    expect((await adm("PUT", f, { function: "hilfsleiter", id, functionCt: c1 })).statusCode).toBe(204); // the person's own function is leiter
    const m = (await adm("GET", `/js/courses/${courseId}/people`)).json().find((x: any) => x.personId === trainingPerson);
    expect(m).toMatchObject({ courseFunctionId: id, courseFunctionCt: c1 });
    expect((await adm("PUT", f, { function: "hilfsleiter", id: randomUUID(), functionCt: ct(2) })).json()).toMatchObject({ status: 409, code: "list_stale" });
    // equal to the person's own function: no entry, so a Ct has no plaintext to seal
    expect((await adm("PUT", f, { function: "leiter", id, functionCt: ct(2) })).statusCode).toBe(400);
    const other = (await adm("GET", `/js/courses/${courseId}/people`)).json().filter((x: any) => x.personId !== trainingPerson);
    for (const x of other) expect(x).toMatchObject({ courseFunctionId: null, courseFunctionCt: null });
  });

  it("takes the JS number with its index (PUT and PATCH participants), refusing a Ct alone and a non-JS caller", async () => {
    const p = await person("Num A", "{participant}"), q = await person("Num B", "{participant}");
    const bidx = b32();
    expect((await adm("PUT", `/js/people/${p}/number`, { jsNumber: "10000001", jsNumberCt: ct(3) })).statusCode).toBe(400);
    const r = await adm("PUT", `/js/people/${p}/number`, { jsNumber: "10000001", jsNumberCt: ct(3), jsNumberBidx: bidx });
    expect(r.statusCode).toBe(200);
    expect(r.json().jsNumberCt).toEqual(expect.any(String));
    expect(JSON.stringify(r.json())).not.toContain(bidx);
    expect((await adm("PUT", `/js/people/${q}/number`, { jsNumber: "10000002", jsNumberCt: ct(3), jsNumberBidx: bidx })).json()).toMatchObject({ code: "js_number_taken" });
    expect((await adm("PATCH", `/participants/${q}`, { jsNumber: "10000002", jsNumberCt: ct(3), jsNumberBidx: bidx })).json()).toMatchObject({ code: "js_number_taken" });
    expect((await adm("PATCH", `/participants/${q}`, { jsNumber: "10000002", jsNumberCt: ct(3), jsNumberBidx: b32() })).statusCode).toBe(200);
    expect((await hc("PATCH", `/participants/${q}`, { jsNumber: "10000003", jsNumberCt: ct(3), jsNumberBidx: b32() })).statusCode).toBe(403);
    expect((await hc("GET", "/participants")).json().find((x: any) => x.id === q)).toMatchObject({ jsNumber: null, jsNumberCt: null });
    // a number without a Ct clears both
    await adm("PUT", `/js/people/${q}/number`, { jsNumber: "10000009" });
    expect((await Q("SELECT js_number_ct, js_number_bidx FROM person WHERE id = $1", [q]))[0]).toEqual({ js_number_ct: null, js_number_bidx: null });
  });

  it("lists course people as ids and imports sealed numbers into gaps only, refusing a clash as a whole", async () => {
    await course();
    const [a, b, c, d] = [await person("Imp A", "{participant}"), await person("Imp B", "{participant}"), await person("Imp C", "{participant}"), await person("Imp D", "{participant}")];
    const rows = (await adm("GET", "/js/course-people")).json();
    expect(JSON.stringify(rows)).not.toContain("Kurs P");
    const mine = rows.find((r: any) => r.personIds.includes(trainingPerson));
    expect(mine.missingPersonIds).toContain(trainingPerson);
    expect(mine.groupIds.length).toBeGreaterThan(0);
    const [ba, bb] = [b32(), b32()];
    const row = (personId: string, jsNumber: string, bidx: string) => ({ personId, jsNumber, jsNumberCt: ct(3), jsNumberBidx: bidx });
    expect((await adm("POST", "/js/people/numbers", { rows: [row(a, "20000001", ba), row(trainingPerson, "20000002", b32())] })).json()).toEqual({ set: 2, skipped: 0 });
    expect((await Q("SELECT js_number, js_number_ct IS NOT NULL AS ct, js_number_bidx IS NOT NULL AS bidx FROM person WHERE id = $1", [a]))[0]).toEqual({ js_number: "20000001", ct: true, bidx: true });
    // a has one now, so it is skipped, also when repeated in one request; b sets
    expect((await adm("POST", "/js/people/numbers", { rows: [row(a, "20000003", b32()), row(b, "20000004", bb), row(b, "20000005", b32())] })).json()).toEqual({ set: 1, skipped: 2 });
    expect((await adm("GET", "/js/course-people")).json().find((r: any) => r.courseId === mine.courseId).missingPersonIds).not.toContain(trainingPerson);
    expect((await adm("GET", "/js/course-people?archived=true")).json()).toEqual([]);
    // c clashes with b's index, or with the plaintext of a person without an index: nothing of the request is written
    const r = await adm("POST", "/js/people/numbers", { rows: [row(d, "20000006", b32()), row(c, "20000007", bb)] });
    expect(r.json()).toMatchObject({ code: "js_number_taken", personId: c });
    expect((await Q("SELECT js_number_bidx FROM person WHERE id = $1", [d]))[0].js_number_bidx).toBeNull();
    const plain = await person("Imp P", "{participant}");
    await adm("PUT", `/js/people/${plain}/number`, { jsNumber: "20000008" });
    const r2 = await adm("POST", "/js/people/numbers", { rows: [row(d, "20000009", b32()), row(c, "20000008", b32())] });
    expect(r2.json()).toMatchObject({ code: "js_number_taken", personId: c });
    expect((await Q("SELECT js_number FROM person WHERE id = $1", [d]))[0].js_number).toBeNull();
    expect((await adm("POST", "/js/people/numbers", { rows: [{ ...row(c, "20000010", b32()), jsNumberBidx: "x" }] })).statusCode).toBe(400);
    expect((await adm("POST", "/js/people/numbers", { rows: [row(c, "12", b32())] })).statusCode).toBe(400);
    expect((await hc("POST", "/js/people/numbers", { rows: [] })).statusCode).toBe(403);
    expect((await hc("GET", "/js/course-people")).statusCode).toBe(403);
  });
});

describe("leaderFunctions", () => {
  beforeEach(openGate);
  it("names rows, keeps the client rowId and refuses malformed lists", async () => {
    const { groupSessionId } = await makeTraining(s.db, ymd(-2), "18:00", []);
    const g = (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [groupSessionId]))[0].g as string;
    const lead = await person("Lead A", "{coach}", "leiter"), other = await person("Lead C", "{coach}", "leiter");
    const put = (e: object) => adm("PUT", `/attendance/${ymd(-2)}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: g, added: [], removed: [], ...e }] });
    const row = randomUUID(), c1 = ct(2);
    expect((await put({ leaders: [lead], leaderFunctions: [{ personId: other, rowId: randomUUID(), functionCt: ct(2) }] })).statusCode).toBe(400); // not in leaders
    expect((await put({ leaderFunctions: [{ personId: lead, rowId: row, functionCt: c1 }] })).statusCode).toBe(400); // no leaders
    expect((await put({ leaders: [lead], leaderFunctions: [{ personId: lead, rowId: row, functionCt: c1 }, { personId: lead, rowId: randomUUID(), functionCt: c1 }] })).statusCode).toBe(400); // twice
    expect((await put({ leaders: [lead], leaderFunctions: [{ personId: lead, rowId: row, functionCt: ct(3) }] })).statusCode).toBe(400); // wrong scope
    const r = await put({ leaders: [lead], leaderFunctions: [{ personId: lead, rowId: row, functionCt: c1 }] });
    expect(r.statusCode).toBe(200);
    expect(r.json().groups.find((x: any) => x.group.id === g).leaders[0]).toMatchObject({ id: lead, rowId: row, functionCt: c1 });
    // a kept leader is named by its stored row id
    expect((await put({ leaders: [lead], leaderFunctions: [{ personId: lead, rowId: randomUUID(), functionCt: ct(2) }] })).json()).toMatchObject({ code: "list_stale" });
    expect((await put({ leaders: [lead], leaderFunctions: [{ personId: lead, rowId: row, functionCt: ct(2) }] })).statusCode).toBe(200);
  });
});

describe("the null rule through other paths", () => {
  it("a v1 rename by name clears the name Cts", async () => {
    const p = await person("Ren Ame", "{coach}");
    await Q("UPDATE person SET first_name_ct = $2, last_name_ct = $2 WHERE id = $1", [p, Buffer.from(ct(2), "base64url")]);
    const v1 = await as(s.app, "m1", "v1");
    expect((await v1("PATCH", `/people/${p}`, { name: "Neuer Name" })).statusCode).toBe(200);
    expect((await Q("SELECT first_name_ct, last_name_ct FROM person WHERE id = $1", [p]))[0]).toEqual({ first_name_ct: null, last_name_ct: null });
  });

  it("moving an attendance row clears both lists; deleting a person clears the list and the assignees", async () => {
    const a = await makeTraining(s.db, ymd(-4), "18:00", []), b = await makeTraining(s.db, ymd(-4), "19:30", []);
    const gOf = async (x: { groupSessionId: string }) => (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [x.groupSessionId]))[0].g as string;
    const [g1, g2] = [await gOf(a), await gOf(b)];
    const p1 = await person("Mv1", "{participant}"), p2 = await person("Mv2", "{participant}");
    for (const [g, p] of [[g1, p1], [g2, p2]]) await joinGroup(s.db, p, g);
    const day = ymd(-4);
    const save = (groups: object[]) => adm("PUT", `/attendance/${day}`, { kind: "Training", durationMin: null, drivers: [], groups });
    expect((await save([{ groupId: g1, added: [p1], removed: [] }, { groupId: g2, added: [p2], removed: [] }])).statusCode).toBe(200);
    const c = Buffer.from(ct(2), "base64url");
    await Q("UPDATE attendance_group SET present_ct = $1 WHERE date = $2", [c, day]);
    expect((await save([{ groupId: g1, added: [], removed: [p1] }, { groupId: g2, added: [p1], removed: [] }])).statusCode).toBe(200);
    expect((await Q("SELECT count(*)::int AS n FROM attendance_group WHERE date = $1 AND present_ct IS NOT NULL", [day]))[0].n).toBe(0);
    const l = (await Q("INSERT INTO packet_getu_element_list (kind, name, updated_by) VALUES ('list', 'LD', $1) RETURNING id", [a1.id]))[0].id;
    await Q("INSERT INTO packet_getu_element_list_assignee (list_id, person_id) VALUES ($1, $2)", [l, p2]);
    await Q("UPDATE packet_getu_element_list SET assignees_ct = $2 WHERE id = $1", [l, c]);
    await Q("UPDATE attendance_group SET present_ct = $1 WHERE date = $2", [c, day]);
    for (const t of ["attendance", "participation", "packet_getu_element_list_assignee"]) await Q(`DELETE FROM ${t} WHERE person_id = $1`, [p2]); // what removing a person does
    await Q("DELETE FROM person WHERE id = $1", [p2]);
    expect((await Q("SELECT assignees_ct FROM packet_getu_element_list WHERE id = $1", [l]))[0].assignees_ct).toBeNull();
    expect((await Q("SELECT count(*)::int AS n FROM attendance_group WHERE date = $1 AND present_ct IS NOT NULL", [day]))[0].n).toBe(0);
  });

  it("a group row inserted after its attendance rows (the previous image) has the right count", async () => {
    const { sessionId, groupSessionId } = await makeTraining(s.db, ymd(-6), "18:00", []);
    const g = (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [groupSessionId]))[0].g as string;
    const [p, q] = [await person("Cn1", "{participant}"), await person("Cn2", "{participant}")];
    await Q("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $5), ($1, $2, $4, $5)", [ymd(-6), sessionId, p, q, g]);
    await Q("INSERT INTO attendance_group (date, session_id, group_id, recorded_by, recorded_at) VALUES ($1, $2, $3, $4, now())", [ymd(-6), sessionId, g, a1.id]);
    expect((await Q("SELECT present_count FROM attendance_group WHERE group_id = $1", [g]))[0].present_count).toBe(2);
  });
});

describe("lock order", () => {
  it("a roles change with a Ct and the removal of another keyed member in parallel give no 500", async () => {
    const m4 = await addLogin(s.db, { username: "m4", roles: "{coach,js_coach}" }), m5 = await addLogin(s.db, { username: "m5", roles: "{coach}" });
    await key(m5.accountId);
    const rs = await Promise.all([adm("PATCH", `/people/${m4.id}`, { roles: ["coach"], firstName: "Vier", firstNameCt: ct(2) }), adm("DELETE", `/people/${m5.id}`)]);
    for (const r of rs) expect(r.statusCode, r.body).toBeLessThan(500);
  });
});
