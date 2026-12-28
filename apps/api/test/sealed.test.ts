import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { SPECS } from "../src/sealed.js";
import { addLogin, as, haveCatalogue, joinGroup, makeTraining, setup, ymd, keepData } from "./helpers.js";

// ADR 0020 pull request 7: sealed fields on the server. Ciphertexts are random bytes with a valid envelope header; the server never opens them.
let s: Awaited<ReturnType<typeof setup>>;
let adm: Awaited<ReturnType<typeof as>>;
let adm2: { accountId: string };
let coach: Awaited<ReturnType<typeof as>>;
let groupId: string;

const ct = (scope: number, epoch = 1, size = 90) => { const b = randomBytes(size); b[0] = 1; b[1] = scope; b.writeUInt32BE(epoch, 2); return b.toString("base64url"); };
const b32 = () => randomBytes(32).toString("base64url");
const Q = (sql: string, a: unknown[] = []) => s.db.query(sql, a).then((r) => r.rows);
const key = (accountId: string) => Q("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [accountId, randomBytes(32), randomBytes(32), randomBytes(64), randomBytes(105)]);
const wrapFor = (scope: number, epoch: number, accountId: string | null) => Q("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES ($1, $2, $3, '\\x01', $4, $5)", [scope, epoch, accountId, adm2.accountId, randomBytes(64)]);

beforeAll(async () => {
  s = await setup();
  const a1 = await addLogin(s.db, { username: "sa1", roles: "{club_admin,js_coach}" });
  adm2 = await addLogin(s.db, { username: "sa2", roles: "{club_admin}" });
  await addLogin(s.db, { username: "sc1", roles: "{coach}" });
  adm = await as(s.app, "sa1", "v2");
  coach = await as(s.app, "sc1", "v2");
  await key(a1.accountId);
  (s as any).a1 = a1;
  groupId = (await Q("SELECT id FROM training_group LIMIT 1"))[0].id;
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

/** Two keyed admins with a wrap of the current epoch of every scope: the gate of `people` and `js` values opens. */
const openGate = async () => {
  await key(adm2.accountId);
  for (const sc of [1, 2, 3]) await Q("INSERT INTO club_scope (scope, epoch) VALUES ($1, 1) ON CONFLICT DO NOTHING", [sc]);
  for (const a of [(s as any).a1.accountId, adm2.accountId]) await wrapFor(2, 1, a);
};
beforeEach(openGate);

describe("the registry", () => {
  it("has a spec for every field of the map and no other", () => {
    const map = JSON.parse(readFileSync(new URL("../../../crypto/vectors/v1/fields-map.json", import.meta.url), "utf8")).fields.map((f: any) => `${f.table}.${f.column}`).sort();
    expect(SPECS.map((x) => x.field).sort()).toEqual(map);
  });
});

describe("club-scope fields", () => {
  it("stores a facility name with its ciphertext and client id; refuses wrong scope, stale epoch, a ciphertext without plaintext and a taken id", async () => {
    const id = randomUUID();
    const c1 = ct(1);
    const r = await adm("POST", "/facilities", { id, name: "Halle Sealed", nameCt: c1 });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id, nameCt: c1 });
    expect((await adm("POST", "/facilities", { id: randomUUID(), name: "H2", nameCt: ct(2) })).statusCode).toBe(400); // wrong scope
    expect((await adm("POST", "/facilities", { id: randomUUID(), name: "H3", nameCt: ct(1, 2) })).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await adm("POST", "/facilities", { name: "H4", nameCt: ct(1) })).statusCode).toBe(400); // a client id comes with a ciphertext
    expect((await adm("PATCH", `/facilities/${id}`, { nameCt: ct(1) })).statusCode).toBe(400); // no plaintext
    expect((await adm("POST", "/facilities", { id, name: "H5" })).json()).toMatchObject({ status: 409, code: "id_taken" });
    // the same id in another club answers the same
    const other = (await Q("INSERT INTO club (slug, name) VALUES ('sealed-b', 'B') RETURNING id"))[0].id;
    const oid = randomUUID();
    await Q("INSERT INTO facility (club_id, id, name) VALUES ($1, $2, 'X')", [other, oid]);
    expect((await adm("POST", "/facilities", { id: oid, name: "H6" })).json()).toMatchObject({ status: 409, code: "id_taken" });
  });

  it("nulls the ciphertext when the plaintext changes without one, and keeps it when both change", async () => {
    const id = randomUUID();
    await adm("POST", "/facilities", { id, name: "Halle N", nameCt: ct(1) });
    const c2 = ct(1);
    expect((await adm("PATCH", `/facilities/${id}`, { name: "Halle N2", nameCt: c2 })).statusCode).toBe(200);
    expect((await Q("SELECT b64u(name_ct) AS c FROM facility WHERE id = $1", [id]))[0].c).toBe(c2);
    expect((await adm("PATCH", `/facilities/${id}`, { name: "Halle N3" })).statusCode).toBe(200);
    expect((await Q("SELECT name_ct FROM facility WHERE id = $1", [id]))[0].name_ct).toBeNull();
  });

  it("serves no ciphertext to v1", async () => {
    const v1 = await as(s.app, "sa1", "v1");
    expect(JSON.stringify((await v1("GET", "/halls")).json())).not.toContain("nameCt");
  });
});

