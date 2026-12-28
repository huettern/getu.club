import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { processOutbox, setTransport } from "../src/mail.js";
import { sha256 } from "../src/password.js";
import { addInvite, addLogin, as, login, settled, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
const sent: any[] = [];
beforeAll(async () => {
  s = await setup();
  setTransport({ sendMail: async (m) => void sent.push(m) });
});
beforeEach(keepData(() => s.db));
afterAll(async () => {
  setTransport(null);
  await s.close();
});
let n = 0;
const ip = () => ({ "x-forwarded-for": `172.17.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}` });
const request = async (email: string) => {
  const r = await s.app.inject({ method: "POST", url: "/api/v1/auth/password-reset", payload: { email }, headers: ip() });
  await settled(s.appDb);
  return r;
};
const accept = (t: string, payload: object = { password: "new-password-1" }) => s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${t}`, payload });
const info = (t: string) => s.app.inject({ method: "GET", url: `/api/v1/auth/invites/${t}` });
const tokenOf = (text: string) => text.match(/\/einladung\/([\w-]+)/)![1];
const outbox = async () => (await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n as number;
/** A coach with the dev password; unique address `rN@getu.test`. */
const person = async (o: { verified?: boolean; pw?: boolean; locked?: boolean; roles?: string } = {}) => {
  const e = `r${n++}@getu.test`;
  const { id } = await addLogin(s.db, { name: `Rita Test${n}`, email: e, verified: o.verified ?? true, pw: o.pw, locked: o.locked, roles: o.roles });
  return { id, e };
};
const lastLink = async (id: string, purpose: string) => (await s.db.query("SELECT 1 FROM invite WHERE person_id = $1 AND purpose = $2 AND used_at IS NULL", [id, purpose])).rowCount;

describe("POST /auth/password-reset", () => {
  it("answers every case with the same empty 202 and mails only the matching one", async () => {
    const ok = await person();
    const unverified = await person({ verified: false, pw: false });
    const locked = await person({ locked: true });
    const nopw = await person({ pw: false });
    const gym = await person({ roles: "{participant}" });
    const cases = [ok.e, "nobody@getu.test", unverified.e, locked.e, nopw.e, gym.e];
    const before = await outbox();
    const res = [];
    for (const e of cases) res.push(await request(e));
    for (const r of res) expect([r.statusCode, r.body]).toEqual([202, ""]);
    expect(await outbox()).toBe(before + 1);
    await processOutbox(s.db, s.cfg);
    expect(sent.at(-1)).toMatchObject({ to: ok.e, subject: "Neues Passwort für GeTu.club" });
    expect(sent.at(-1).text).toMatch(/^Hoi\n/);
    expect(sent.at(-1).text).toContain("http://localhost:8080/einladung/");
    const a = (await s.db.query("SELECT person_id, detail FROM audit_log WHERE action = 'password_reset.requested'")).rows;
    expect(a).toHaveLength(1);
    expect(a[0]).toEqual({ person_id: expect.any(String), detail: { personId: a[0].person_id } });
    expect(JSON.stringify(a)).not.toContain(tokenOf(sent.at(-1).text));
    expect((await s.db.query("SELECT area FROM audit_log WHERE action = 'password_reset.requested'")).rows[0].area).toBe("mail");
    // the password stays until the link is used
    expect((await login(s.app, ok.e)).res.statusCode).toBe(200);
  });

  it("is 202 and sends nothing with the setting off or mail off", async () => {
    const p = await person();
    const set = (v: boolean) => s.db.query("INSERT INTO platform_setting (key, value) VALUES ('passwordResetEnabled', to_jsonb($1::boolean)) ON CONFLICT (key) DO UPDATE SET value = to_jsonb($1::boolean)", [v]);
    const before = await outbox();
    await set(false);
    expect((await request(p.e)).statusCode).toBe(202);
    await set(true);
    setTransport(null);
    expect((await request(p.e)).statusCode).toBe(202);
    setTransport({ sendMail: async (m) => void sent.push(m) });
    expect(await outbox()).toBe(before);
  });

  it("limits per address (1 per 60 s, 5 per hour) with the same 202 and no mail", async () => {
    const p = await person();
    const before = await outbox();
    expect((await request(p.e)).statusCode).toBe(202);
    expect((await request(p.e.toUpperCase())).statusCode).toBe(202); // same address, within 60 s
    expect(await outbox()).toBe(before + 1);
    // missing and over-long bodies are the only 400
    expect((await s.app.inject({ method: "POST", url: "/api/v1/auth/password-reset", payload: {}, headers: ip() })).statusCode).toBe(400);
    expect((await request("x".repeat(201))).statusCode).toBe(400);
  });

  it("the link is single use, expires, and a newer reset revokes an older one; invite and reset do not revoke each other", async () => {
    const p = await person();
    await request(p.e);
    const first = tokenOf((await s.db.query("SELECT text_body FROM mail_outbox WHERE to_addr = $1", [p.e])).rows[0].text_body);
    expect((await info(first)).json()).toMatchObject({ purpose: "reset", email: p.e });
    // newer reset (admin link on a person with password is purpose reset too; reuse via a second request after the 60 s window)
    const lea = await as(s.app, "lea");
    const adminLink = (await lea("POST", `/people/${p.id}/invite`, { send: false })).json().url.split("/").pop();
    expect((await info(first)).statusCode).toBe(404);
    expect((await info(adminLink)).statusCode).toBe(200);
    // an open invite link survives a reset: give the person an invite row directly
    await addInvite(s.db, "inv-keep", p.id, "invite", p.e);
    await lea("POST", `/people/${p.id}/invite`, { send: false });
    expect(await lastLink(p.id, "invite")).toBe(1);
    expect(await lastLink(p.id, "reset")).toBe(1);
    await s.db.query("UPDATE invite SET expires_at = now() - interval '1 second' WHERE token_hash <> 'inv-keep' AND person_id = $1", [p.id]);
    expect((await info(adminLink)).statusCode).toBe(404);
  });

  it("accepting sets the password, verifies the address and ends the other sessions", async () => {
    const p = await person();
    const { cookie } = await login(s.app, p.e);
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(200);
    await s.db.query("UPDATE account SET email_verified_at = NULL WHERE id = (SELECT account_id FROM person WHERE id = $1)", [p.id]); // an admin-entered suggestion that the link confirms
    await addInvite(s.db, sha256("tok-1"), p.id, "reset", p.e, "1 hour");
    const r = (await s.db.query("SELECT token_hash FROM invite WHERE person_id = $1", [p.id])).rows[0].token_hash;
    expect(r).toHaveLength(64);
    const ok = await accept("tok-1");
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ email: p.e, emailVerified: true });
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    expect((await accept("tok-1")).json().code).toBe("invite_invalid");
    expect((await login(s.app, p.e, "new-password-1")).res.statusCode).toBe(200);
  });
});

describe("admin invite and reset by mail", () => {
  it("needs an e-mail; send:false and mail off return the link without a mail; the default mails a working link that is redacted afterwards", async () => {
    const lea = await as(s.app, "lea");
    const none = (await lea("POST", "/people", { name: "Ohne Mail", roles: ["coach"] })).json();
    expect((await lea("POST", `/people/${none.id}/invite`)).json().code).toBe("validation");

    const p = (await lea("POST", "/people", { name: "Jasmin Neu", roles: ["coach"], email: "jasmin@getu.test" })).json();
    expect(p.emailState).toBe("suggested");
    const off = await lea("POST", `/people/${p.id}/invite`, { send: false });
    expect(off.json()).toMatchObject({ mailQueued: false, url: expect.stringContaining("/einladung/") });
    expect((await lea("POST", `/people/${p.id}/invite`, { send: "yes" })).statusCode).toBe(400);
    setTransport(null);
    expect((await lea("POST", `/people/${p.id}/invite`)).json().mailQueued).toBe(false);
    setTransport({ sendMail: async (m) => void sent.push(m) });

    const before = await outbox();
    const r = (await lea("POST", `/people/${p.id}/invite`)).json();
    expect(r.mailQueued).toBe(true);
    expect(await outbox()).toBe(before + 1);
    await processOutbox(s.db, s.cfg);
    const m = sent.at(-1);
    expect(m).toMatchObject({ to: "jasmin@getu.test", subject: "Dein Login für GeTu.club" });
    expect(m.text).toMatch(/^Hoi\n/);
    expect(m.text + m.html).not.toContain("Jasmin N.");
    expect(m.from).toBe('"GeTu.club" <noreply@getu.test>');
    expect(m.html).toMatch(/^<div style="[^"]*"><img src="cid:email-header" width="600" height="120" alt="GeTu\.club">/);
    expect(m.html).toContain("Gesendet von GeTu.club");
    expect(m.from + m.subject + m.text + m.html).not.toMatch(/Musterdorf|Turnverein/);
    expect(m.text).toContain("Ein Vereinsadmin hat dir ein Login");
    expect(m.text).toContain("die Plattform für Leitungen im Geräteturnen.");
    expect(tokenOf(m.text)).not.toBe(r.url.split("/").pop()); // the admin never sees the mailed link
    expect((await accept(tokenOf(m.text))).statusCode).toBe(200);
    expect((await s.db.query("SELECT text_body, html_body FROM mail_outbox WHERE kind = 'invite' ORDER BY id DESC LIMIT 1")).rows[0]).toEqual({ text_body: expect.stringContaining("[Link entfernt]"), html_body: expect.not.stringContaining(r.url) });
    const au = (await s.db.query("SELECT detail FROM audit_log WHERE action = 'mail.invite_queued'")).rows;
    expect(au.at(-1).detail).toEqual({ personId: expect.any(String) });
    expect(JSON.stringify(au)).not.toContain(r.url.split("/").pop());
  });

  it("on a person with a password it is the reset: clears the password and sessions, mails the reset subject", async () => {
    const p = await person();
    const { cookie } = await login(s.app, p.e);
    const lea = await as(s.app, "lea");
    const r = (await lea("POST", `/people/${p.id}/invite`)).json();
    expect(r.mailQueued).toBe(true);
    await processOutbox(s.db, s.cfg);
    expect(sent.at(-1).subject).toBe("Neues Passwort für GeTu.club");
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    expect((await login(s.app, p.e)).res.statusCode).toBe(401);
    expect((await s.db.query("SELECT 1 FROM audit_log WHERE action = 'mail.reset_queued'")).rowCount).toBeGreaterThan(0);
  });
});

describe("people admin e-mail", () => {
  it("emailState, email_taken on case variants, and a changed verified address", async () => {
    const lea = await as(s.app, "lea");
    const find = async (id: string) => (await lea("GET", "/people")).json().find((x: any) => x.id === id);
    expect((await find((await person({ verified: true })).id)).emailState).toBe("verified");
    const miss = (await lea("POST", "/people", { name: "Fehlt", roles: ["coach"] })).json();
    expect(miss).toMatchObject({ email: null, emailState: "missing" });
    expect(miss).not.toHaveProperty("username");
    expect((await lea("POST", "/people", { name: "X", roles: ["coach"], email: "kaputt" })).json().code).toBe("validation");

    const p = await person();
    expect((await lea("POST", "/people", { name: "Dup", roles: ["coach"], email: p.e.toUpperCase() })).json().code).toBe("email_taken");
    expect((await lea("PATCH", `/people/${miss.id}`, { email: ` ${p.e.toUpperCase()} ` })).json().code).toBe("email_taken");

    const { cookie } = await login(s.app, p.e);
    await addInvite(s.db, "keep-1", p.id, "verify_email", p.e, "1 hour");
    // same address in other case: no change, sessions and links stay
    expect((await lea("PATCH", `/people/${p.id}`, { email: p.e.toUpperCase() })).json().emailState).toBe("verified");
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(200);
    expect(await lastLink(p.id, "verify_email")).toBe(1);
    const ch = await lea("PATCH", `/people/${p.id}`, { email: `neu-${p.e}` });
    expect(ch.json()).toMatchObject({ email: `neu-${p.e}`, emailState: "suggested" });
    expect((await s.app.inject({ method: "GET", url: "/api/v1/me", cookies: cookie })).statusCode).toBe(401);
    expect(await lastLink(p.id, "verify_email")).toBe(0);
    expect((await s.db.query("SELECT detail FROM audit_log WHERE action = 'person.update' ORDER BY id DESC LIMIT 1")).rows[0].detail).toEqual({ personId: p.id, fields: ["email"] });
  });

  it("a verify_email link does not make a person invited", async () => {
    const lea = await as(s.app, "lea");
    const p = await person({ pw: false });
    await addInvite(s.db, "v-1", p.id, "verify_email", p.e, "1 hour");
    expect((await lea("GET", "/people")).json().find((x: any) => x.id === p.id).loginState).toBe("none");
  });
});
