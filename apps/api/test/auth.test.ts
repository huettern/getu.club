import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { passwordProblem, sha256 } from "../src/password.js";
import { addInvite, addLogin, as, giveEmail, login, loginV1, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

describe("login", () => {
  it("logs in, sets an HttpOnly cookie, /me works, logout ends the session", async () => {
    const { res, cookie } = await loginV1(s.app, s.db, "marco");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: "Marco", username: "marco", roles: ["coach"], section: "Tu" });
    const c = res.cookies.find((c) => c.name === "getu_session")!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect(c.secure).toBeFalsy();
    const me = await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie });
    expect(me.json().username).toBe("marco");
    expect((await s.app.inject({ method: "DELETE", url: "/api/v1/auth/session", cookies: cookie })).statusCode).toBe(204);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
  });

  it("only stores the token hash", async () => {
    const { cookie } = await login(s.app, "marco");
    const { rows } = await s.db.query("SELECT 1 FROM login_session WHERE token_hash = $1", [cookie.getu_session]);
    expect(rows).toHaveLength(0);
  });

  it("rejects wrong password, unknown user, gymnast, and bad bodies", async () => {
    for (const [u, p] of [["marco", "nope"], ["nobody", "getu-dev"], ["max", "getu-dev"]]) {
      const r = await s.app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: u, password: p } });
      expect(r.statusCode).toBe(401);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ status: 401, code: "invalid_credentials" });
    }
    const bad = await s.app.inject({ method: "POST", url: "/api/v1/auth/session", payload: { login: "marco@getu.test" } });
    expect(bad.json()).toMatchObject({ status: 400, code: "validation" });
  });

  it("healthz is public", async () => {
    const r = await s.app.inject({ method: "GET", url: "/api/v1/healthz" });
    expect(r.json()).toMatchObject({ status: "ok", env: "test" });
  });
});

describe("roles", () => {
  it("requires login, then the right role", async () => {
    const anon = await s.app.inject({ method: "GET", url: "/api/v1/people" });
    expect(anon.json()).toMatchObject({ status: 401, code: "unauthenticated" });

    const marco = await as(s.app, "marco");
    expect((await marco("GET", "/people")).statusCode).toBe(200);
    const x = (await marco("GET", "/plan?from=2026-11-13&to=2026-11-13")).json()[0].sessions[1];
    const t = x.groups[0];
    expect((await marco("PATCH", `/sessions/${x.id}`, { hallId: "00000000-0000-0000-0000-000000000000" })).json().code).toBe("forbidden");
    expect((await marco("POST", `/group-sessions/${t.id}/slots`)).statusCode).toBe(403);
    const people = (await marco("GET", "/people")).json();
    expect((await marco("POST", `/people/${people[0].id}/invite`)).statusCode).toBe(403);
    expect((await marco("PUT", `/coach-slots/${t.slots[0].id}/assignee`, { personId: null })).statusCode).toBe(403);
    expect((await marco("DELETE", `/coach-slots/${t.slots[0].id}`)).statusCode).toBe(403);
    const id = people[0].id;
    for (const [m, u, b] of [["POST", "/people", { name: "X", roles: ["coach"] }], ["PATCH", `/people/${id}`, { name: "X" }], ["DELETE", `/people/${id}`], ["DELETE", `/people/${id}/invite`]] as const)
      expect((await marco(m, u, b)).statusCode, `${m} ${u}`).toBe(403);
    expect(Object.keys((await marco("GET", "/people")).json()[0]).sort()).toEqual(["coachFunction", "gymnastGroupId", "hasLogin", "id", "jsNumber", "name", "roles", "section"]);
  });

  it("head_coach gets 403 on the admin-only endpoints and the plain people list", async () => {
    await addLogin(s.db, { name: "Hanna", username: "hanna", roles: "{coach,head_coach}" });
    const hanna = await as(s.app, "hanna");
    const id = (await hanna("GET", "/people")).json()[0].id;
    expect((await hanna("POST", `/people/${id}/invite`)).statusCode).toBe(403);
    for (const [m, u, b] of [["POST", "/people", { name: "X", roles: ["coach"] }], ["PATCH", `/people/${id}`, { name: "X" }], ["DELETE", `/people/${id}`], ["DELETE", `/people/${id}/invite`]] as const)
      expect((await hanna(m, u, b)).statusCode, `${m} ${u}`).toBe(403);
    expect((await hanna("GET", "/people")).json()[0]).not.toHaveProperty("loginState");
  });
});

