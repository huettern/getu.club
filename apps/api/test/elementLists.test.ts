import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, haveCatalogue, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>, marco: Awaited<ReturnType<typeof as>>, karin: Awaited<ReturnType<typeof as>>;
beforeAll(async () => {
  s = await setup();
  [lea, marco, karin] = [await as(s.app, "lea"), await as(s.app, "marco"), await as(s.app, "karin")];
});
afterAll(() => s.close());

const input = (o: object = {}) => ({ kind: "routine", name: "Boden K4", apparatus: "Bo", category: "K4", items: [{ elementId: 2, note: null }, { elementId: 16, note: "sauber" }], people: [], groups: [], ...o });
const count = async (t: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
const gymnast = async () => (await s.db.query("SELECT id FROM person WHERE 'participant' = ANY(roles) AND roles = '{participant}' LIMIT 1")).rows[0].id;
const audits = async (action: string) => (await lea("GET", "/audit?area=elements")).json().items.filter((e: any) => e.action === action);

describe.skipIf(!haveCatalogue)("access", () => {
  it("401 without a login, 403 for a non-admin on the admin writes", async () => {
    for (const [m, u] of [["GET", "/elements/123"], ["GET", "/element-lists"], ["GET", "/element-abbreviations"], ["PUT", "/element-abbreviations"]] as const)
      expect((await s.app.inject({ method: m, url: `/api/v1${u}` })).statusCode, u).toBe(401);
    expect((await marco("PUT", "/element-abbreviations", [])).statusCode).toBe(403);
  });
});

describe.skipIf(!haveCatalogue)("seed", () => {
  it("has a valid routine, a list and two hints on 123", async () => {
    const lists = (await lea("GET", "/element-lists")).json();
    expect(lists.map((l: any) => [l.kind, l.itemCount, l.people.length, l.groups.length]).sort()).toEqual([["list", 8, 0, 1], ["routine", 6, 1, 0]]);
    expect(lists.find((l: any) => l.kind === "routine").name).toMatch(/^Boden K5 – /);
    const d = (await marco("GET", "/elements/123")).json();
    expect(d.hints.map((h: any) => h.author.name)).toEqual(["Karin", "Lea"]);
    expect(d.hints.map((h: any) => h.mine)).toEqual([false, false]);
    expect(d.lists.map((l: any) => l.kind).sort()).toEqual(["list"]);
  });
});

describe.skipIf(!haveCatalogue)("element detail and hints", () => {
  it("404 for an unknown element; a withdrawn one still loads", async () => {
    expect((await lea("GET", "/elements/99999")).statusCode).toBe(404);
    expect((await lea("GET", "/elements/abc")).statusCode).toBe(400);
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = now() WHERE id = 144");
    expect((await lea("GET", "/elements/144")).json().element).toMatchObject({ id: 144, withdrawn: true });
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = NULL WHERE id = 144");
  });

  it("a coach writes, only the author edits, the author or an admin deletes (admin on others audited)", async () => {
    const mk = await marco("POST", "/elements/125/hints", { body: "**Tipp**" });
    expect(mk.statusCode).toBe(201);
    const h = mk.json();
    expect(h).toMatchObject({ elementId: 125, body: "**Tipp**", mine: true, author: { name: "Marco" } });
    expect((await marco("POST", "/elements/99999/hints", { body: "x" })).statusCode).toBe(404);
    for (const body of ["", "x".repeat(4001)]) expect((await marco("POST", "/elements/125/hints", { body })).statusCode).toBe(400);

    expect((await karin("PATCH", `/element-hints/${h.id}`, { body: "fremd" })).statusCode).toBe(403);
    expect((await lea("PATCH", `/element-hints/${h.id}`, { body: "admin" })).statusCode).toBe(403);
    expect((await marco("PATCH", `/element-hints/${h.id}`, { body: "neu" })).json()).toMatchObject({ body: "neu", mine: true });
    expect((await lea("GET", "/elements/125")).json().hints.map((x: any) => [x.body, x.mine])).toEqual([["neu", false]]);

    expect((await karin("DELETE", `/element-hints/${h.id}`)).statusCode).toBe(403);
    expect(await audits("hint.delete")).toHaveLength(0);
    expect((await lea("DELETE", `/element-hints/${h.id}`)).statusCode).toBe(204);
    expect((await audits("hint.delete"))[0].detail).toEqual({ hintId: h.id, elementId: 125, authorId: h.author.id });
    expect((await lea("DELETE", `/element-hints/${h.id}`)).statusCode).toBe(404);

    const own = (await marco("POST", "/elements/125/hints", { body: "eigen" })).json();
    expect((await marco("DELETE", `/element-hints/${own.id}`)).statusCode).toBe(204);
    expect(await audits("hint.delete")).toHaveLength(1); // the author's own delete is not audited
  });
});

describe.skipIf(!haveCatalogue)("abbreviations", () => {
  it("coach reads the defaults, coach cannot write, admin replaces, bad ones are 400, the catalogue ETag follows", async () => {
    const list = (await marco("GET", "/element-abbreviations")).json();
    expect(list).toHaveLength(19);
    expect(list[0]).toEqual({ abbr: "dr", expansion: "drehung" });
    const etag = async () => (await lea("GET", "/elements")).headers.etag;
    const before = await etag();
    expect((await marco("PUT", "/element-abbreviations", [])).statusCode).toBe(403);
    for (const bad of [[{ abbr: "sw5", expansion: "x" }], [{ abbr: "123", expansion: "x" }], [{ abbr: "Rw", expansion: "x" }], [{ abbr: "a".repeat(11), expansion: "x" }], [{ abbr: "a", expansion: "" }], [{ abbr: "a", expansion: "x" }, { abbr: "a", expansion: "y" }]])
      expect((await lea("PUT", "/element-abbreviations", bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect(await count("packet_getu_element_abbreviation")).toBe(19);
    expect((await lea("PUT", "/element-abbreviations", [{ abbr: "sw", expansion: "seitwärts" }, { abbr: "rw", expansion: "rückwärts" }])).json()).toEqual([{ abbr: "rw", expansion: "rückwärts" }, { abbr: "sw", expansion: "seitwärts" }]);
    expect(await audits("abbreviations.update")).toHaveLength(1);
    expect(await etag()).not.toBe(before);
  });
});

describe.skipIf(!haveCatalogue)("lists and routines", () => {
  it("a coach creates, reads, replaces, appends and deletes; delete leaves elements and hints alone", async () => {
    const g = await gymnast();
    const grp = (await s.db.query("SELECT id FROM training_group LIMIT 1")).rows[0].id;
    const made = await marco("POST", "/element-lists", input({ people: [g], groups: [grp] }));
    expect(made.statusCode).toBe(201);
    const l = made.json();
    expect(l).toMatchObject({ kind: "routine", apparatus: "Bo", category: "K4", updatedBy: { name: "Marco" } });
    expect(l.items.map((i: any) => [i.element.id, i.note])).toEqual([[2, null], [16, "sauber"]]);
    expect([l.people.length, l.groups.length]).toEqual([1, 1]);
    expect((await karin("GET", `/element-lists/${l.id}`)).json()).toEqual(l);
    expect((await lea("GET", "/element-lists")).json()[0]).toMatchObject({ id: l.id, itemCount: 2 }); // newest first
    expect((await lea("GET", `/elements/16`)).json().lists).toContainEqual({ id: l.id, kind: "routine", name: "Boden K4", position: 2 });
    expect(await audits("list.create")).toHaveLength(1);

    const put = await karin("PUT", `/element-lists/${l.id}`, { ...input({ name: "Neu", items: [{ elementId: 16, note: null }] }), updatedAt: l.updatedAt });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ name: "Neu", updatedBy: { name: "Karin" }, people: [], groups: [] });
    expect(put.json().items).toHaveLength(1);

    const app = await marco("POST", `/element-lists/${l.id}/items`, { elementIds: [5, 5] });
    expect(app.json().items.map((i: any) => i.element.id)).toEqual([16, 5, 5]);
    expect(app.json().updatedAt).not.toBe(put.json().updatedAt);

    const hints = await count("packet_getu_element_hint"), els = await count("packet_getu_element");
    expect((await marco("DELETE", `/element-lists/${l.id}`)).statusCode).toBe(204);
    expect((await marco("GET", `/element-lists/${l.id}`)).statusCode).toBe(404);
    expect([await count("packet_getu_element_hint"), await count("packet_getu_element")]).toEqual([hints, els]);
    expect((await audits("list.delete"))[0].detail).toEqual({ listId: l.id, kind: "routine" });
  });

  it("an old updatedAt is 409 list_stale and writes nothing", async () => {
    const l = (await marco("POST", "/element-lists", input())).json();
    expect((await karin("PUT", `/element-lists/${l.id}`, { ...input({ name: "Erste" }), updatedAt: l.updatedAt })).statusCode).toBe(200);
    const r = await marco("PUT", `/element-lists/${l.id}`, { ...input({ name: "Zweite", items: [] }), updatedAt: l.updatedAt });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: "list_stale", status: 409 });
    const now = (await lea("GET", `/element-lists/${l.id}`)).json();
    expect([now.name, now.items.length]).toEqual(["Erste", 2]);
    expect((await marco("PUT", `/element-lists/${l.id}`, input())).statusCode).toBe(400); // updatedAt is required
  });

  it("validates kind, elements, people, groups and sizes", async () => {
    const l = (await marco("POST", "/element-lists", input())).json();
    const coachId = (await lea("GET", "/me")).json().id;
    const unknownId = "00000000-0000-0000-0000-000000000000";
    const bad: object[] = [
      input({ apparatus: null }), // routine needs apparatus
      input({ kind: "list" }), // list with category
      input({ items: [{ elementId: 99999, note: null }] }),
      input({ people: [coachId] }), // not a gymnast
      input({ people: [unknownId] }),
      input({ groups: [unknownId] }),
      input({ name: "" }), input({ category: "K9" }),
      input({ items: Array.from({ length: 61 }, () => ({ elementId: 2, note: null })) }),
      input({ items: [{ elementId: 2, note: "x".repeat(201) }] }),
      input({ people: Array.from({ length: 51 }, () => unknownId) }),
    ];
    for (const b of bad) {
      expect((await marco("POST", "/element-lists", b)).statusCode, JSON.stringify(b).slice(0, 80)).toBe(400);
      expect((await marco("PUT", `/element-lists/${l.id}`, { ...b, updatedAt: l.updatedAt })).statusCode).toBe(400);
    }
    expect((await marco("POST", "/element-lists", input({ kind: "list", apparatus: null, category: null }))).statusCode).toBe(201); // gemischt
    // a withdrawn element is accepted and loads with its flag
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = now() WHERE id = 144");
    const w = await marco("POST", "/element-lists", input({ kind: "list", category: null, items: [{ elementId: 144, note: null }] }));
    expect(w.statusCode).toBe(201);
    expect((await lea("GET", `/element-lists/${w.json().id}`)).json().items[0].element).toMatchObject({ id: 144, withdrawn: true });
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = NULL WHERE id = 144");
  });

  it("appending validates the elements and the total of 60", async () => {
    const l = (await marco("POST", "/element-lists", input())).json();
    const post = (b: object) => marco("POST", `/element-lists/${l.id}/items`, b);
    expect((await post({ elementIds: [] })).statusCode).toBe(400);
    expect((await post({ elementIds: [99999] })).statusCode).toBe(400);
    expect((await post({ elementIds: Array.from({ length: 59 }, () => 2) })).statusCode).toBe(400); // 2 + 59 > 60
    expect((await post({ elementIds: Array.from({ length: 58 }, () => 2) })).statusCode).toBe(200);
    expect((await post({ elementIds: [2] })).statusCode).toBe(400);
    expect((await lea("GET", `/element-lists/${l.id}`)).json().items).toHaveLength(60);
    expect((await post({ elementIds: [2] })).json().code).toBe("validation");
    expect((await marco("POST", `/element-lists/00000000-0000-0000-0000-000000000000/items`, { elementIds: [2] })).statusCode).toBe(404);
    expect((await marco("DELETE", `/element-lists/00000000-0000-0000-0000-000000000000`)).statusCode).toBe(404);
  });
});