describe("people and the J+S number", () => {
  it("is 409 key_setup_required below two keyed admins, then stores names, number and blind index", async () => {
    const f = ct(2), l = ct(2);
    await Q("DELETE FROM club_key_wrap"); // back to one keyed admin
    await Q("DELETE FROM account_key WHERE account_id = $1", [adm2.accountId]);
    expect((await adm("POST", "/people", { id: randomUUID(), firstName: "Anna", lastName: "Sealed", roles: ["participant"], firstNameCt: f, lastNameCt: l })).json()).toMatchObject({ status: 409, code: "key_setup_required" });
    await openGate();
    const id = randomUUID();
    const r = await adm("POST", "/people", { id, firstName: "Anna", lastName: "Sealed", roles: ["coach"], firstNameCt: f, lastNameCt: l });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id, firstNameCt: f, lastNameCt: l });
    const num = ct(3), bidx = b32();
    expect((await adm("PATCH", `/people/${id}`, { jsNumber: "12345678", jsNumberCt: num })).statusCode).toBe(400); // the index comes with it
    expect((await adm("PATCH", `/people/${id}`, { jsNumber: "12345678", jsNumberCt: num, jsNumberBidx: randomBytes(31).toString("base64url") })).statusCode).toBe(400);
    const ok = await adm("PATCH", `/people/${id}`, { jsNumber: "12345678", jsNumberCt: num, jsNumberBidx: bidx });
    expect(ok.statusCode).toBe(200);
    expect(JSON.stringify(ok.json())).not.toContain(bidx);
    expect(JSON.stringify((await adm("GET", "/people")).json())).not.toContain(bidx);
    // another person with the same index
    const id2 = (await (await adm("POST", "/people", { id: randomUUID(), firstName: "Bea", lastName: "Sealed", roles: ["coach"] })).json()).id;
    expect((await adm("PATCH", `/people/${id2}`, { jsNumber: "87654321", jsNumberCt: ct(3), jsNumberBidx: bidx })).json()).toMatchObject({ status: 409, code: "js_number_taken" });
    // plaintext without ciphertext clears ciphertext and index
    await adm("PATCH", `/people/${id}`, { jsNumber: "11112222" });
    expect((await Q("SELECT js_number_ct, js_number_bidx FROM person WHERE id = $1", [id]))[0]).toEqual({ js_number_ct: null, js_number_bidx: null });
  });

  it("keeps ciphertexts out of audit_log and attendance_log", async () => {
    const f = ct(2);
    await adm("POST", "/people", { id: randomUUID(), firstName: "Cleo", lastName: "Log", roles: ["coach"], firstNameCt: f, lastNameCt: ct(2) });
    expect((await Q("SELECT count(*)::int AS n FROM audit_log WHERE text LIKE $1 OR detail::text LIKE $1", [`%${f}%`]))[0].n).toBe(0);
    expect((await Q("SELECT count(*)::int AS n FROM audit_log WHERE detail::text LIKE '%Ct%' OR text LIKE '%Ct%'"))[0].n).toBe(0);
  });

  it("refuses a participant Ct for a wrong scope", async () => {
    expect((await adm("POST", "/participants", { id: randomUUID(), firstName: "P", lastName: "Q", groupIds: [groupId], firstNameCt: ct(1), lastNameCt: ct(2) })).statusCode).toBe(400);
    const id = randomUUID();
    expect((await adm("POST", "/participants", { id, firstName: "P", lastName: "Q", groupIds: [groupId], firstNameCt: ct(2), lastNameCt: ct(2) })).statusCode).toBe(201);
    expect((await adm("POST", "/participants", { id, firstName: "P", lastName: "R", groupIds: [groupId] })).json()).toMatchObject({ code: "id_taken" });
  });
});