describe("invites", () => {
  it("admin invites, person sets a password once, reuse and old invites fail", async () => {
    const lea = await as(s.app, "lea");
    const max = (await lea("GET", "/people")).json().find((p: any) => p.name === "Max");
    expect(max.hasLogin).toBe(false);

    await giveEmail(s.db, max.id, "max@getu.test");
    const first = (await lea("POST", `/people/${max.id}/invite`)).json();
    const second = (await lea("POST", `/people/${max.id}/invite`)).json();
    const tok = (u: string) => u.split("/").pop();
    expect(second.url).toMatch(/^http:\/\/localhost:8080\/einladung\/.+/);
    const get = (t: string) => s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` });
    const post = (t: string, payload: object) => s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload });

    expect((await get(tok(first.url)!)).json()).toMatchObject({ code: "invite_invalid" }); // voided by the newer one
    expect((await get(tok(second.url)!)).json()).toMatchObject({ name: "Max", email: "max@getu.test", purpose: "invite", passwordMinLength: 10 });
    expect((await post(tok(second.url)!, { password: "short" })).json().code).toBe("validation");
    const ok = await post(tok(second.url)!, { password: "longenough-pw" });
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies).toHaveLength(0); // a gymnast gets no session

    expect((await post(tok(second.url)!, { password: "longenough-pw" })).json().code).toBe("invite_invalid");
    expect((await get(tok(second.url)!)).statusCode).toBe(404);
    // max is a gymnast: the account exists but may not log in in the demonstrator
    expect((await login(s.app, "max@getu.test", "longenough-pw")).res.statusCode).toBe(401);
  });

  it("a coach can set a password through an invite and then log in; expired invites fail", async () => {
    const lea = await as(s.app, "lea");
    const marco = (await lea("GET", "/people")).json().find((p: any) => p.name === "Marco");
    const url = (await lea("POST", `/people/${marco.id}/invite`)).json().url as string;
    const t = url.split("/").pop();
    expect((await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` })).json()).toMatchObject({ name: "Marco", email: "marco@getu.test", passwordMinLength: 10 });
    expect((await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: { username: "x", password: "longenough-pw" } })).json().code).toBe("validation"); // the old username field is gone
    expect((await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: {} })).json().code).toBe("validation") // password required;
    const acc = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: { password: "new-password-1" } });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toMatchObject({ email: "marco@getu.test", emailVerified: true });
    expect(acc.cookies.find((c) => c.name === "getu_session")).toBeTruthy();
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: { getu_session: acc.cookies[0].value } })).statusCode).toBe(200);
    expect((await login(s.app, "marco@getu.test", "new-password-1")).res.statusCode).toBe(200);
    expect((await login(s.app, "marco@getu.test")).res.statusCode).toBe(401);

    const url2 = (await lea("POST", `/people/${marco.id}/invite`)).json().url as string;
    await s.db.query("UPDATE invite SET expires_at = now() - interval '1 second'");
    expect((await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${url2.split("/").pop()}` })).statusCode).toBe(404);
  });
});

describe("people and logins", () => {
  const find = async (lea: Awaited<ReturnType<typeof as>>, name: string) => (await lea("GET", "/people")).json().find((p: any) => p.name === name);

  it("creates, edits, reports login states and locks", async () => {
    const lea = await as(s.app, "lea");
    const c = await lea("POST", "/people", { name: "Neu Person", roles: ["coach"], email: "Neu@GeTu.test" });
    expect(c.statusCode).toBe(201);
    const p = c.json();
    expect(p).toMatchObject({ name: "Neu", email: "neu@getu.test", emailState: "suggested", loginState: "none", inviteExpiresAt: null, lastLoginAt: null, roles: ["coach"] });
    expect(p).not.toHaveProperty("accountId"); // v1
    const v2 = await as(s.app, "lea", "v2");
    const acc = (await s.db.query("SELECT account_id FROM person WHERE id = $1", [p.id])).rows[0].account_id;
    expect((await v2("GET", "/people")).json().find((x: any) => x.id === p.id).accountId).toBe(acc);
    expect((await v2("PATCH", `/people/${p.id}`, { roles: ["coach"] })).json().accountId).toBe(acc);
    expect((await v2("POST", "/people", { firstName: "Ohne", lastName: "Konto", roles: ["coach"] })).json().accountId).toBeNull();
    expect((await (await as(s.app, "marco", "v2"))("GET", "/people")).json()[0]).not.toHaveProperty("accountId");
    expect((await lea("POST", "/people", { name: "Dup", roles: ["coach"], email: " NEU@getu.test " })).json().code).toBe("email_taken");

    const inv = (await lea("POST", `/people/${p.id}/invite`)).json();
    expect((await find(lea, "Neu")).loginState).toBe("invited");
    expect((await find(lea, "Neu")).inviteExpiresAt).toBe(inv.expiresAt);
    expect((await lea("DELETE", `/people/${p.id}/invite`)).statusCode).toBe(204);
    expect((await find(lea, "Neu")).loginState).toBe("none");
    expect((await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${inv.url.split("/").pop()}` })).statusCode).toBe(404);

    const inv2 = (await lea("POST", `/people/${p.id}/invite`)).json();
    await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${inv2.url.split("/").pop()}`, payload: { password: "longenough-pw" } });
    const after = await find(lea, "Neu");
    expect(after.loginState).toBe("active");
    expect(after.lastLoginAt).toBeTruthy();

    const ren = await lea("PATCH", `/people/${p.id}`, { name: "Neu P", roles: ["coach", "head_coach"] });
    expect(ren.json()).toMatchObject({ name: "Neu", roles: ["coach", "head_coach"] });
    expect((await lea("PATCH", `/people/${p.id}`, { email: "Urs@getu.test" })).json().code).toBe("email_taken");

    // lock: sessions go, login answers like wrong credentials, unlock restores
    const { cookie } = await login(s.app, "neu@getu.test", "longenough-pw");
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(200);
    expect((await lea("PATCH", `/people/${p.id}`, { loginLocked: true })).json().loginState).toBe("locked");
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    const denied = (await login(s.app, "neu@getu.test", "longenough-pw")).res;
    expect([denied.statusCode, denied.json().code]).toEqual([401, "invalid_credentials"]);
    expect((await lea("PATCH", `/people/${p.id}`, { loginLocked: false })).json().loginState).toBe("active");
    expect((await login(s.app, "neu@getu.test", "longenough-pw")).res.statusCode).toBe(200);
  });

  it("an invite on a person with a password is the reset", async () => {
    const lea = await as(s.app, "lea");
    const p = (await lea("POST", "/people", { name: "Reset", roles: ["coach"], email: "reset@getu.test" })).json();
    const url = (await lea("POST", `/people/${p.id}/invite`)).json().url;
    await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${url.split("/").pop()}`, payload: { password: "longenough-pw" } });
    const { cookie } = await login(s.app, "reset@getu.test", "longenough-pw");
    await lea("POST", `/people/${p.id}/invite`);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    expect((await login(s.app, "reset@getu.test", "longenough-pw")).res.statusCode).toBe(401);
    expect((await find(lea, "Reset")).loginState).toBe("invited");
  });

  it("deletes only people who are not in the plan", async () => {
    const lea = await as(s.app, "lea");
    const p = (await lea("POST", "/people", { name: "Weg", roles: ["coach"] })).json();
    expect((await lea("DELETE", `/people/${p.id}`)).statusCode).toBe(204);
    expect((await lea("DELETE", `/people/${p.id}`)).statusCode).toBe(404);
    const slot = (await s.db.query("SELECT person_id FROM coach_slot WHERE person_id IS NOT NULL LIMIT 1")).rows[0].person_id;
    expect((await lea("DELETE", `/people/${slot}`)).json().code).toBe("person_in_use");
    const reg = (await s.db.query("SELECT person_id FROM regular_coach LIMIT 1")).rows[0]?.person_id;
    if (reg) expect((await lea("DELETE", `/people/${reg}`)).json().code).toBe("person_in_use");
    // a person only holding a regular-coach entry
    const q = (await lea("POST", "/people", { name: "Stamm", roles: ["coach"] })).json();
    await s.db.query("INSERT INTO regular_coach (group_id, training_time_id, person_id) SELECT group_id, training_time_id, $1 FROM regular_coach LIMIT 1", [q.id]);
    expect((await lea("DELETE", `/people/${q.id}`)).json().code).toBe("person_in_use");
  });

  it("keeps one unlocked admin and refuses self-locking", async () => {
    const lea = await as(s.app, "lea");
    const me = (await find(lea, "Lea"));
    const admins = (await lea("GET", "/people")).json().filter((p: any) => p.roles.includes("club_admin"));
    expect(admins).toHaveLength(1);
    // an admin without an account cannot log in, so does not count; he may be removed
    const none = (await lea("POST", "/people", { name: "Ohne Konto", roles: ["coach", "club_admin"] })).json();
    expect((await lea("PATCH", `/people/${me.id}`, { roles: ["coach"] })).json().code).toBe("last_admin");
    expect((await lea("DELETE", `/people/${me.id}`)).json().code).toBe("last_admin");
    expect((await lea("DELETE", `/people/${none.id}`)).statusCode).toBe(204);
    expect((await lea("PATCH", `/people/${me.id}`, { loginLocked: true })).json().code).toBe("cannot_lock_self");
    expect((await lea("PATCH", `/people/${me.id}`, { roles: ["coach"] })).json().code).toBe("last_admin");
    expect((await lea("DELETE", `/people/${me.id}`)).json().code).toBe("last_admin");
    // with a second admin the first may be demoted; the second is then last
    const b = (await lea("POST", "/people", { name: "Zweit", roles: ["coach", "head_coach", "club_admin"], email: "zweit@getu.test" })).json();
    expect((await lea("PATCH", `/people/${me.id}`, { roles: ["coach"] })).statusCode).toBe(200);
    await s.db.query("UPDATE account SET email_verified_at = now(), password_hash = (SELECT password_hash FROM account WHERE username = 'lea') WHERE id = (SELECT account_id FROM person WHERE id = $1)", [b.id]);
    const zweit = await as(s.app, "zweit@getu.test");
    expect((await zweit("PATCH", `/people/${b.id}`, { roles: ["coach"] })).json().code).toBe("last_admin");
    expect((await zweit("PATCH", `/people/${me.id}`, { roles: ["coach", "club_admin"] })).statusCode).toBe(200);
    // Lea is a platform admin too, whose login no club admin locks.
    expect((await zweit("PATCH", `/people/${me.id}`, { loginLocked: true })).json().code).toBe("account_shared");
  });
});

