import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { addLogin, as, setup } from "./helpers.js";

// ADR 0019 (amended): contests, entries and grades, sealed only. Ciphertexts are real AES-GCM envelopes of the plaintexts under a throwaway key, so a plaintext leak shows up as bytes.
let s: Awaited<ReturnType<typeof setup>>;
let adm: Awaited<ReturnType<typeof as>>, hc: typeof adm, co: typeof adm;
let a1: { accountId: string }, a2: { accountId: string };
let p: string[]; // participants
const key = randomBytes(32);
const seal = (scope: number, plain: string, epoch = 1) => {
  const nonce = randomBytes(12), c = createCipheriv("aes-256-gcm", key, nonce);
  const body = Buffer.concat([c.update(plain.padEnd(32, "\0")), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(30, 0); head[0] = 1; head[1] = scope; head.writeUInt32BE(epoch, 2); nonce.copy(head, 6);
  return Buffer.concat([head, body]).toString("base64url");
};
const name = (n = "Kantonaler Wettkampf") => seal(1, n);
const cat = (c = "K3") => seal(2, c);
const val = (v = "935") => seal(2, v);
const Q = (sql: string, a: unknown[] = []) => s.db.query(sql, a).then((r) => r.rows);
const mkKey = (accountId: string) => Q("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [accountId, randomBytes(32), randomBytes(32), randomBytes(64), randomBytes(105)]);
const wrap = (scope: number, epoch: number, accountId: string | null) => Q("INSERT INTO club_key_wrap (scope, epoch, account_id, wrapped, signer_account_id, sig) VALUES ($1, $2, $3, '\\x01', $4, $5) ON CONFLICT DO NOTHING", [scope, epoch, accountId, a2.accountId, randomBytes(64)]);
const mkContest = async (o: object = {}) => {
  const r = await hc("POST", "/contests", { id: randomUUID(), nameCt: name(), date: "2026-11-01", disciplines: ["RE", "BO", "SR", "SP", "BA"], ...o });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
};
const entries = (id: string, items: object[]) => hc("PUT", `/contests/${id}/entries`, items);
const item = (personId: string, o: object = {}) => ({ id: randomUUID(), personId, categoryCt: cat(), ...o });
// A stored grade keeps its id, so a grade of the same place is sent under the id it had.
const gid = new Map<string, string>();
const grade = (who: typeof hc, id: string, person: string, d: string, o: object = {}) => {
  const k = `${id}${person}${d}`;
  if (!gid.has(k)) gid.set(k, randomUUID());
  return who("PUT", `/contests/${id}/entries/${person}/scores/${d}`, { id: gid.get(k), valueCt: val(), ...o });
};

const wraps = async () => { await wrap(2, 1, a1.accountId); await wrap(2, 1, a2.accountId); };

beforeAll(async () => {
  s = await setup();
  a1 = await addLogin(s.db, { username: "ca1", roles: "{club_admin}" });
  a2 = await addLogin(s.db, { username: "ca2", roles: "{club_admin}" });
  await addLogin(s.db, { username: "chc", roles: "{head_coach}" });
  await addLogin(s.db, { username: "cco", roles: "{coach}" });
  adm = await as(s.app, "ca1", "v2"); hc = await as(s.app, "chc", "v2"); co = await as(s.app, "cco", "v2");
  p = [];
  for (const n of ["Pia", "Per", "Pam"]) p.push((await Q("INSERT INTO person (name, roles, section) VALUES ($1, '{participant}', 'Tu') RETURNING id", [n]))[0].id);
  await Q("UPDATE club SET features = array_append(features, 'contests')");
  await Q("INSERT INTO club_scope (scope, epoch) VALUES (1, 1), (2, 1), (3, 1)");
  await mkKey(a1.accountId); await mkKey(a2.accountId);
});
// Each test starts without contests and on the first epoch of the club keys, which some tests raise.
beforeEach(async () => {
  await Q("DELETE FROM contest");
  await Q("UPDATE club_scope SET epoch = 1");
  await wraps();
});
afterAll(() => s.close());

describe("feature and keys", () => {
  it("is feature_off until a club turns it on, then needs the keys of both scopes", async () => {
    const body = { id: randomUUID(), nameCt: name(), date: "2026-11-01", disciplines: ["BO"] };
    await Q("DELETE FROM club_key_wrap"); await Q("DELETE FROM account_key"); await Q("DELETE FROM club_scope");
    await Q("UPDATE club SET features = array_remove(features, 'contests')");
    expect((await hc("POST", "/contests", body)).json()).toMatchObject({ status: 403, code: "feature_off" });
    expect((await hc("GET", "/contests")).json()).toMatchObject({ code: "feature_off" });
    await Q("UPDATE club SET features = array_append(features, 'contests')");
    expect((await hc("POST", "/contests", body)).json()).toMatchObject({ status: 409, code: "key_epoch_stale" }); // no keys at all yet
    await Q("INSERT INTO club_scope (scope, epoch) VALUES (1, 1), (2, 1), (3, 1)");
    const c = await mkContest();
    expect((await entries(c.id, [item(p[0])])).json()).toMatchObject({ status: 409, code: "key_setup_required" }); // two keyed admins first
    await mkKey(a1.accountId); await mkKey(a2.accountId);
    await wraps();
    expect((await entries(c.id, [item(p[0])])).statusCode).toBe(200);
  });
});

describe("contests", () => {
  it("creates with a client id, defaults to planned, and refuses what the contract refuses", async () => {
    const id = randomUUID(), n = name();
    const r = await hc("POST", "/contests", { id, nameCt: n, date: "2026-11-02", disciplines: ["RE", "BO"] });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id, packet: "getu", nameCt: n, date: "2026-11-02", disciplines: ["RE", "BO"], status: "planned", entries: [] });
    expect(r.json().updatedAt).toMatch(/Z$/);
    const b = (o: object) => hc("POST", "/contests", { id: randomUUID(), nameCt: name(), date: "2026-11-02", disciplines: ["RE"], ...o });
    expect((await hc("POST", "/contests", { id, nameCt: name(), date: "2026-11-02", disciplines: ["RE"] })).json()).toMatchObject({ status: 409, code: "id_taken" });
    expect((await co("POST", "/contests", { id: randomUUID(), nameCt: name(), date: "2026-11-02", disciplines: ["RE"] })).statusCode).toBe(403);
    for (const o of [{ disciplines: [] }, { disciplines: ["RE", "RE"] }, { disciplines: ["XX"] }, { disciplines: ["re"] }, { status: "x" }, { date: "nope" }, { name: "Plain" }, { nameCt: seal(2, "x") }, { nameCt: seal(1, "x", 2) }])
      expect((await b(o)).statusCode, JSON.stringify(o)).toBeGreaterThanOrEqual(400);
    expect((await b({ nameCt: seal(1, "x", 2) })).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await b({ nameCt: seal(2, "x") })).json()).toMatchObject({ code: "validation" });
    expect((await b({ id: undefined })).statusCode).toBe(400);
  });

  it("lists by range, default season and person; a coach may read", async () => {
    const c = await mkContest({ date: "2026-09-15" });
    const old = await mkContest({ date: "2025-09-15" });
    await entries(c.id, [item(p[1])]);
    await entries(old.id, [item(p[1])]);
    const ids = (r: any) => r.json().map((x: any) => x.id);
    expect(ids(await co("GET", "/contests?from=2026-09-01&to=2026-09-30"))).toEqual([c.id]);
    expect(ids(await co("GET", "/contests"))).toContain(c.id); // the clock is fixed at 14 Nov 2026: season from 1 August 2026
    expect(ids(await co("GET", "/contests"))).not.toContain(old.id);
    const person = await co("GET", `/contests?personId=${p[1]}`);
    expect(ids(person)).toEqual([old.id, c.id]); // all seasons, by date
    expect(person.json()[0].entries.map((e: any) => e.personId)).toEqual([p[1]]);
    for (const q of [`personId=${p[1]}&from=2026-01-01`, "from=2026-01-01", "to=2026-01-01", "from=2026-02-01&to=2026-01-01", "from=2025-01-01&to=2026-06-01"])
      expect((await co("GET", `/contests?${q}`)).json(), q).toMatchObject({ code: "validation" });
    expect((await co("GET", "/contests?from=2025-01-01&to=2026-02-05")).statusCode).toBe(200); // 400 days
    const all = await co("GET", "/contests?all=true");
    expect(ids(all)).toEqual(expect.arrayContaining([old.id, c.id]));
    const dates = all.json().map((x: any) => x.date);
    expect(dates).toEqual([...dates].sort());
    for (const q of [`all=true&personId=${p[1]}`, "all=true&from=2026-01-01", "all=true&to=2026-01-01"]) expect((await co("GET", `/contests?${q}`)).json(), q).toMatchObject({ code: "validation" });
  });

  it("answers 304 to an unchanged contest and a new ETag after any write", async () => {
    const c = await mkContest();
    const g = await co("GET", `/contests/${c.id}`);
    const etag = g.headers.etag as string;
    expect(etag).toBeTruthy();
    expect(g.headers["cache-control"]).toBe("private, no-cache");
    const coHdr = await as(s.app, "cco", "v2", { "if-none-match": etag });
    const same = await coHdr("GET", `/contests/${c.id}`);
    expect(same.statusCode).toBe(304);
    expect(same.body).toBe("");
    await entries(c.id, [item(p[0])]);
    expect((await coHdr("GET", `/contests/${c.id}`)).statusCode).toBe(200);
    const e2 = (await co("GET", `/contests/${c.id}`)).headers.etag as string;
    expect(e2).not.toBe(etag);
    await grade(hc, c.id, p[0], "RE");
    const e3 = (await co("GET", `/contests/${c.id}`)).headers.etag;
    expect(e3).not.toBe(e2);
    await hc("PATCH", `/contests/${c.id}`, { status: "live" });
    expect((await co("GET", `/contests/${c.id}`)).headers.etag).not.toBe(e3);
    expect((await co("GET", `/contests/${randomUUID()}`)).statusCode).toBe(404);
  });

  it("patches name, date and status from any state; deletes with entries and grades", async () => {
    const c = await mkContest();
    await entries(c.id, [item(p[0])]);
    await grade(hc, c.id, p[0], "RE");
    const n2 = name("Neu");
    expect((await co("PATCH", `/contests/${c.id}`, { status: "live" })).statusCode).toBe(403);
    const r = (await hc("PATCH", `/contests/${c.id}`, { nameCt: n2, date: "2026-12-01", status: "closed" })).json();
    expect(r).toMatchObject({ nameCt: n2, date: "2026-12-01", status: "closed" });
    expect((await hc("PATCH", `/contests/${c.id}`, { status: "planned" })).json().status).toBe("planned");
    expect((await hc("PATCH", `/contests/${c.id}`, { status: "x" })).statusCode).toBe(400);
    expect((await hc("PATCH", `/contests/${c.id}`, { nameCt: seal(1, "x", 2) })).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await hc("PATCH", `/contests/${randomUUID()}`, {})).statusCode).toBe(404);
    expect((await co("DELETE", `/contests/${c.id}`)).statusCode).toBe(403);
    expect((await hc("DELETE", `/contests/${c.id}`)).statusCode).toBe(204);
    expect((await hc("DELETE", `/contests/${c.id}`)).statusCode).toBe(404);
    expect((await Q("SELECT (SELECT count(*) FROM contest_entry WHERE contest_id = $1)::int AS e, (SELECT count(*) FROM contest_score)::int AS s", [c.id]))[0].e).toBe(0);
  });

  it("removing contest disciplines leaves every entry, deletes their grades, and refills an entry left with none", async () => {
    const c = await mkContest({ disciplines: ["RE", "BO", "SR"] });
    await entries(c.id, [item(p[0]), item(p[1], { disciplines: ["RE", "BO"] }), item(p[2], { disciplines: ["SR"] })]);
    for (const [who, d] of [[p[0], "RE"], [p[0], "SR"], [p[1], "BO"], [p[2], "SR"]]) expect((await grade(hc, c.id, who, d)).statusCode).toBe(200);
    const r = (await hc("PATCH", `/contests/${c.id}`, { disciplines: ["BO", "BA"] })).json();
    const by = (pid: string) => r.entries.find((e: any) => e.personId === pid);
    expect(r.disciplines).toEqual(["BO", "BA"]);
    expect(by(p[0]).disciplines).toEqual(["BO"]); // BA, added, is on no entry
    expect(by(p[1]).disciplines).toEqual(["BO"]);
    expect(by(p[2]).disciplines).toEqual(["BO", "BA"]); // had only SR: gets the whole new list
    expect(r.entries.flatMap((e: any) => e.scores.map((x: any) => `${e.personId}${x.discipline}`))).toEqual([`${p[1]}BO`]);
  });
});