describe("pay rates", () => {
  it("names the stored row: id null before, a Ct needs the id as read, a stale id is list_stale", async () => {
    expect((await adm("GET", "/pay/rates")).json()).toMatchObject({ id: null, valueCt: null });
    const id = randomUUID(), c1 = ct(3);
    expect((await adm("PUT", "/pay/rates", { leiter: 52.5, hilfsleiter: 41, fahrt: 0.7, valueCt: c1 })).statusCode).toBe(400); // no id
    expect((await adm("PUT", "/pay/rates", { id, leiter: 52.5, hilfsleiter: 41, fahrt: 0.7, valueCt: c1 })).json()).toMatchObject({ id, valueCt: c1 });
    expect((await adm("PUT", "/pay/rates", { id: randomUUID(), leiter: 50, hilfsleiter: 41, fahrt: 0.7, valueCt: ct(3) })).json()).toMatchObject({ status: 409, code: "list_stale" });
    expect((await adm("PUT", "/pay/rates", { leiter: 51, hilfsleiter: 41, fahrt: 0.7 })).json()).toMatchObject({ id, valueCt: null }); // plaintext alone clears the ciphertext
  });
});

describe("attendance lists", () => {
  it("checks rowId, recordedAt and presentCount, stores presentCt and clears it when the rows change alone", async () => {
    const { groupSessionId } = await makeTraining(s.db, ymd(-1), "18:00", ["marco"]);
    const g = (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [groupSessionId]))[0].g as string;
    const p = (await Q("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Pia A', 'Pia', 'A', '{participant}', 'Tu') RETURNING id"))[0].id;
    await joinGroup(s.db, p, g);
    const day = ymd(-1);
    const put = (e: object) => adm("PUT", `/attendance/${day}`, { kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: g, ...e }] });
    const rowId = randomUUID(), c1 = ct(2);
    expect((await put({ added: [p], removed: [], rowId, presentCt: c1, presentCount: 2, recordedAt: null })).statusCode).toBe(400); // wrong count
    expect((await put({ added: [p], removed: [], rowId, presentCt: c1, presentCount: 1, recordedAt: "2020-01-01T00:00:00.000Z" })).json()).toMatchObject({ code: "list_stale" });
    const r = await put({ added: [p], removed: [], rowId, presentCt: c1, presentCount: 1, recordedAt: null });
    expect(r.statusCode).toBe(200);
    const grp = r.json().groups.find((x: any) => x.group.id === g);
    expect(grp).toMatchObject({ rowId, presentCt: c1, presentCount: 1 });
    // a stale row id or time
    expect((await put({ added: [], removed: [], rowId: randomUUID(), presentCt: ct(2), presentCount: 1, recordedAt: grp.recordedAt })).json()).toMatchObject({ code: "list_stale" });
    // the rows change without a ciphertext: it is cleared and the count follows
    const r2 = await put({ added: [], removed: [p] });
    expect(r2.json().groups.find((x: any) => x.group.id === g)).toMatchObject({ presentCt: null });
    expect((await Q("SELECT present_count FROM attendance_group WHERE group_id = $1", [g]))[0]?.present_count ?? 0).toBe(0);
    expect((await Q("SELECT count(*)::int AS n FROM attendance_log WHERE text LIKE $1", [`%${c1}%`]))[0].n).toBe(0);
  });
});