describe("password rule", () => {
  let n = 0;
  /** A fresh person «Lea Zimmermann» with an open invite; returns the call for either API version. */
  const invite = async () => {
    const tok = `pw-tok-${++n}`;
    const p = (await s.db.query("INSERT INTO person (name, roles, section) VALUES ('Lea Zimmermann', '{coach}', 'Tu') RETURNING id")).rows[0].id;
    await giveEmail(s.db, p, `lea.zimmermann${n}@getu.test`);
    await addInvite(s.db, sha256(tok), p, "invite", `lea.zimmermann${n}@getu.test`);
    return (v: "v1" | "v2", password: string) => s.app.inject({ method: "POST", url: `/api/${v}/auth/invites/${tok}`, payload: { password } });
  };
  const weak = async (password: string, reason: string) => {
    const post = await invite();
    const v1 = await post("v1", password);
    expect(v1.statusCode, `${password} (${reason})`).toBe(400);
    expect(v1.json(), password).toMatchObject({ code: "validation" });
    expect(v1.json()).not.toHaveProperty("reason");
  };

  // v2 takes a verifier and never sees the password, so the rule runs in the clients (keylogin.test.ts); v1 still checks it here.
  it("answers validation on v1 for each reason", async () => {
    await weak("short", "too_short");
    await weak("schatz2024!!", "common"); // the core «schatz» is on the German supplement
    await weak("Password1!", "common"); // the core «password» is on the list
    await weak("ＳＣＨＡＴＺ2024!!", "common"); // NFKC
    await weak("aaaaaaaaaaaa", "common"); // one repeated character
    await weak("Lea.Zimmermann2024", "personal");
    await weak("zimmermannLEA!getu", "personal");
  });

  it("lets a passphrase that contains a name through, and hashes the password as sent", async () => {
    const post = await invite();
    expect((await post("v1", "lea likes purple horses")).statusCode).toBe(200);
    expect((await login(s.app, `lea.zimmermann${n}@getu.test`, "lea likes purple horses")).res.statusCode).toBe(200);
  });

  it("counts code points: 128 pass and 129 are 400 validation on v1", async () => {
    const base = "Zq7!".repeat(31); // 124
    const post = await invite();
    for (const pw of [base + "😀".repeat(5), base + "x".repeat(5)]) {
      const r = await post("v1", pw);
      expect(r.statusCode).toBe(400);
      expect(r.json()).toMatchObject({ code: "validation" });
    }
    expect((await post("v1", base + "😀".repeat(4))).statusCode).toBe(200);
  });

  it("passwordProblem: minimum from the setting, tokens of 3 letters, no regular expression from user text", () => {
    const w = { minLength: 10, words: ["a.b+c(d@x", "Lea", "Zi", ".*"] };
    expect(passwordProblem("0123456789", w)).toBe("common");
    expect(passwordProblem("lea.*(.*)xyz!!", w)).toBeNull(); // «.*» is no token and no pattern
    expect(passwordProblem("qpzxmvbn", { minLength: 8, words: [] })).toBeNull();
    expect(passwordProblem("qpzxmvbn", { minLength: 9, words: [] })).toBe("too_short");
  });
});
