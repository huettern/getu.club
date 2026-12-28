import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ipKey } from "../src/auth.js";
import { processOutbox, setTransport } from "../src/mail.js";
import { sha256 } from "../src/password.js";
import { addInvite, addLogin, as, login, makeTraining, setup, ymd, settled } from "./helpers.js";
import { lockNames } from "../src/people.js";

// Who may reset, lock, verify or remove an account that is more than one club's.
let s: Awaited<ReturnType<typeof setup>>;
const sent: { to: string; text: string }[] = [];
let other: string; // a second club
beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async (m) => void sent.push(m) });
  other = (await s.db.query("INSERT INTO club (slug, name) VALUES ('turnen-z', 'Turnen Z') RETURNING id")).rows[0].id;
  await addLogin(s.db, { name: "Boss", username: "boss", email: "boss@getu.test", verified: true, roles: "{coach,head_coach,club_admin}" });
});
afterAll(async () => {
  setTransport(null);
  await s.close();
});

let ips = 0;
const ip = () => ({ "x-forwarded-for": `192.168.${Math.floor(ips / 250)}.${ips++ % 250}` });
const accept = (token: string, password?: string) => s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${token}`, payload: password ? { password } : {}, headers: ip() });
const tokenOf = (url: string) => url.match(/\/einladung\/([\w-]+)/)![1];
const elsewhere = (accountId: string) => s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Kim in Z', $2, '{coach}', 'Tu')", [other, accountId]);
const account = async (id: string) => (await s.db.query("SELECT email, email_verified_at IS NOT NULL AS verified, login_locked, password_hash IS NOT NULL AS pw FROM account WHERE id = $1", [id])).rows[0];

describe("a club admin and an account that is not only this club's", () => {
  it("cannot reset, invite, lock or re-address it (409 account_shared); the platform admin still can", async () => {
    const shared = await addLogin(s.db, { name: "Kim", username: "kim", email: "kim@getu.test", verified: true });
    await elsewhere(shared.accountId);
    const invitee = await addLogin(s.db, { name: "Ina", username: "ina", email: "ina@getu.test", pw: false });
    await elsewhere(invitee.accountId);
    const admin = await addLogin(s.db, { name: "Pat", username: "pat", email: "pat@getu.test", verified: true });
    await s.db.query("UPDATE account SET platform_admin = true WHERE id = $1", [admin.accountId]); // in this club only
    await addInvite(s.db, sha256("kim-link"), shared.id, "reset", "kim@getu.test");
    for (const v of ["v1", "v2"] as const) {
      const boss = await as(s.app, "boss", v);
      for (const who of [shared, invitee, admin]) {
        expect((await boss("POST", `/people/${who.id}/invite`, { send: false })).json()).toMatchObject({ status: 409, code: "account_shared" });
        expect((await boss("PATCH", `/people/${who.id}`, { loginLocked: true })).json()).toMatchObject({ status: 409, code: "account_shared" });
        expect((await boss("PATCH", `/people/${who.id}`, { email: "neu@getu.test" })).json()).toMatchObject({ status: 409, code: "account_shared" });
        expect((await boss("PATCH", `/people/${who.id}`, { loginLocked: false })).statusCode).toBe(200); // no change
      }
    }
    expect((await s.db.query("SELECT 1 FROM invite WHERE person_id = $1 AND used_at IS NULL", [shared.id])).rowCount).toBe(1); // a refusal leaves the open link
    expect(await account(shared.accountId)).toEqual({ email: "kim@getu.test", verified: true, login_locked: false, pw: true });
    expect((await (await as(s.app, "lea"))("PATCH", `/platform/clubs/${s.clubId}/members/${shared.id}`, { loginLocked: true })).statusCode).toBe(200);
  });

  it("re-issues a link while the old one is being accepted without holding the account first", async () => {
    const boss = await as(s.app, "boss");
    const who = await addLogin(s.db, { name: "Ida", username: "ida", email: "ida@getu.test", pw: false });
    await addInvite(s.db, sha256("ida-link"), who.id, "invite", "ida@getu.test");
    const holder = await s.db.connect(); // plays another holder of the link: the link first, then the account
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM invite WHERE token_hash = $1 FOR UPDATE", [sha256("ida-link")]);
      const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const again = boss("POST", `/people/${who.id}/invite`, { send: false });
      while (!(await s.db.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rowCount) await new Promise((r) => setTimeout(r, 20));
      await holder.query("SELECT 1 FROM account WHERE id = $1 FOR UPDATE NOWAIT", [who.accountId]);
      await holder.query("COMMIT");
      expect((await again).statusCode).toBe(200);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  });

  it("holds a dead link once the account joins another club", async () => {
    const boss = await as(s.app, "boss");
    const { id } = (await boss("POST", "/people", { name: "Lou", roles: ["coach"], email: "lou@getu.test" })).json();
    const token = tokenOf((await boss("POST", `/people/${id}/invite`, { send: false })).json().url);
    await elsewhere((await s.db.query("SELECT account_id FROM person WHERE id = $1", [id])).rows[0].account_id);
    expect((await accept(token, "longenough-pw")).json().code).toBe("invite_invalid");
  });
});

describe("a link that a club admin has seen", () => {
  it("verifies nothing: the mailbox gets a verify link, platform rights wait for it and a platform add takes the account back", async () => {
    const boss = await as(s.app, "boss");
    const lea = await as(s.app, "lea");
    const { id } = (await boss("POST", "/people", { name: "Vic", roles: ["coach"], email: "vic@getu.test" })).json();
    const r = await accept(tokenOf((await boss("POST", `/people/${id}/invite`, { send: false })).json().url), "longenough-pw");
    expect(r.json()).toMatchObject({ emailVerified: false });
    const cookies = { getu_session: r.cookies.find((c) => c.name === "getu_session")!.value };
    expect((await lea("POST", "/platform/admins", { email: "vic@getu.test" })).statusCode).toBe(404);

    await processOutbox(s.db, s.cfg);
    const verify = tokenOf(sent.filter((m) => m.to === "vic@getu.test").at(-1)!.text);
    const add = await lea("POST", `/platform/clubs/${other}/members`, { email: "vic@getu.test", name: "Vic", role: "coach", send: true });
    await processOutbox(s.db, s.cfg);
    const mail = sent.filter((m) => m.to === "vic@getu.test").at(-1)!;
    expect(mail.text).toContain("Du wurdest zu «Turnen Z»"); // the invite, not a password reset nobody asked for
    expect(mail.text).not.toContain("neues Passwort angefordert");
    const acc = (await s.db.query("SELECT account_id FROM person WHERE id = $1", [id])).rows[0].account_id;
    expect((await account(acc)).pw).toBe(false); // whoever set that password is out
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies })).statusCode).toBe(401);

    // The platform's own link proves the address, and setting a password with it ends the verify link too.
    expect((await accept(tokenOf(mail.text), "longenough-pw")).json()).toMatchObject({ emailVerified: true });
    expect((await accept(verify)).statusCode).toBe(404);
    expect((await lea("POST", "/platform/admins", { email: "vic@getu.test" })).statusCode).toBe(201);
  });

  it("leaves the password to the mailbox: «Passwort vergessen» and the confirmation link set a new one and end every login", async () => {
    const boss = await as(s.app, "boss");
    const { id } = (await boss("POST", "/people", { name: "Zoe", roles: ["coach"], email: "zoe@getu.test" })).json();
    const first = await accept(tokenOf((await boss("POST", `/people/${id}/invite`, { send: false })).json().url), "longenough-pw");
    const cookies = { getu_session: first.cookies.find((c) => c.name === "getu_session")!.value };
    expect((await s.app.inject({ method: "POST", url: "/api/v1/auth/password-reset", payload: { email: "zoe@getu.test" }, headers: ip() })).statusCode).toBe(202);
    await settled(s.appDb);
    await processOutbox(s.db, s.cfg);
    const link = tokenOf(sent.filter((m) => m.to === "zoe@getu.test").at(-1)!.text);
    expect((await s.app.inject({ url: `/api/v1/auth/invites/${link}` })).json()).toMatchObject({ purpose: "reset" });
    expect((await accept(link)).json().code).toBe("validation");
    expect((await accept(link, "the-owners-password")).json()).toMatchObject({ emailVerified: true });
    expect((await s.app.inject({ url: "/api/v1/me", cookies })).statusCode).toBe(401);
  });

  it("is not the one in the mail, which proves the address at once", async () => {
    const boss = await as(s.app, "boss");
    const { id } = (await boss("POST", "/people", { name: "Yan", roles: ["coach"], email: "yan@getu.test" })).json();
    const shown = tokenOf((await boss("POST", `/people/${id}/invite`, { send: true })).json().url);
    await processOutbox(s.db, s.cfg);
    const mailed = tokenOf(sent.filter((m) => m.to === "yan@getu.test").at(-1)!.text);
    expect(mailed).not.toBe(shown);
    expect((await accept(mailed, "longenough-pw")).json()).toMatchObject({ emailVerified: true });
    expect((await accept(shown, "another-longenough-pw")).json().code).toBe("invite_invalid");
  });

  it("waits for a change of the person before it locks the account, so the two cannot deadlock", async () => {
    const who = await addLogin(s.db, { name: "Ada", username: "ada", email: "ada@getu.test", pw: false });
    await addInvite(s.db, sha256("ada-link"), who.id, "invite", "ada@getu.test");
    const holder = await s.db.connect(); // plays a writer of the person: the club's name lock, the person, then the account
    try {
      await holder.query("BEGIN");
      await lockNames(holder);
      await holder.query("SELECT 1 FROM person WHERE id = $1 FOR UPDATE", [who.id]);
      const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const answer = accept("ada-link", "longenough-pw").then((r) => r);
      while (!(await s.db.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rowCount) await new Promise((r) => setTimeout(r, 20));
      await holder.query("SELECT 1 FROM account WHERE id = $1 FOR UPDATE NOWAIT", [who.accountId]);
      await holder.query("COMMIT");
      expect((await answer).statusCode).toBe(200);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  });

  it("is queued only once the club's name lock is free, by /me/email and by «Passwort vergessen»", async () => {
    await addLogin(s.db, { name: "Nia", username: "nia", email: "nia@getu.test" });
    const nia = await as(s.app, "nia");
    const requests = [
      () => nia("POST", "/me/email", { email: "nia@getu.test" }),
      () => s.app.inject({ method: "POST", url: "/api/v1/auth/password-reset", payload: { email: "nia@getu.test" }, headers: ip() }),
    ];
    for (const request of requests) {
      const holder = await s.db.connect(); // plays `acceptInvite`, which holds the name lock while it takes its rows
      try {
        await holder.query("BEGIN");
        await lockNames(holder);
        const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
        const answer = request().then((r) => r);
        while (!(await s.db.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rowCount) await new Promise((r) => setTimeout(r, 20));
        await holder.query("COMMIT");
        expect((await answer).statusCode).toBe(202);
        await settled(s.appDb);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
    }
  });

  it("leaves an already verified address verified", async () => {
    const boss = await as(s.app, "boss");
    const who = await addLogin(s.db, { name: "Uli", username: "uli", email: "uli@getu.test", verified: true });
    const url = (await boss("POST", `/people/${who.id}/invite`, { send: false })).json().url;
    await addInvite(s.db, sha256("second-link"), who.id, "invite", "uli@getu.test");
    expect((await accept(tokenOf(url), "longenough-pw")).json()).toMatchObject({ emailVerified: true });
    expect((await accept("second-link", "another-longenough-pw")).json().code).toBe("invite_invalid"); // every open link is used up with the password
  });
});

describe("leaving the coach role", () => {
  it("ends the session, so the plan is closed", async () => {
    const who = await addLogin(s.db, { name: "Ole", username: "ole", email: "ole@getu.test", verified: true, roles: "{coach,participant}" });
    const ole = await as(s.app, "ole");
    expect((await ole("GET", "/plan?from=2026-11-14&to=2026-11-21")).statusCode).not.toBe(401);
    expect((await (await as(s.app, "boss"))("PATCH", `/people/${who.id}`, { roles: ["gymnast"] })).statusCode).toBe(200);
    expect((await ole("GET", "/plan?from=2026-11-14&to=2026-11-21")).statusCode).toBe(401);
  });

  it("removes a coach with history but no login, and refuses one with a slot to come", async () => {
    const who = await addLogin(s.db, { name: "Hal", username: "hal", email: "hal@getu.test", verified: true });
    const boss = await as(s.app, "boss");
    await makeTraining(s.db, ymd(-7), "18:00", ["hal"]);
    await s.db.query("INSERT INTO attendance_log (date, person_id, detail) VALUES ($1, $2, '{}')", [ymd(-7), who.id]);
    const next = await makeTraining(s.db, ymd(7), "18:00", ["hal"]);
    expect((await boss("DELETE", `/people/${who.id}`)).json().code).toBe("person_in_use");
    await s.db.query("UPDATE coach_slot SET person_id = NULL, origin = NULL WHERE id = $1", [next.slots[0]]);
    expect((await boss("DELETE", `/people/${who.id}`)).statusCode).toBe(204);
    expect((await s.db.query("SELECT account_id, roles FROM person WHERE id = $1", [who.id])).rows[0]).toEqual({ account_id: null, roles: [] });
    expect((await s.db.query("SELECT 1 FROM account WHERE id = $1", [who.accountId])).rowCount).toBe(0);
  });
});

describe("the per-IP login limit", () => {
  it("counts an IPv6 /64 as one client and prelogin apart", async () => {
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe(ipKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"));
    expect(ipKey("2001:db8:1:3::1")).not.toBe(ipKey("2001:db8:1:2::1"));
    expect(ipKey("::ffff:10.0.0.1")).not.toBe(ipKey("::ffff:10.0.0.2"));
    const from = { "x-forwarded-for": "203.0.113.7" };
    const pre = () => s.app.inject({ method: "POST", url: "/api/v2/auth/prelogin", payload: { email: "nobody@getu.test" }, headers: from });
    for (let i = 0; i < 30; i++) expect((await pre()).statusCode).toBe(200);
    expect((await pre()).statusCode).toBe(429);
    expect((await s.app.inject({ method: "POST", url: "/api/v2/auth/session", payload: { login: "nobody@getu.test", authKey: Buffer.alloc(32).toString("base64url") }, headers: from })).statusCode).toBe(401);
  });
});
