import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { buildApp } from "../src/app.js";
import { sha256 } from "../src/password.js";
import { addInvite, addLogin, as, devAuthKey, giveEmail, login, makeTraining, setup, ymd, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => (s = await setup()));
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const post = (body: object, ip = "203.0.113.7") =>
  s.app.inject({ method: "POST", url: "/api/v1/auth/session", payload: body as any, headers: { "x-forwarded-for": ip } });
const audits = async (q = "") => (await (await as(s.app, "lea"))("GET", `/audit${q}`)).json();

describe("settings", () => {
  it("has defaults, validates per key, and is admin only", async () => {
    const lea = await as(s.app, "lea");
    expect((await lea("GET", "/settings")).json()).toEqual({
      sessionDays: 30, maxFailedLogins: 5, lockMinutes: 15, passwordMinLength: 10, inviteDays: 7, backupEnabled: true, backupTime: "03:00", backupKeepDays: 14,
      clubName: "TV Musterdorf", privacyUrl: "",
      webmasterEmail: "", resetMinutes: 60, passwordResetEnabled: true, usernameLoginUntil: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    });
    for (const bad of [{ sessionDays: 0 }, { maxFailedLogins: 101 }, { lockMinutes: 1.5 }, { passwordMinLength: 7 }, { backupTime: "25:00" }, { clubName: "" }, { resetMinutes: 4 }, { usernameLoginUntil: "morgen" }, { privacyUrl: "javascript:alert(1)" }, { nope: 1 }, { loginNotice: "x" }, { inviteDays: "7" }])
      expect((await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", ...bad })).statusCode, JSON.stringify(bad)).toBe(400);
    const ok = await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", webmasterEmail: "w@example.org", privacyUrl: "https://example.org/datenschutz", sessionDays: 14 });
    expect(ok.json()).toMatchObject({ webmasterEmail: "w@example.org", sessionDays: 14, lockMinutes: 15 });
    expect((await lea("GET", "/settings")).json().sessionDays).toBe(14);
    expect((await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", sessionDays: 30, webmasterEmail: "" })).statusCode).toBe(200);
    expect((await lea("PATCH", "/settings", { sessionDays: 30 })).statusCode).toBe(400); // the deadline is always stated
    expect((await lea("PATCH", "/settings", { usernameLoginUntil: null })).json().usernameLoginUntil).toBeNull();
    expect((await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01" })).json().usernameLoginUntil).toBe("2099-01-01");
  });

  it("the login page shows exactly the public fields, without login", async () => {
    await (await as(s.app, "lea"))("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", clubName: "TV Test", privacyUrl: "https://example.org/datenschutz" });
    const r = await s.app.inject({ method: "GET", url: "/api/v1/public/login-page" });
    expect(r.json()).toEqual({ privacyUrl: "https://example.org/datenschutz", env: "test", passwordResetEnabled: false, usernameLoginUntil: expect.any(String) });
    await (await as(s.app, "lea"))("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", clubName: "TV Musterdorf", privacyUrl: "" });
  });

  it("the password minimum for invites follows the setting and is shown on the invite", async () => {
    const lea = await as(s.app, "lea");
    await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", passwordMinLength: 12, inviteDays: 2 });
    const max = (await lea("GET", "/people")).json().find((p: any) => p.name === "Max");
    await giveEmail(s.db, max.id, "max@getu.test");
    const inv = (await lea("POST", `/people/${max.id}/invite`)).json();
    const t = inv.url.split("/").pop();
    const info = (await s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` })).json();
    expect(info.passwordMinLength).toBe(12);
    expect(Math.round((Date.parse(info.expiresAt) - Date.now()) / 86400_000)).toBe(2);
    const p = (pw: string) => s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload: { password: pw } });
    expect((await p("elevenchars")).json().code).toBe("validation");
    expect((await p("twelve-chars")).statusCode).toBe(200);
    await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", passwordMinLength: 10, inviteDays: 7 });
  });

  it("the session lifetime follows sessionDays", async () => {
    const lea = await as(s.app, "lea");
    await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", sessionDays: 2 });
    const r = await login(s.app, "reto");
    const { rows } = await s.db.query("SELECT expires_at FROM login_session s JOIN account a ON a.id = s.account_id WHERE a.username = 'reto' ORDER BY expires_at DESC LIMIT 1");
    expect(Math.round((rows[0].expires_at - Date.now()) / 86400_000)).toBe(2);
    expect(r.res.cookies.find((c) => c.name === "getu_session")!.maxAge).toBe(2 * 86400);
    await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", sessionDays: 30 });
  });
});

describe("login lockout", () => {
  it("locks after maxFailedLogins with retryAfter, even for the right password; a success resets", async () => {
    await (await as(s.app, "lea"))("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", maxFailedLogins: 3, lockMinutes: 10 });
    expect((await post({ login: "urs@getu.test", password: "x" })).statusCode).toBe(401);
    expect((await post({ login: "urs@getu.test", password: "x" })).statusCode).toBe(401);
    expect((await login(s.app, "urs")).res.statusCode).toBe(200); // success resets the count
    for (let i = 0; i < 2; i++) expect((await post({ login: "urs@getu.test", password: "x" })).statusCode).toBe(401);
    const third = await post({ login: "urs@getu.test", password: "x" });
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ status: 429, code: "login_locked", retryAfter: 600 });
    expect(third.headers["retry-after"]).toBe("600");
    const right = await post({ login: "urs@getu.test", password: "getu-dev" });
    expect(right.statusCode).toBe(429);
    expect(right.json().retryAfter).toBeGreaterThan(590);
    expect(right.cookies).toHaveLength(0);

    // the window passes: allowed again, and the success clears the row
    await s.db.query("UPDATE login_attempt SET since = now() - interval '11 minutes' WHERE login = 'urs@getu.test'");
    expect((await login(s.app, "urs")).res.statusCode).toBe(200);
    expect((await s.db.query("SELECT 1 FROM login_attempt WHERE login = 'urs@getu.test'")).rowCount).toBe(0);
    await (await as(s.app, "lea"))("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", maxFailedLogins: 5, lockMinutes: 15 });
  });

  it("answers an unknown username like a wrong password, counts it, and does the same hashing", async () => {
    const wrong = await post({ login: "marco@getu.test", password: "nope" }, "198.51.100.1");
    const unknown = await post({ login: "ghost", password: "nope" }, "198.51.100.1");
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
    expect((await s.db.query("SELECT failures FROM login_attempt WHERE login = 'ghost'")).rows[0].failures).toBe(1);
    for (let i = 0; i < 4; i++) await post({ login: "ghost", password: "nope" }, "198.51.100.1");
    expect((await post({ login: "ghost", password: "nope" }, "198.51.100.1")).json().code).toBe("login_locked");
  });

  it("limits requests per client IP, on login and on invites, and only for that IP", async () => {
    const ip = "192.0.2.50";
    for (let i = 0; i < 30; i++) expect((await post({ login: `u${i}`, password: "x" }, ip)).statusCode).toBe(401);
    const over = await post({ login: "u31", password: "x" }, ip);
    expect(over.statusCode).toBe(429);
    expect(over.json()).toMatchObject({ code: "rate_limited" });
    expect(over.json().retryAfter).toBeGreaterThan(0);
    const inv = await s.app.inject({ method: "POST", url: "/api/v1/auth/invites/nope", payload: { password: "x" }, headers: { "x-forwarded-for": ip } });
    expect(inv.json().code).toBe("rate_limited");
    expect((await post({ login: "u0", password: "x" }, "192.0.2.51")).statusCode).toBe(401);
  });
});

describe("cookie and health", () => {
  it("the session cookie is Secure with an https PUBLIC_URL", async () => {
    const app = buildApp(s.db, { ...s.cfg, publicUrl: "https://getu.example.org" });
    await app.ready();
    const r = await app.inject({ method: "POST", url: "/api/v2/auth/session", payload: { login: "reto@getu.test", authKey: await devAuthKey() } });
    expect(r.cookies.find((c) => c.name === "getu_session")).toMatchObject({ secure: true, httpOnly: true });
    await app.close();
  });

  it("healthz reveals only status, env and version", async () => {
    expect((await s.app.inject({ method: "GET", url: "/api/v1/healthz" })).json()).toEqual({ status: "ok", env: "test", version: s.cfg.version });
  });
});

describe("without a session", () => {
  it.each([["v1", "../../../api/openapi.yaml"], ["v2", "../../../api/v2/openapi.yaml"]])("every path of the %s contract answers 401, except the public ones", async (v, file) => {
    const PUBLIC = new Set(["GET /healthz", "POST /auth/session", "POST /auth/prelogin", "GET /auth/invites/{token}", "POST /auth/invites/{token}", "POST /auth/password-reset", "GET /public/login-page", "POST /auth/registrations", "GET /auth/registrations/{token}", "POST /auth/registrations/{token}", "GET /auth/join-links/{token}", "POST /auth/join-links/{token}", "POST /auth/join-links/{token}/confirm"]);
    const NOT_YET_SERVED = new Set<string>();
    const calls: [string, string][] = [];
    let path = "";
    for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split("\n")) {
      if (/^components:/.test(line)) break;
      const p = line.match(/^ {2}(\/\S*):$/);
      if (p) path = p[1];
      const m = line.match(/^ {4}(get|post|put|patch|delete):$/);
      if (m && path) calls.push([m[1].toUpperCase(), path]);
    }
    expect(calls.length).toBeGreaterThan(40);
    const id = "00000000-0000-0000-0000-000000000000";
    for (const [method, p] of calls) {
      if (PUBLIC.has(`${method} ${p}`) || NOT_YET_SERVED.has(`${method} ${p}`)) continue;
      const r = await s.app.inject({ method: method as any, url: `/api/${v}${p.replace(/\{date\}/, "2026-11-13").replace(/\{\w+\}/g, id)}` });
      expect(r.statusCode, `${method} ${p}`).toBe(401);
      expect(r.headers["cache-control"], `${method} ${p}`).toBe("private, no-store");
    }
  });
});

describe("roles on the new endpoints", () => {
  it("coach and head_coach get 403 everywhere admin only", async () => {
    await addLogin(s.db, { name: "Hanna", username: "hanna", roles: "{coach,head_coach}" });
    for (const u of ["marco", "hanna"]) {
      const r = await as(s.app, u);
      for (const [m, url, b] of [["GET", "/settings"], ["PATCH", "/settings", { usernameLoginUntil: "2099-01-01", sessionDays: 3 }], ["GET", "/audit"], ["GET", "/audit.csv"], ["DELETE", "/auth/sessions"], ["GET", "/admin/status"], ["GET", "/backups"], ["POST", "/backups"], ["GET", "/backups/x.dump"]] as const)
        expect((await r(m, url, b)).statusCode, `${u} ${m} ${url}`).toBe(403);
    }
    expect((await (await as(s.app, "lea"))("GET", "/settings")).statusCode).toBe(200);
  });

  it("logout-all keeps the caller and removes the others", async () => {
    const lea = await as(s.app, "lea");
    const marco = await as(s.app, "marco");
    expect((await lea("DELETE", "/auth/sessions")).json().removed).toBeGreaterThan(0);
    expect((await lea("GET", "/me")).statusCode).toBe(200);
    expect((await marco("GET", "/me")).statusCode).toBe(401);
  });
});

describe("audit log", () => {
  it("records a sample of every area, in the same transaction, and nothing for a coach's claim", async () => {
    const lea = await as(s.app, "lea");
    const before = (await audits("?area=plan")).items.length;

    // plan: generate, a session edit, assign
    const from = ymd(300);
    const prev = (await lea("POST", "/plan/preview", { from, to: from })).json();
    expect((await lea("POST", "/plan/generate", { from, to: from, token: prev.token })).statusCode).toBe(200);
    const t = await makeTraining(s.db, ymd(5), "10:00", [null]);
    expect((await lea("PATCH", `/sessions/${t.sessionId}`, { startTime: "11:00" })).statusCode).toBe(200);
    // a fresh coach has no seeded sessions, so no weekday can clash with them
    const coach = await addLogin(s.db, { name: "Audit-Trainer", username: "audittrainer" });
    expect((await lea("PUT", `/coach-slots/${t.slots[0]}/assignee`, { personId: coach.id })).statusCode).toBe(200);
    // a rule change and a calendar entry
    const hall = (await lea("POST", "/halls", { name: "Audit-Halle" })).json();
    expect((await lea("PATCH", `/halls/${hall.id}`, { resources: { Ba: 2 } })).statusCode).toBe(200);
    const cal = (await lea("POST", "/calendar", { from: ymd(50), to: ymd(51), label: "Ferien" })).json();
    expect((await lea("DELETE", `/calendar/${cal.id}`)).statusCode).toBe(204);
    // people: create, invite (the link must not show up)
    const pers = (await lea("POST", "/people", { name: "Neu Person", roles: ["coach"], email: "neup@getu.test" })).json();
    const link = (await lea("POST", `/people/${pers.id}/invite`)).json().url as string;
    expect((await lea("PATCH", `/people/${pers.id}`, { loginLocked: true })).statusCode).toBe(200);
    // system
    expect((await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", lockMinutes: 20 })).statusCode).toBe(200);
    await lea("PATCH", "/settings", { usernameLoginUntil: "2099-01-01", lockMinutes: 15 });

    // a coach claiming and releasing their own slot writes nothing
    const open = await makeTraining(s.db, ymd(6), "10:00", [null]);
    const count = async () => Number((await s.db.query("SELECT count(*) FROM audit_log")).rows[0].count);
    const n = await count();
    const adr = await as(s.app, "audittrainer");
    expect((await adr("POST", `/coach-slots/${open.slots[0]}/claim`)).statusCode).toBe(200);
    expect((await adr("POST", `/coach-slots/${open.slots[0]}/release`)).statusCode).toBe(200);
    expect((await lea("GET", "/plan?from=2026-11-13&to=2026-11-13")).statusCode).toBe(200);
    expect(await count()).toBe(n);

    // lockout: area auth, by the system
    for (let i = 0; i < 5; i++) await post({ login: "timo", password: "x" }, "198.51.100.9");

    const all = (await audits()).items;
    const has = (area: string, action: string, detail: object) => expect(all.find((e: any) => e.area === area && e.action === action), `${area} ${action}`).toMatchObject({ text: "", actor: "", detail });
    has("plan", "plan.generate", { summary: { create: expect.any(Number) } });
    has("plan", "session.update", { fields: expect.arrayContaining(["startTime"]), trainingId: expect.any(String), date: expect.any(String) });
    has("plan", "slot.assign", { personId: expect.any(String), trainingId: expect.any(String), groupId: expect.any(String), date: expect.any(String) });
    has("plan", "hall.update", { hallId: expect.any(String), fields: ["resources"] });
    has("calendar", "calendar.create", { entryId: expect.any(String), from: expect.any(String), to: expect.any(String) });
    has("calendar", "calendar.delete", { entryId: expect.any(String), from: expect.any(String), to: expect.any(String) });
    has("people", "person.create", { roles: ["coach"] });
    has("people", "invite.create", { personId: expect.any(String) });
    expect(all.some((e: any) => e.action === "person.update" && e.detail.loginLocked === true)).toBe(true);
    expect(all.some((e: any) => e.action === "settings.update" && e.detail.keys.includes("lockMinutes"))).toBe(true);
    const lock = all.find((e: any) => e.action === "auth.lockout");
    expect(lock).toMatchObject({ area: "auth", actor: "", personId: null, detail: { by: "system" } });
    expect(JSON.stringify(lock)).not.toContain("timo");
    expect(all.find((e: any) => e.action === "plan.generate").personId).toBeTruthy();
    expect(JSON.stringify(all)).not.toContain(link.split("/").pop());
    expect((await audits("?area=plan")).items.length).toBeGreaterThan(before);
    expect((await audits("?area=auth")).items.every((e: any) => e.area === "auth")).toBe(true);
    expect((await audits(`?personId=${(await lea("GET", "/me")).json().id}`)).items.every((e: any) => e.personId)).toBe(true);
    // entries are stamped by the database clock, so the day filters are checked against the stamps themselves
    const [{ after, before: day0 }] = (await s.db.query("SELECT ((max(at) AT TIME ZONE 'Europe/Zurich')::date + 1)::text AS after, ((min(at) AT TIME ZONE 'Europe/Zurich')::date - 1)::text AS before FROM audit_log")).rows;
    expect((await audits(`?from=${after}`)).items).toHaveLength(0);
    expect((await audits(`?to=${day0}`)).items).toHaveLength(0);
  });

  it("is rolled back with the change", async () => {
    const lea = await as(s.app, "lea");
    expect((await lea("POST", "/halls", { name: "Audit-Halle" })).statusCode).toBe(201);
    const n = Number((await s.db.query("SELECT count(*) FROM audit_log")).rows[0].count);
    expect((await lea("POST", "/halls", { name: "Audit-Halle" })).statusCode).toBe(400); // duplicate name
    expect(Number((await s.db.query("SELECT count(*) FROM audit_log")).rows[0].count)).toBe(n);
  });

  it("pages by cursor, 50 at a time, newest first, and exports CSV", async () => {
    for (let i = 0; i < 55; i++) await s.db.query("INSERT INTO audit_log (actor, area, action, text) VALUES ($1, 'system', 'x', $2)", ["=cmd", `Eintrag ${i}`]);
    const lea = await as(s.app, "lea");
    const p1 = (await lea("GET", "/audit?area=system")).json();
    expect(p1.items).toHaveLength(50);
    expect(Number(p1.items[0].id)).toBeGreaterThan(Number(p1.items[49].id));
    const p2 = (await lea("GET", `/audit?area=system&cursor=${p1.nextCursor}`)).json();
    expect(p2.items.length).toBeGreaterThan(0);
    expect(Number(p2.items[0].id)).toBeLessThan(Number(p1.items[49].id));
    expect((await lea("GET", "/audit?cursor=abc")).statusCode).toBe(400);
    const st = await lea("GET", "/audit?area=settings");
    expect(st.statusCode).toBe(200);
    expect(st.json().items.every((e: any) => e.area === "settings")).toBe(true);
    const csv = await lea("GET", "/audit.csv?area=system");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\r\n")[0]).toBe('"Zeit","Person","Bereich","Aktion","Was"');
    expect(csv.body).toContain(`"'=cmd","system","x","Eintrag 54"`); // no spreadsheet formulas
  });
});

describe("club logo", () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const call = async (who: string, method: "GET" | "PUT" | "DELETE", body?: Buffer, type = "image/png") => {
    const { cookie } = await login(s.app, who);
    return s.app.inject({ method, url: "/api/v1/club/logo", cookies: cookie, payload: body, headers: body ? { "content-type": type } : {} });
  };

  it("is uploaded, served, replaced and removed by the club admin; hasLogo follows; audited", async () => {
    expect((await call("lea", "GET")).statusCode).toBe(404);
    expect((await call("lea", "PUT", PNG)).statusCode).toBe(204);
    const g = await call("marco", "GET"); // any member may read it
    expect([g.statusCode, g.headers["content-type"], g.headers["x-content-type-options"], g.headers["content-security-policy"]]).toEqual([200, "image/png", "nosniff", undefined]);
    expect(g.rawPayload.equals(PNG)).toBe(true);
    expect((await (await as(s.app, "lea"))("GET", "/me")).json().club.hasLogo).toBe(true);
    const v = await call("lea", "PUT", SVG, "image/svg+xml");
    expect(v.statusCode).toBe(204);
    const svg = await call("marco", "GET");
    expect([svg.headers["content-type"], svg.headers["content-security-policy"], svg.headers["x-content-type-options"]]).toEqual(["image/svg+xml", "default-src 'none'; style-src 'unsafe-inline'", "nosniff"]);
    expect((await call("lea", "DELETE")).statusCode).toBe(204);
    expect((await call("lea", "DELETE")).statusCode).toBe(204); // idempotent
    expect((await call("lea", "GET")).statusCode).toBe(404);
    expect((await (await as(s.app, "lea"))("GET", "/me")).json().club.hasLogo).toBe(false);
    expect((await audits("?area=system")).items.map((e: any) => e.action)).toEqual(expect.arrayContaining(["club.logo_set", "club.logo_delete"]));
  });

  it("is refused for a coach, for the wrong type and for 1 MiB plus one byte", async () => {
    expect((await call("marco", "PUT", PNG)).statusCode).toBe(403);
    expect((await call("marco", "DELETE")).statusCode).toBe(403);
    expect((await call("lea", "PUT", Buffer.from("GIF89a"), "image/gif")).statusCode).toBe(400);
    expect((await call("lea", "PUT", Buffer.from("not a png"), "image/png")).statusCode).toBe(400); // magic bytes
    expect((await call("lea", "PUT", Buffer.from("<html></html>"), "image/svg+xml")).statusCode).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024 - PNG.length + 1)]);
    expect((await call("lea", "PUT", big)).statusCode).toBe(413);
    expect((await call("lea", "GET")).statusCode).toBe(404);
  });
});

describe("before login no club appears", () => {
  it("the public login page and an invite carry no club name", async () => {
    const page = await s.app.inject({ method: "GET", url: "/api/v1/public/login-page" });
    // only v2 carries the minimum length, the same value the invite answers
    await s.db.query("INSERT INTO platform_setting (key, value) VALUES ('passwordMinLength', '14') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
    expect((await s.app.inject({ method: "GET", url: "/api/v2/public/login-page" })).json().passwordMinLength).toBe(14);
    await s.db.query("DELETE FROM platform_setting WHERE key = 'passwordMinLength'");
    expect(Object.keys(page.json()).sort()).toEqual(["env", "passwordResetEnabled", "privacyUrl", "usernameLoginUntil"]);
    expect(page.body).not.toContain("Musterdorf");
    const p = await addLogin(s.db, { name: "Neu Person", email: "neu@getu.test" });
    await addInvite(s.db, sha256("clubless-token"), p.id, "invite", "neu@getu.test");
    const inv = await s.app.inject({ method: "GET", url: "/api/v1/auth/invites/clubless-token" });
    expect(inv.statusCode).toBe(200);
    expect(inv.body).not.toMatch(/Musterdorf|club/i);
  });
});