describe("clearing an entry (presentCount: 0 without presentCt)", () => {
  it("drops the entry when its last person is removed or moved, and refuses it otherwise", async () => {
    const day = ymd(-4);
    const group = async () => (await Q("SELECT group_id AS g FROM group_session WHERE id = $1", [(await makeTraining(s.db, day, "18:00", [])).groupSessionId]))[0].g as string;
    const a = await group(), b = await group();
    const p = (await Q("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Cle A', 'Cle', 'A', '{participant}', 'Tu') RETURNING id"))[0].id;
    await joinGroup(s.db, p, a);
    const put = (...groups: object[]) => adm("PUT", `/attendance/${day}`, { kind: "Training", durationMin: null, drivers: [], groups });
    const read = async (g: string) => (await adm("GET", `/attendance?date=${day}`)).json().groups.find((x: any) => x.group.id === g);
    const save = async (g: string, e: object) => expect((await put({ groupId: g, added: [], removed: [], ...e })).statusCode).toBe(200);
    const list = () => ({ presentCt: ct(2), rowId: randomUUID(), recordedAt: null });
    const clear = async (g: string, e: object = {}) => { const x = await read(g); return { groupId: g, added: [], removed: [], rowId: x.rowId ?? randomUUID(), presentCount: 0, recordedAt: x.recordedAt, ...e }; };

    await save(a, { added: [p], ...list(), presentCount: 1 });
    expect((await put(await clear(a))).statusCode).toBe(400); // somebody is still present
    expect((await put(await clear(a, { removed: [p], empty: true }))).statusCode).toBe(400);
    expect((await put(await clear(a, { removed: [p], skipped: true }))).statusCode).toBe(400);
    expect((await put(await clear(a, { removed: [p], rowId: undefined }))).statusCode).toBe(400);
    expect((await put(await clear(a, { removed: [p], presentCount: 1 }))).statusCode).toBe(400);
    expect((await put(await clear(a, { removed: [p], recordedAt: null }))).json()).toMatchObject({ code: "list_stale" });
    expect((await put(await clear(a, { removed: [p], rowId: randomUUID() }))).json()).toMatchObject({ code: "list_stale" });
    expect((await put(await clear(a, { removed: [p] }))).statusCode).toBe(200);
    expect(await read(a)).toMatchObject({ rowId: null, recordedAt: null });

    // the move rule empties the other entry
    await save(a, { added: [p], ...list(), presentCount: 1 });
    expect((await put({ groupId: b, added: [p], removed: [], ...list(), presentCount: 1 }, await clear(a))).statusCode).toBe(200);
    expect(await read(a)).toMatchObject({ rowId: null });
    expect(await read(b)).toMatchObject({ presentCount: 1 });

    // a stored flag does not keep the entry
    for (const flag of ["empty", "skipped"]) {
      await save(a, { [flag]: true, ...list(), presentCount: 0 });
      expect((await read(a)).rowId).not.toBeNull();
      expect((await put(await clear(a))).statusCode).toBe(200);
      expect(await read(a)).toMatchObject({ rowId: null, empty: false, skipped: false });
    }
  });
});