describe("entries", () => {
  it("replaces the list: new, kept (same id) and removed gymnasts, with their disciplines and grades", async () => {
    const c = await mkContest();
    const a = item(p[0]), b = item(p[1], { disciplines: ["RE", "BO"] });
    const r = (await entries(c.id, [a, b])).json();
    expect(r.entries).toHaveLength(2);
    expect(r.entries.find((e: any) => e.id === a.id)).toMatchObject({ personId: p[0], categoryCt: a.categoryCt, disciplines: ["RE", "BO", "SR", "SP", "BA"], scores: [] });
    expect(r.entries.find((e: any) => e.id === b.id).disciplines).toEqual(["RE", "BO"]);
    await grade(hc, c.id, p[1], "RE"); await grade(hc, c.id, p[1], "BO"); await grade(hc, c.id, p[0], "RE");
    // a list that would delete a grade is stale and writes nothing
    for (const list of [[{ ...b, disciplines: ["RE", "BO"] }], [a, { ...b, disciplines: ["RE"] }]]) expect((await entries(c.id, list)).json()).toMatchObject({ status: 409, code: "list_stale" });
    expect((await co("GET", `/contests/${c.id}`)).json().entries.flatMap((e: any) => e.scores)).toHaveLength(3);
    // keep both, take the ungraded BO from the first, new category for it; drop nobody
    const c2 = cat("K4");
    const r2 = (await entries(c.id, [{ ...a, categoryCt: c2, disciplines: ["RE"] }, b])).json();
    expect(r2.entries.find((e: any) => e.id === a.id)).toMatchObject({ categoryCt: c2 });
    expect(r2.entries.find((e: any) => e.id === a.id).scores).toHaveLength(1);
    expect(r2.entries.find((e: any) => e.id === b.id).scores.map((x: any) => x.discipline).sort()).toEqual(["BO", "RE"]);
    // without its grade the first can be left out
    expect((await hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/RE`)).statusCode).toBe(204);
    expect((await entries(c.id, [b])).json().entries.map((e: any) => e.personId)).toEqual([p[1]]);
  });

  it("is 409 list_stale for a stored person under another id, id_taken for a used id, and 400 for the rest", async () => {
    const c = await mkContest(), c2 = await mkContest();
    const a = item(p[0]);
    await entries(c.id, [a]);
    expect((await entries(c.id, [{ ...a, id: randomUUID() }])).json()).toMatchObject({ status: 409, code: "list_stale" });
    expect((await entries(c2.id, [{ ...item(p[0]), id: a.id }])).json()).toMatchObject({ status: 409, code: "id_taken" });
    const other = (await Q("INSERT INTO person (name, roles, section) VALUES ('Coachy', '{coach}', 'Tu') RETURNING id"))[0].id;
    for (const [what, list] of Object.entries<any[]>({
      "not a participant": [item(other)],
      "person twice": [item(p[0]), item(p[0])],
      "id twice": [{ ...item(p[0]), id: a.id }, { ...item(p[1]), id: a.id }],
      "discipline not of the contest": [item(p[0], { disciplines: ["BO", "XX"] })],
      "discipline twice": [item(p[0], { disciplines: ["BO", "BO"] })],
      "no discipline": [item(p[0], { disciplines: [] })],
      "unknown person": [item(randomUUID())],
      "category in the wrong scope": [item(p[0], { categoryCt: seal(1, "K3") })],
      "plaintext category": [{ ...item(p[0]), category: "K3" }],
    })) expect((await entries(c2.id, list)).statusCode, what).toBe(400);
    expect((await entries(c2.id, [{ ...item(p[0]), categoryCt: seal(2, "K3", 2) }])).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await co("PUT", `/contests/${c2.id}/entries`, [])).statusCode).toBe(403);
    expect((await entries(randomUUID(), [])).statusCode).toBe(404);
    expect((await Q("SELECT count(*)::int AS n FROM contest_entry WHERE contest_id = $1", [c2.id]))[0].n).toBe(0); // all or nothing
  });

  it("goes with the person", async () => {
    const c = await mkContest();
    const gone = (await Q("INSERT INTO person (name, roles, section) VALUES ('Gone', '{participant}', 'Tu') RETURNING id"))[0].id;
    await entries(c.id, [item(gone)]);
    await grade(hc, c.id, gone, "RE");
    const etag = (await co("GET", `/contests/${c.id}`)).headers.etag as string;
    await Q("DELETE FROM person WHERE id = $1", [gone]);
    const again = await (await as(s.app, "cco", "v2", { "if-none-match": etag }))("GET", `/contests/${c.id}`);
    expect(again.statusCode).toBe(200); // the cascade moved the ETag
    expect(again.json().entries).toEqual([]);
    expect((await Q("SELECT count(*)::int AS n FROM contest_entry WHERE contest_id = $1", [c.id]))[0].n).toBe(0);
  });
});

describe("two head coaches on the entry list", () => {
  const patch = (id: string, upsert: object[], remove: string[] = [], o: object = {}) => hc("PATCH", `/contests/${id}/entries`, { upsert, remove, ...o });
  const stored = async (id: string) => (await co("GET", `/contests/${id}`)).json().entries as any[];

  it("writes only what it names; PUT still replaces the list", async () => {
    const c = await mkContest();
    const [pia, per, pam] = [item(p[0]!), item(p[1]!, { disciplines: ["BO"] }), item(p[2]!)];
    expect((await patch(c.id, [{ ...pia, added: true }, { ...per, added: true }])).statusCode).toBe(200);
    expect((await patch(c.id, [{ ...pam, added: true }])).statusCode).toBe(200);
    expect((await grade(hc, c.id, p[2]!, "BO")).statusCode).toBe(200);
    // A change of Per alone leaves Pia and Pam as they are and keeps Per's disciplines.
    const category = cat("K5");
    const r = await patch(c.id, [{ ...per, disciplines: undefined, categoryCt: category }]);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().entries).toHaveLength(3);
    expect(r.json().entries.find((e: any) => e.id === per.id)).toMatchObject({ categoryCt: category, disciplines: ["BO"] });
    expect(r.json().entries.find((e: any) => e.id === pam.id).scores).toHaveLength(1);
    expect((await patch(c.id, [], [p[1]!])).json().entries).toHaveLength(2);
    // Per was removed meanwhile: a change of him is stale and nothing of the request is written.
    expect((await patch(c.id, [per], [p[0]!])).json()).toMatchObject({ status: 409, code: "list_stale" });
    expect(await stored(c.id)).toHaveLength(2);
    expect((await patch(c.id, [{ ...per, added: true }])).json().entries).toHaveLength(3);
    expect((await patch(c.id, [pia], [p[0]!])).statusCode).toBe(400);
    expect((await entries(c.id, [pia])).json()).toMatchObject({ status: 409, code: "list_stale" }); // Pam has a grade
    expect((await entries(c.id, [pia, pam])).json().entries.map((e: any) => e.personId).sort()).toEqual([p[0], p[2]].sort());
  });

  it("drops a discipline with a grade only when confirmed", async () => {
    const c = await mkContest(), a = item(p[0]!, { disciplines: ["BO", "RE"] });
    await patch(c.id, [{ ...a, added: true }]);
    await grade(hc, c.id, p[0]!, "BO");
    const less = [{ ...a, disciplines: ["RE"] }];
    expect((await patch(c.id, less)).json()).toMatchObject({ status: 409, code: "grades_exist" });
    expect((await stored(c.id))[0]).toMatchObject({ disciplines: ["BO", "RE"], scores: [{ discipline: "BO" }] });
    expect((await patch(c.id, less, [], { dropGrades: true })).json().entries[0]).toMatchObject({ disciplines: ["RE"], scores: [] });
    await grade(hc, c.id, p[0]!, "RE");
    expect((await patch(c.id, [{ ...item(p[1]!), added: true }], [p[0]!])).json()).toMatchObject({ status: 409, code: "grades_exist" });
    expect(await stored(c.id)).toMatchObject([{ personId: p[0], scores: [{ discipline: "RE" }] }]);
    expect((await patch(c.id, [], [p[0]!], { dropGrades: true })).json().entries).toEqual([]);
  });

  it("saves a grade only over the base it names", async () => {
    const c = await mkContest(), a = item(p[0]!);
    await patch(c.id, [{ ...a, added: true }]);
    const first = val("900"), second = val("910"), third = val("920");
    const save = (valueCt: string, expectedValueCt: string | null) => grade(hc, c.id, p[0]!, "BO", { valueCt, expectedValueCt });
    expect((await save(first, null)).statusCode).toBe(200);
    expect((await save(first, null)).statusCode).toBe(200); // the retry of a save that arrived
    expect((await save(second, first)).statusCode).toBe(200);
    expect((await save(third, first)).json()).toMatchObject({ status: 409, code: "list_stale", current: { discipline: "BO", valueCt: second } });
    expect((await save(third, null)).json()).toMatchObject({ code: "list_stale" });
    const clear = (expected: string) => hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/BO?expectedValueCt=${encodeURIComponent(expected)}`);
    expect((await clear(first)).json()).toMatchObject({ status: 409, code: "list_stale", current: { valueCt: second } });
    expect((await stored(c.id))[0].scores[0].valueCt).toBe(second);
    expect((await clear(second)).statusCode).toBe(204);
    expect((await clear(second)).statusCode).toBe(204); // already gone
    expect((await save(third, second)).json()).toMatchObject({ code: "list_stale", current: null });
  });
});

describe("grades", () => {
  let c: any;
  beforeEach(async () => {
    c = await mkContest({ disciplines: ["RE", "BO", "SR"] });
    await entries(c.id, [item(p[0], { disciplines: ["RE", "BO"] })]);
  });

  it("lets a head coach grade in any state and a coach only while live (409 contest_not_live)", async () => {
    expect((await grade(hc, c.id, p[0], "RE")).statusCode).toBe(200);
    expect((await grade(co, c.id, p[0], "BO")).json()).toMatchObject({ status: 409, code: "contest_not_live" });
    expect((await co("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/RE`)).json()).toMatchObject({ code: "contest_not_live" });
    await hc("PATCH", `/contests/${c.id}`, { status: "live" });
    expect((await grade(co, c.id, p[0], "BO")).statusCode).toBe(200);
    await hc("PATCH", `/contests/${c.id}`, { status: "closed" });
    expect((await grade(co, c.id, p[0], "BO")).json()).toMatchObject({ code: "contest_not_live" });
    expect((await grade(hc, c.id, p[0], "BO")).statusCode).toBe(200); // corrections
    await hc("PATCH", `/contests/${c.id}`, { status: "planned" });
  });

  it("keeps the id of a stored grade (another is 409 list_stale), refuses a used id and a missing entry or discipline", async () => {
    await grade(hc, c.id, p[0], "RE"); await grade(hc, c.id, p[0], "BO");
    const id = gid.get(`${c.id}${p[0]}RE`)!, v = val("940");
    const r = await grade(hc, c.id, p[0], "RE");
    expect(r.json()).toMatchObject({ id, discipline: "RE" });
    const v2 = await grade(hc, c.id, p[0], "RE", { valueCt: v });
    expect(v2.json()).toMatchObject({ id, valueCt: v });
    expect(v2.json().updatedAt).toMatch(/Z$/);
    expect((await grade(hc, c.id, p[0], "RE", { id: randomUUID() })).json()).toMatchObject({ status: 409, code: "list_stale" });
    expect((await grade(hc, c.id, p[0], "BO", { id })).json()).toMatchObject({ status: 409, code: "list_stale" }); // BO holds a grade under its own id
    await hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/BO`);
    expect((await grade(hc, c.id, p[0], "BO", { id })).json()).toMatchObject({ status: 409, code: "id_taken" });
    expect((await grade(hc, c.id, p[0], "SR")).json()).toMatchObject({ status: 400, code: "validation" }); // in the contest, not the entry's
    expect((await grade(hc, c.id, p[0], "XX")).statusCode).toBe(400);
    expect((await grade(hc, c.id, p[1], "RE")).statusCode).toBe(404); // no entry
    expect((await grade(hc, randomUUID(), p[0], "RE")).statusCode).toBe(404);
    expect((await grade(hc, c.id, p[0], "RE", { valueCt: seal(1, "935") })).statusCode).toBe(400); // scope
    expect((await grade(hc, c.id, p[0], "RE", { valueCt: seal(2, "935", 2) })).json()).toMatchObject({ code: "key_epoch_stale" });
    expect((await grade(hc, c.id, p[0], "RE", { value: "9.35" })).statusCode).toBe(400);
    expect((await Q("SELECT b64u(value_ct) AS v FROM contest_score WHERE id = $1", [id]))[0].v).toBe(v); // nothing of the failures stored
  });

  it("clears a grade; clearing none is 204 too", async () => {
    await grade(hc, c.id, p[0], "BO");
    const before = (await hc("GET", `/contests/${c.id}`)).headers.etag;
    expect((await hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/BO`)).statusCode).toBe(204);
    const after = (await hc("GET", `/contests/${c.id}`)).headers.etag;
    expect(after).not.toBe(before);
    expect((await hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/BO`)).statusCode).toBe(204);
    expect((await hc("GET", `/contests/${c.id}`)).headers.etag).toBe(after); // nothing was written
    expect((await hc("DELETE", `/contests/${c.id}/entries/${p[0]}/scores/SR`)).statusCode).toBe(400);
    expect((await hc("DELETE", `/contests/${c.id}/entries/${p[1]}/scores/RE`)).statusCode).toBe(404);
  });
});

describe("reseal of sealed-only fields", () => {
  it("lists old-epoch ciphertexts with plain null, re-seals them and ends the old epoch", async () => {
    const c = await mkContest(), k = item(p[2]);
    await entries(c.id, [k]);
    const g = (await grade(hc, c.id, p[2], "RE")).json();
    const mine = (r: any) => r.json().items.filter((i: any) => [c.id, k.id, g.id].includes(i.rowId));
    expect(mine(await adm("GET", "/club/reseal?limit=500"))).toEqual([]); // current epoch: nothing to do
    await Q("UPDATE club_scope SET epoch = 2 WHERE scope IN (1, 2)");
    for (const sc of [1, 2]) { await wrap(sc, 1, a1.accountId); await wrap(sc, 1, null); await wrap(sc, 2, a1.accountId); await wrap(sc, 2, a2.accountId); }
    const items = mine(await adm("GET", "/club/reseal?limit=500"));
    expect(items.map((i: any) => i.field).sort()).toEqual(["contest.name", "contest_entry.category", "contest_score.value"]);
    for (const i of items) expect(i).toMatchObject({ plain: null, ct: expect.any(String) });
    const fresh: Record<string, string> = { "contest.name": seal(1, "n", 2), "contest_entry.category": seal(2, "K3", 2), "contest_score.value": seal(2, "935", 2) };
    // other rows of the club still hold epoch 1: only the three of this contest are written
    const w = await adm("PUT", "/club/reseal", { items: items.map((i: any) => ({ field: i.field, rowId: i.rowId, token: i.token, ct: fresh[i.field] })) });
    expect(w.json()).toEqual({ written: 3, skipped: 0 });
    const back = (await hc("GET", `/contests/${c.id}`)).json();
    expect(back.nameCt).toBe(fresh["contest.name"]);
    expect(back.entries[0].categoryCt).toBe(fresh["contest_entry.category"]);
    expect(back.entries[0].scores[0].valueCt).toBe(fresh["contest_score.value"]);
    expect(mine(await adm("GET", "/club/reseal?limit=500"))).toEqual([]);
    const stale = await adm("PUT", "/club/reseal", { items: [{ field: "contest.name", rowId: c.id, token: "1", ct: seal(1, "n", 1) }] });
    expect(stale.json()).toMatchObject({ code: "key_epoch_stale" });
  });
});

describe("v1", () => {
  it("never lists contests in a feature list, v2 does", async () => {
    const v1 = await as(s.app, "chc", "v1");
    expect((await Q("SELECT features FROM club"))[0].features).toContain("contests");
    expect((await v1("GET", "/me")).json().club.features).not.toContain("contests");
    expect((await v1("GET", "/me/clubs")).json()[0].club.features).not.toContain("contests");
    expect((await hc("GET", "/me")).json().club.features).toContain("contests");
  });
});

describe("no plaintext anywhere", () => {
  it("keeps contest names, categories and grades out of every column and every log line", async () => {
    const lines: string[] = [];
    const sink = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });
    const app = buildApp(s.appDb, { ...s.cfg, appEnv: "dev", logStream: sink });
    await app.ready();
    const h = await as(app, "chc", "v2");
    await Q("UPDATE club_scope SET epoch = 2 WHERE scope IN (1, 2)");
    for (const sc of [1, 2]) { await wrap(sc, 2, a1.accountId); await wrap(sc, 2, a2.accountId); }
    const NAME = "Zebrafink-Cup", CAT = "KZEBRA", GRADE = "9~875"; // known plaintexts (no hex, uuid, base64url or timestamp contains `~`), sealed before they leave the "client"
    const id = randomUUID(), pid = p[0];
    const k = { id: randomUUID(), personId: pid, categoryCt: seal(2, CAT, 2) };
    const gradeCt = seal(2, GRADE, 2); // the ciphertext actually sent with the grade
    const ok = [
      await h("POST", "/contests", { id, nameCt: seal(1, NAME, 2), date: "2026-11-03", disciplines: ["RE"], status: "live" }),
      await h("PUT", `/contests/${id}/entries`, [k]),
      await h("PUT", `/contests/${id}/entries/${pid}/scores/RE`, { id: randomUUID(), valueCt: gradeCt }),
    ];
    expect(ok.map((r) => r.statusCode)).toEqual([201, 200, 200]);
    // the same plaintexts sent the wrong way: refused, and still not stored or logged
    const bad = [
      await h("POST", `/contests?name=${NAME}`, { id: randomUUID(), name: NAME, nameCt: seal(1, NAME, 2), date: "2026-11-03", disciplines: ["RE"] }),
      await h("PUT", `/contests/${id}/entries`, [{ ...k, category: CAT }]),
      await h("PUT", `/contests/${id}/entries/${pid}/scores/RE?value=${GRADE}`, { id: randomUUID(), value: GRADE, valueCt: seal(2, GRADE, 2) }),
    ];
    expect(bad.map((r) => r.statusCode)).toEqual([400, 400, 400]);
    await app.close();
    const hex = (x: string) => Buffer.from(x).toString("hex");
    for (const t of (await Q("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'")).map((r) => r.table_name as string))
      for (const x of [NAME, CAT, GRADE]) {
        const n = (await Q(`SELECT count(*)::int AS n FROM ${t} x WHERE to_jsonb(x)::text ILIKE $1 OR to_jsonb(x)::text ILIKE $2`, [`%${x}%`, `%${hex(x)}%`]))[0].n;
        expect(n, `${t} holds ${x}`).toBe(0);
      }
    const log = lines.join("");
    expect(log).toContain("/api/v2/contests"); // the log did capture the requests
    for (const x of [NAME, CAT, GRADE]) expect(log, x).not.toContain(x);
    expect(log).not.toContain(gradeCt.slice(20, 60)); // nor the sent ciphertext
  });
});
