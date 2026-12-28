import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, joinGroup, keepData, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>, marco: Awaited<ReturnType<typeof as>>;
const group = async (name: string) => (await s.db.query("SELECT id FROM training_group WHERE name = $1", [name])).rows[0].id;
const rowsOf = async (id: string) => (await s.db.query("SELECT count(*)::int AS n FROM participation WHERE person_id = $1", [id])).rows[0].n;
const audits = async (action: string) => (await s.db.query("SELECT detail FROM audit_log WHERE action = $1 ORDER BY id", [action])).rows.map((r) => r.detail);
beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea");
  marco = await as(s.app, "marco");
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("gymnasts", () => {
  it("lists active gymnasts by name, filtered by group; coaches read, writes need head coach", async () => {
    const all = (await marco("GET", "/gymnasts")).json();
    expect(all).toHaveLength(49);
    expect(all.map((g: any) => g.name)).toEqual([...all.map((g: any) => g.name)].sort((a, b) => a.localeCompare(b, "de")));
    const tu2 = (await marco("GET", `/gymnasts?groupId=${await group("Tu 2")}`)).json();
    expect(tu2.map((g: any) => g.name)).toEqual(["Andreas", "Beat", "Gabriel", "Marcel", "Nils", "Simon"]);
    expect(tu2[0]).toMatchObject({ roles: ["gymnast"], archived: false, hasLogin: false });
    expect((await marco("POST", "/gymnasts", { name: "X", groupId: await group("Tu 2") })).statusCode).toBe(403);
    expect((await marco("PATCH", `/gymnasts/${tu2[0].id}`, { groupId: tu2[0].groupId, archived: true })).statusCode).toBe(403);
  });

  it("creates a new gymnast with the section of the group's training, and an audit row", async () => {
    const ti = (await lea("POST", "/gymnasts", { name: "Neu Ti", groupId: await group("Ti 4") })).json();
    const tu = (await lea("POST", "/gymnasts", { name: "Neu Tu", groupId: await group("Tu 2") })).json();
    expect(ti).toMatchObject({ name: "Neu", roles: ["gymnast"], groupId: await group("Ti 4"), hasLogin: false });
    const sec = async (id: string) => (await s.db.query("SELECT section FROM person WHERE id = $1", [id])).rows[0].section;
    expect([await sec(ti.id), await sec(tu.id)]).toEqual(["Ti", "Tu"]);
    expect([await rowsOf(ti.id), await rowsOf(tu.id)]).toEqual([1, 1]);
    expect(await audits("gymnast.create")).toEqual([{ personId: ti.id, groupId: await group("Ti 4") }, { personId: tu.id, groupId: await group("Tu 2") }]);
  });

  it("gives an existing person the role and group, once", async () => {
    const people = (await lea("GET", "/people")).json();
    const luca = people.find((p: any) => p.name === "Luca");
    expect(luca.gymnastGroupId).toBeNull();
    const g = (await lea("POST", "/gymnasts", { personId: luca.id, groupId: await group("Tu 3") })).json();
    expect(g).toMatchObject({ id: luca.id, roles: ["coach", "gymnast"], groupId: await group("Tu 3") });
    expect((await lea("POST", "/gymnasts", { personId: luca.id, groupId: await group("Tu 3") })).statusCode).toBe(400);
    expect((await lea("GET", "/people")).json().find((p: any) => p.id === luca.id).gymnastGroupId).toBe(await group("Tu 3"));
  });

  it("a person who lost the role and is added again has exactly one group", async () => {
    const luca = (await lea("GET", "/people")).json().find((p: any) => p.name === "Luca");
    await joinGroup(s.db, luca.id, await group("Tu 3")); // its own state: Luca may or may not be a gymnast already
    expect((await lea("PATCH", `/people/${luca.id}`, { roles: ["coach"] })).json().roles).toEqual(["coach"]);
    expect(await rowsOf(luca.id)).toBe(1); // the row stays until the role comes back
    expect((await lea("POST", "/gymnasts", { personId: luca.id, groupId: await group("Tu 3") })).json()).toMatchObject({ roles: ["coach", "gymnast"], groupId: await group("Tu 3") });
    expect(await rowsOf(luca.id)).toBe(1);
  });

  it("rejects bad creates: both or neither of name/personId, unknown or archived group, unknown person", async () => {
    const gid = await group("Tu 1");
    const me = (await lea("GET", "/people")).json().find((p: any) => p.name === "Lea").id;
    for (const body of [{ groupId: gid }, { name: "A", personId: me, groupId: gid }, { name: "A", groupId: "00000000-0000-4000-8000-000000000000" }, { personId: "00000000-0000-4000-8000-000000000000", groupId: gid }, { name: "", groupId: gid }])
      expect((await lea("POST", "/gymnasts", body)).statusCode, JSON.stringify(body)).toBe(400);
    await s.db.query("UPDATE training_group SET archived = true WHERE name = 'Ti 3'");
    expect((await lea("POST", "/gymnasts", { name: "A", groupId: await group("Ti 3") })).statusCode).toBe(400);
    await s.db.query("UPDATE training_group SET archived = false WHERE name = 'Ti 3'");
  });

  it("moves, renames, archives and restores; groupCount follows; audit rows", async () => {
    const count = async (name: string) => (await lea("GET", "/groups")).json().find((g: any) => g.name === name).gymnastCount;
    expect([await count("Tu 1"), await count("Tu 2")]).toEqual([8, 6]); // 7 + Max; 5 + Nils
    const noe = (await lea("GET", `/gymnasts?groupId=${await group("Tu 1")}`)).json().find((g: any) => g.name === "Noel");
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: await group("Tu 2") })).json().groupId).toBe(await group("Tu 2"));
    expect([await count("Tu 1"), await count("Tu 2")]).toEqual([7, 7]);
    expect(await rowsOf(noe.id)).toBe(1);
    expect(await audits("gymnast.move")).toEqual([{ personId: noe.id, from: await group("Tu 1"), to: await group("Tu 2") }]);
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: await group("Tu 2"), name: "Noe" })).json().name).toBe("Noe");

    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: await group("Tu 2"), archived: true })).json().archived).toBe(true);
    expect(await count("Tu 2")).toBe(6);
    expect((await lea("GET", "/gymnasts")).json().some((g: any) => g.id === noe.id)).toBe(false);
    expect((await lea("GET", "/gymnasts?archived=true")).json().find((g: any) => g.id === noe.id).archived).toBe(true);
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: await group("Tu 2"), archived: false })).json().archived).toBe(false);
    expect(await audits("gymnast.archive")).toEqual([{ personId: noe.id, archived: true }, { personId: noe.id, archived: false }]);
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: await group("Ti 3") })).statusCode).toBe(200);
    s.db.query("UPDATE training_group SET archived = true WHERE name = 'Ti 1'");
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(400);
  });

  it("groupId null: refused for a pure gymnast, removes the role from a person with another role", async () => {
    const noe = (await lea("GET", "/gymnasts")).json().find((g: any) => g.name === "Noel");
    expect((await lea("PATCH", `/gymnasts/${noe.id}`, { groupId: null })).statusCode).toBe(400);
    const urs = (await lea("GET", "/gymnasts")).json().find((g: any) => g.name === "Urs");
    expect(urs.roles).toEqual(["coach", "gymnast"]);
    const r = (await lea("PATCH", `/gymnasts/${urs.id}`, { groupId: null })).json();
    expect(r).toMatchObject({ roles: ["coach"], groupId: null });
    expect((await lea("PATCH", `/gymnasts/${urs.id}`, { groupId: null, archived: true })).statusCode).toBe(404); // no longer a gymnast
    expect((await lea("PATCH", "/gymnasts/00000000-0000-4000-8000-000000000000", { groupId: null, archived: true })).statusCode).toBe(404);
  });
});
