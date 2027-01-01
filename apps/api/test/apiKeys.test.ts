import { Writable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { FEATURE_OF_V2, keyArea } from "../src/features.js";
import { newToken, sha256 } from "../src/password.js";
import { addInvite, addLogin, as, devAuthKey, giveEmail, keepData, login, setup, ymd } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let app: ReturnType<typeof buildApp>; // the same database with the request log in `lines`
let lines = "";
let lea: Awaited<ReturnType<typeof as>>;
let leaId: string;

beforeAll(async () => {
  s = await setup();
  app = buildApp(s.appDb, { ...s.cfg, logStream: new Writable({ write: (c, _e, done) => { lines += c; done(); } }) } as typeof s.cfg);
  await app.ready();
  await s.db.query("UPDATE person SET roles = array_append(roles, 'js_coach') WHERE id = (SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'lea')");
  leaId = (await s.db.query("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'lea'")).rows[0].id;
});
beforeEach(keepData(() => s.db));
beforeEach(async () => void (lea = await as(app, "lea", "v2")));
afterAll(async () => {
  await app.close();
  await s.close();
});

type Method = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (token: string, method: Method, url: string, payload?: object, cookies: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v2${url}`, headers: { authorization: `Bearer ${token}` }, cookies, payload });
const create = async (scopes: string[], who = lea) => {
  const r = await who("POST", "/me/api-keys", { name: " Skript ", scopes, validDays: 30 });
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { token: string; key: { id: string; name: string } };
};
const code = (r: { statusCode: number; json: () => any }) => [r.statusCode, r.json().code];
const logged = async () => (await s.db.query("SELECT person_id, action, detail FROM audit_log ORDER BY id")).rows;

it("opens exactly these routes to keys", () => {
  const open: Record<string, string[]> = {};
  for (const route of Object.keys(FEATURE_OF_V2)) {
    const a = keyArea(route);
    if (a) (open[a] ??= []).push(route);
  }
  const E = "/packets/getu/element";
  expect(Object.fromEntries(Object.entries(open).map(([a, r]) => [a, r.sort()]))).toEqual({
    people: ["GET /head-coaches", "GET /participants", "GET /people", "PATCH /participants/{id}", "PATCH /people/{id}", "POST /participants", "POST /people"],
    structure: ["DELETE /training-times/{id}", "GET /facilities", "GET /groups", "GET /packets/getu/groups", "GET /trainings", "PATCH /facilities/{id}", "PATCH /groups/{id}", "PATCH /training-times/{id}", "PATCH /trainings/{id}", "POST /facilities", "POST /trainings", "POST /trainings/{id}/groups", "POST /trainings/{id}/times", "PUT /groups/{id}/regular-coaches", "PUT /packets/getu/groups/{id}"],
    trainingsplan: ["DELETE /calendar/feeds/{id}", "DELETE /calendar/{id}", "DELETE /coach-slots/{id}", "DELETE /participants/{id}/absences", "GET /calendar", "GET /calendar/affected", "GET /calendar/feeds", "GET /coach-slots", "GET /plan", "PATCH /calendar/feeds/{id}", "PATCH /calendar/{id}", "PATCH /group-sessions/{id}", "PATCH /sessions/{id}", "POST /calendar", "POST /calendar/feeds", "POST /calendar/feeds/{id}/sync", "POST /coach-slots/{id}/claim", "POST /coach-slots/{id}/release", "POST /group-sessions/{id}/slots", "POST /plan/generate", "POST /plan/preview", "POST /sessions", "PUT /coach-slots/{id}/assignee", "PUT /coach-slots/{id}/until", "PUT /participants/{id}/absences"],
    attendance: ["GET /attendance", "GET /attendance/calendar", "PUT /attendance/{date}"],
    js: ["DELETE /js/courses/{id}/functions/{personId}", "GET /attendance/export", "GET /attendance/export/check", "GET /attendance/period", "GET /js/course-people", "GET /js/courses", "GET /js/courses/{id}/export", "GET /js/courses/{id}/export.csv", "GET /js/courses/{id}/people", "PATCH /js/courses/{id}", "POST /js/courses", "POST /js/people/numbers", "POST /people/js-numbers/import", "PUT /js/courses/{id}/functions/{personId}", "PUT /js/people/{id}/number"],
    pay: ["GET /pay", "GET /pay.csv", "GET /pay/leaders", "GET /pay/rates", "GET /pay/{personId}", "PUT /pay/rates"],
    elements: [`DELETE ${E}-hints/{id}`, `GET ${E}-abbreviations`, `GET ${E}-imports`, `GET ${E}s`, `GET ${E}s/pictograms/{sha256}`, `GET ${E}s/{id}`, `PATCH ${E}-hints/{id}`, `POST ${E}s/import`, `POST ${E}s/import/preview`, `POST ${E}s/{id}/hints`, `PUT ${E}-abbreviations`],
    lists: [`DELETE ${E}-lists/{id}`, `GET ${E}-lists`, `GET ${E}-lists/{id}`, `POST ${E}-lists`, `POST ${E}-lists/{id}/items`, `PUT ${E}-lists/{id}`],
  });
});

describe("a key", () => {
  it("is shown once, listed with its last use and reaches only its scopes", async () => {
    const { token, key } = await create(["people:read", "structure:write"]);
    expect(token).toMatch(/^gtk_[\w-]{43}$/);
    expect(key.name).toBe("Skript");
    expect((await s.db.query("SELECT token_hash FROM login_session WHERE key_id = $1", [key.id])).rows[0].token_hash).toBe(`api:${sha256(token)}`);
    expect((await lea("GET", "/me/api-keys")).json()).toMatchObject([{ id: key.id, lastUsedAt: null }]);
    expect((await call(token, "GET", "/people")).statusCode).toBe(200);
    expect((await call(token, "HEAD", "/people")).statusCode).toBe(200);
    expect(code(await call(token, "POST", "/people", { firstName: "Nia", lastName: "Neu", roles: ["coach"] }))).toEqual([403, "forbidden"]);
    expect((await call(token, "GET", "/trainings")).statusCode).toBe(200); // write reads too
    for (const [m, u] of [["GET", "/me"], ["GET", "/me/api-keys"], ["GET", "/settings"], ["GET", "/audit"], ["GET", "/join-links"], ["DELETE", "/auth/session"], ["DELETE", "/auth/sessions"], ["GET", "/admin/status"], ["GET", "/pay/rates"]] as const)
      expect(code(await call(token, m, u)), u).toEqual([403, "forbidden"]);
    const list = (await lea("GET", "/me/api-keys")).json();
    expect(list[0].lastUsedAt).not.toBeNull();
    expect(JSON.stringify(list)).not.toContain(token);
    expect(lines).toContain("/api/v2/people");
    expect(lines).not.toContain(token);
  });

  it("is never a cookie, never falls back to one, expires and has no v1", async () => {
    const { token } = await create(["people:read"]);
    expect(code(await app.inject({ method: "GET", url: "/api/v2/people", cookies: { getu_session: token } }))).toEqual([401, "unauthenticated"]);
    const { cookie } = await login(app, "lea");
    for (const bad of ["gtk_wrong", "", cookie.getu_session!]) expect(code(await call(bad, "GET", "/people", undefined, cookie))).toEqual([401, "unauthenticated"]);
    expect((await app.inject({ method: "GET", url: "/api/v2/people", headers: { authorization: "Basic eDp5" }, cookies: cookie })).statusCode).toBe(200);
    expect(code(await app.inject({ method: "GET", url: "/api/v1/people", headers: { authorization: `Bearer ${token}` } }))).toEqual([403, "forbidden"]);
    const sessions = async () => (await lea("GET", "/admin/status")).json().sessions;
    const before = await sessions();
    await create(["people:read"]);
    expect(await sessions()).toBe(before);
    await s.db.query("UPDATE login_session SET expires_at = now() - interval '1 second' WHERE key_id IS NOT NULL");
    expect(code(await call(token, "GET", "/people"))).toEqual([401, "unauthenticated"]);
    expect((await lea("GET", "/me/api-keys")).json()).toHaveLength(2); // listed until deleted
  });

  it("ends with a password reset, a login lock and the removal from the club", async () => {
    for (const end of ["reset", "lock", "remove"]) {
      const p = await addLogin(s.db, { name: `P ${end}`, username: `p-${end}`, email: `p-${end}@getu.test`, verified: true });
      const token = `gtk_${newToken()}`;
      await s.db.query("INSERT INTO login_session (token_hash, account_id, club_id, expires_at, key_id, key_name, key_scopes, key_created_at) VALUES ($1, $2, $3, now() + interval '1 day', gen_random_uuid(), 'k', '{people:read}', now())", [`api:${sha256(token)}`, p.accountId, s.clubId]);
      expect((await call(token, "GET", "/people")).statusCode, end).toBe(200);
      if (end === "reset") {
        await addInvite(s.db, sha256("r"), p.id, "reset", null);
        const password = { salt: Buffer.alloc(16, 1).toString("base64url"), opsLimit: 3, memLimit: 67108864, authKey: await devAuthKey() };
        const r = await app.inject({ method: "POST", url: "/api/v2/auth/invites/r", payload: { password } });
        expect(r.statusCode, r.body).toBe(200);
      } else if (end === "lock") expect((await lea("PATCH", `/people/${p.id}`, { loginLocked: true })).statusCode).toBe(200);
      else expect((await lea("DELETE", `/people/${p.id}`)).statusCode).toBe(204);
      expect(code(await call(token, "GET", "/people")), end).toEqual([401, "unauthenticated"]);
    }
  });

  it("is not made or deleted while acting", async () => {
    const { key } = await create(["people:read"]);
    expect((await lea("PUT", "/me/acting-role", { role: "coach" })).statusCode).toBe(200);
    expect(code(await lea("POST", "/me/api-keys", { name: "x", scopes: ["people:read"], validDays: 1 }))).toEqual([403, "forbidden"]);
    expect(code(await lea("DELETE", `/me/api-keys/${key.id}`))).toEqual([403, "forbidden"]);
  });

  it("refuses a bad name, scope or validity", async () => {
    for (const body of [{ name: " ", scopes: ["people:read"], validDays: 1 }, { name: "x", scopes: [], validDays: 1 }, { name: "x", scopes: ["contests:read"], validDays: 1 }, { name: "x", scopes: ["people:read"], validDays: 366 }])
      expect((await lea("POST", "/me/api-keys", body)).statusCode, JSON.stringify(body)).toBe(400);
  });

  it("cannot give, take or lock a login", async () => {
    const { token } = await create(["people:write"]);
    const person = (roles: string[]) => call(token, "POST", "/people", { firstName: "Nia", lastName: "Neu", roles });
    for (const roles of [["head_coach"], ["club_admin"], ["coach", "js_coach"]]) expect(code(await person(roles)), roles.join()).toEqual([403, "forbidden"]);
    const r = await person(["coach"]);
    expect(r.statusCode, r.body).toBe(201);
    const id = r.json().id;
    for (const body of [{ roles: ["coach"] }, { email: "n@getu.test" }, { loginLocked: false }]) expect(code(await call(token, "PATCH", `/people/${id}`, body)), JSON.stringify(body)).toEqual([403, "forbidden"]);
    expect((await call(token, "PATCH", `/people/${id}`, { firstName: "Noa" })).statusCode).toBe(200);
    for (const [m, u] of [["DELETE", `/people/${id}`], ["POST", `/people/${id}/invite`]] as const) expect(code(await call(token, m, u)), u).toEqual([403, "forbidden"]);
  });

  it("sees J+S numbers only with the js scope", async () => {
    await s.db.query("UPDATE person SET js_number = '1234567' WHERE id = $1", [leaId]);
    const number = async (token: string) => (await call(token, "GET", "/people")).json().find((p: any) => p.id === leaId).jsNumber;
    expect(await number((await create(["people:read"])).token)).toBeNull();
    expect(await number((await create(["people:read", "js:read"])).token)).toBe("1234567");
    const readOnlyJs = (await create(["people:write", "js:read"])).token;
    expect(code(await call(readOnlyJs, "PATCH", `/people/${leaId}`, { jsNumber: "7654321" }))).toEqual([403, "forbidden"]);
    expect(code(await call((await create(["people:read"])).token, "GET", "/js/courses"))).toEqual([403, "forbidden"]);
  });

  it("is listed and deleted only by its owner in its club", async () => {
    const { key } = await create(["people:read"]);
    const marco = await as(app, "marco", "v2");
    expect((await marco("GET", "/me/api-keys")).json()).toEqual([]);
    expect(code(await marco("DELETE", `/me/api-keys/${key.id}`))).toEqual([404, "not_found"]);
    const b = (await s.db.query("INSERT INTO club (slug, name) VALUES ('b-keys', 'TV Zweitdorf') RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) SELECT $1, 'Lea B', account_id, '{coach}', 'Tu' FROM person WHERE id = $2", [b, leaId]);
    expect((await lea("PUT", "/me/club", { clubId: b })).statusCode).toBe(200);
    expect((await lea("GET", "/me/api-keys")).json()).toEqual([]);
    expect(code(await lea("DELETE", `/me/api-keys/${key.id}`))).toEqual([404, "not_found"]);
    expect((await lea("PUT", "/me/club", { clubId: s.clubId })).statusCode).toBe(200);
    expect((await lea("DELETE", `/me/api-keys/${key.id}`)).statusCode).toBe(204);
  });

  it("leaves a log line for every change, with its id", async () => {
    await giveEmail(s.db, (await s.db.query("INSERT INTO person (name, roles, section) VALUES ('Ohne', '{coach}', 'Tu') RETURNING id")).rows[0].id, "ohne@getu.test");
    const { token, key } = await create(["structure:write", "attendance:write"]);
    const before = (await logged()).length;
    expect((await call(token, "POST", "/facilities", { name: "Halle K" })).statusCode).toBe(201);
    const r = await call(token, "PUT", `/attendance/${ymd(0)}`, { kind: "Training", durationMin: null, drivers: [], groups: [] });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await logged()).slice(before)).toMatchObject([
      { person_id: leaId, action: "hall.create", detail: { apiKeyId: key.id } },
      { person_id: leaId, action: "api_key.write", detail: { apiKeyId: key.id, method: "PUT", route: "/attendance/:date", params: { date: ymd(0) } } },
    ]);
    expect((await logged()).slice(before)).toHaveLength(2);
    expect((await lea("DELETE", `/me/api-keys/${key.id}`)).statusCode).toBe(204);
    const all = await logged();
    expect(all.filter((l) => l.action.startsWith("api_key.")).map((l) => [l.action, l.detail.apiKeyId])).toEqual([["api_key.create", key.id], ["api_key.write", key.id], ["api_key.delete", key.id]]);
    expect(JSON.stringify(all)).not.toContain("Skript");
  });
});
