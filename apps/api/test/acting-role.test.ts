import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, as, setup } from "./helpers.js";

// ADR 0022: a session acts with a lower role, enforced by the server. lea is the seeded club admin.
let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => void (s = await setup()));
afterAll(() => s.close());
const v2 = (who: string) => as(s.app, who, "v2");
const person = async (name: string, roles: string) => { await addLogin(s.db, { username: name, roles }); return v2(name); };

describe("acting role", () => {
  it("an admin acting as a coach gets coach answers and is refused admin writes; DELETE restores the roles", async () => {
    const lea = await v2("lea");
    expect((await lea("GET", "/people")).json()[0]).toHaveProperty("email");
    const id = (await lea("GET", "/people")).json()[0].id;
    const put = await lea("PUT", "/me/acting-role", { role: "coach" });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ roles: ["coach"], actingRole: "coach" });
    expect((await lea("GET", "/me")).json()).toMatchObject({ roles: ["coach"], actingRole: "coach" });
    expect((await lea("GET", "/people")).json()[0]).not.toHaveProperty("email");
    expect((await lea("PATCH", `/people/${id}`, { loginLocked: false })).statusCode).toBe(403);
    expect((await lea("PUT", "/me/acting-role", { role: "head_coach" })).json()).toMatchObject({ roles: ["head_coach"], actingRole: "head_coach" }); // straight to another lower role
    const del = await lea("DELETE", "/me/acting-role");
    expect(del.json()).toMatchObject({ roles: expect.arrayContaining(["club_admin"]), actingRole: null });
    expect((await lea("DELETE", "/me/acting-role")).statusCode).toBe(200); // idempotent
    expect((await lea("GET", "/people")).json()[0]).toHaveProperty("email");
  });

  it("never raises: the same role or a higher one is 403, other values 400", async () => {
    const hc = await person("hc", "{head_coach}");
    expect((await hc("PUT", "/me/acting-role", { role: "head_coach" })).statusCode).toBe(403);
    expect((await hc("PUT", "/me/acting-role", { role: "coach" })).statusCode).toBe(200);
    const c = await person("co", "{coach}");
    expect((await c("PUT", "/me/acting-role", { role: "coach" })).statusCode).toBe(403);
    expect((await c("PUT", "/me/acting-role", { role: "head_coach" })).statusCode).toBe(403);
    expect((await c("PUT", "/me/acting-role", { role: "club_admin" })).statusCode).toBe(400);
    expect((await c("PUT", "/me/acting-role", { role: "js_coach" })).statusCode).toBe(403);
    expect((await hc("PUT", "/me/acting-role", { role: "js_coach" })).statusCode).toBe(403);
  });

  it("a club admin without js_coach can act as J+S-Coach, until demoted", async () => {
    const a = await person("jsn", "{club_admin}");
    expect((await a("GET", "/js/courses")).statusCode).toBe(403);
    expect((await a("PUT", "/me/acting-role", { role: "js_coach" })).json()).toMatchObject({ roles: ["coach", "js_coach"], actingRole: "js_coach" });
    expect((await a("GET", "/js/courses")).statusCode).toBe(200);
    await s.db.query("UPDATE person SET roles = '{head_coach}' WHERE account_id = (SELECT id FROM account WHERE username = 'jsn')");
    expect((await a("GET", "/me")).json()).toMatchObject({ roles: ["head_coach"], actingRole: null });
  });

  it("a person demoted while acting keeps no raise: the value is ignored", async () => {
    const d = await person("dem", "{club_admin}");
    await d("PUT", "/me/acting-role", { role: "head_coach" });
    await s.db.query("UPDATE person SET roles = '{coach}' WHERE account_id = (SELECT id FROM account WHERE username = 'dem')");
    expect((await d("GET", "/me")).json()).toMatchObject({ roles: ["coach"], actingRole: null });
  });

  it("js_coach is dropped while acting", async () => {
    const j = await person("jsa", "{club_admin,js_coach}");
    expect((await j("GET", "/js/courses")).statusCode).toBe(200);
    await j("PUT", "/me/acting-role", { role: "coach" });
    expect((await j("GET", "/js/courses")).statusCode).toBe(403);
    await j("DELETE", "/me/acting-role");
    expect((await j("GET", "/js/courses")).statusCode).toBe(200);
  });

  it("belongs to one session; PUT /me/club clears it", async () => {
    const one = await v2("lea");
    const two = await v2("lea");
    await one("PUT", "/me/acting-role", { role: "coach" });
    expect((await two("GET", "/me")).json()).toMatchObject({ roles: expect.arrayContaining(["club_admin"]), actingRole: null });
    expect((await one("PUT", "/me/club", { clubId: s.clubId })).json()).toMatchObject({ roles: expect.arrayContaining(["club_admin"]), actingRole: null });
    expect((await one("GET", "/me")).json().actingRole).toBeNull();
  });

  it("v1 has no route and no field", async () => {
    const lea = await as(s.app, "lea");
    expect((await lea("PUT", "/me/acting-role", { role: "coach" })).statusCode).toBe(404);
    expect((await lea("GET", "/me")).json()).not.toHaveProperty("actingRole");
  });
});