describe("appending again after a lost answer (v2)", () => {
  it("appends each client id once and refuses an id of another list", async () => {
    const m2 = await as(s.app, "marco", "v2"), path = "/packets/getu/element-lists";
    await s.db.query("INSERT INTO packet_getu_element (id, title, levels, groups, criteria) VALUES (90001, 'Rolle', '{}', '{}', '{}') ON CONFLICT DO NOTHING");
    const make = async () => (await m2("POST", path, input({ apparatus: "BO", items: [{ elementId: 90001, note: null }, { elementId: 90001, note: null }] }))).json();
    const [l, other] = [await make(), await make()];
    const ids = [randomUUID(), randomUUID()];
    const post = (list: string, body: object) => m2("POST", `${path}/${list}/items`, body);
    const first = (await post(l.id, { elementIds: [90001, 90001], ids })).json();
    expect(first.items.map((i: any) => i.id).slice(2)).toEqual(ids);
    const again = await post(l.id, { elementIds: [90001, 90001], ids });
    expect(again.json()).toEqual(first);
    expect((await post(other.id, { elementIds: [90001], ids: [ids[0]] })).json()).toMatchObject({ status: 409, code: "id_taken" });
    expect((await post(l.id, { elementIds: [90001, 90001], ids: [ids[0]] })).statusCode).toBe(400);
    expect((await post(l.id, { elementIds: [90001, 90001], ids: [ids[0], ids[0]] })).statusCode).toBe(400);
  });
});