describe("reseal", () => {
  it("is for a club admin's own session only", async () => {
    expect((await coach("GET", "/club/reseal")).statusCode).toBe(403);
    expect((await coach("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: randomUUID(), token: "1", ct: ct(1) }] })).statusCode).toBe(403);
  });

  it("lists plaintext without ciphertext, writes at the token, skips a changed row, and drops the wraps of an emptied old epoch", async () => {
    const id = randomUUID();
    await Q("INSERT INTO facility (id, name) VALUES ($1, 'Reseal Halle')", [id]);
    const first = (await adm("GET", "/club/reseal?limit=500")).json();
    const it1 = first.items.find((i: any) => i.rowId === id);
    expect(it1).toMatchObject({ field: "facility.name", plain: "Reseal Halle", ct: null });
    expect(first.remaining).toBe(0);
    const w = (o: object) => adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: id, token: it1.token, ...o }] });
    expect((await w({ ct: ct(2) })).statusCode).toBe(400); // wrong scope
    expect((await w({ ct: ct(1), bidx: b32() })).statusCode).toBe(400); // an index only for the J+S number
    await Q("UPDATE facility SET name = 'Reseal Halle 2' WHERE id = $1", [id]); // the row changed in between
    expect((await w({ ct: ct(1) })).json()).toEqual({ written: 0, skipped: 1 });
    const again = (await adm("GET", "/club/reseal?limit=500")).json().items.find((i: any) => i.rowId === id);
    const c1 = ct(1);
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: id, token: again.token, ct: c1 }] })).json()).toEqual({ written: 1, skipped: 0 });
    expect((await Q("SELECT b64u(name_ct) AS c FROM facility WHERE id = $1", [id]))[0].c).toBe(c1);
    // scope 1 moves to epoch 2: the row shows up with its old ciphertext, and its old wraps go once it is re-sealed
    await Q("UPDATE club_scope SET epoch = 2 WHERE scope = 1");
    await wrapFor(1, 1, (s as any).a1.accountId);
    await wrapFor(1, 1, null);
    const old = (await adm("GET", "/club/reseal?limit=500")).json().items.find((i: any) => i.rowId === id);
    expect(old).toMatchObject({ plain: null, ct: c1 });
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: id, token: old.token, ct: ct(1, 1) }] })).json()).toMatchObject({ code: "key_epoch_stale" });
    // other epoch-1 ciphertexts of scope 1 are still there, so the wraps stay until they are re-sealed
    await Q("UPDATE facility SET name_ct = NULL WHERE name_ct IS NOT NULL AND id <> $1", [id]);
    await Q("UPDATE calendar_entry SET label_ct = NULL");
    expect((await adm("PUT", "/club/reseal", { items: [{ field: "facility.name", rowId: id, token: old.token, ct: ct(1, 2) }] })).json()).toEqual({ written: 1, skipped: 0 });
    expect((await Q("SELECT count(*)::int AS n FROM club_key_wrap WHERE scope = 1 AND epoch = 1"))[0].n).toBe(0);
  });
});

describe.skipIf(!haveCatalogue)("packet lists and hints", () => {
  const P = "/packets/getu";
  it("stores list, item, assignee and hint ciphertexts; a replace-all without them clears the sealed copies; an item id of another list is id_taken", async () => {
    const person = (await Q("SELECT id FROM person WHERE 'participant' = ANY(roles) LIMIT 1"))[0].id;
    const body = (o: object = {}) => ({ kind: "list", name: "Sealed Liste", apparatus: null, category: null, items: [{ elementId: 2, note: "n", id: randomUUID(), noteCt: ct(1, 2) }], people: [person], groups: [], ...o });
    const id = randomUUID(), nameCt = ct(1, 2), assigneesCt = ct(2);
    const r = await adm("POST", `${P}/element-lists`, { ...body(), id, nameCt, assigneesCt });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id, nameCt, assigneesCt });
    expect(r.json().items[0]).toMatchObject({ noteCt: expect.any(String), id: expect.any(String) });
    // an assignee Ct is dropped when nobody is assigned, and needs its own scope otherwise
    expect((await adm("POST", `${P}/element-lists`, { ...body({ people: [] }), id: randomUUID(), assigneesCt })).json()).toMatchObject({ assigneesCt: null });
    expect((await adm("POST", `${P}/element-lists`, { ...body(), id: randomUUID(), assigneesCt: ct(1, 2) })).statusCode).toBe(400);
    // another list's item id
    expect((await adm("POST", `${P}/element-lists`, { ...body({ items: [{ elementId: 2, note: null, id: r.json().items[0].id }] }), id: randomUUID() })).json()).toMatchObject({ status: 409, code: "id_taken" });
    // replace-all without the Cts clears the assignees' copy (database trigger)
    const put = await adm("PUT", `${P}/element-lists/${id}`, { ...body({ items: [] }), updatedAt: r.json().updatedAt });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ assigneesCt: null });
    // hints
    const hid = randomUUID(), bodyCt = ct(1, 2);
    expect((await adm("POST", `${P}/elements/2/hints`, { id: hid, body: "tipp", bodyCt })).json()).toMatchObject({ id: hid, bodyCt });
    expect((await adm("PATCH", `${P}/element-hints/${hid}`, { id: randomUUID(), body: "x" })).statusCode).toBe(400); // id is for a create only
    expect((await adm("PATCH", `${P}/element-hints/${hid}`, { body: "tipp2" })).json()).toMatchObject({ bodyCt: null });
  });
});
