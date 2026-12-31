import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setNow } from "../src/clock.js";
import { purgeJoins } from "../src/join.js";
import { setTransport } from "../src/mail.js";
import { addLogin, as, keepData, NOW, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let lea: Awaited<ReturnType<typeof as>>;
const on = () => setTransport({ sendMail: async () => {} });

beforeAll(async () => {
  s = await setup();
  lea = await as(s.app, "lea", "v2");
});
beforeEach(keepData(() => s.db));
beforeEach(on);
afterAll(async () => {
  setTransport(null);
  setNow(NOW);
  await s.close();
});

let ips = 0;
const call = (method: "GET" | "POST", url: string, payload?: object, ip = `10.9.${++ips >> 8}.${ips & 255}`) =>
  s.app.inject({ method, url: `/api/v2/auth/join-links${url}`, payload, headers: { "x-forwarded-for": ip } });
const create = async (o: { role?: string; singleUse?: boolean; approval?: boolean; validDays?: number } = {}) => {
  const r = await lea("POST", "/join-links", { role: "coach", validDays: 7, singleUse: false, approval: false, ...o });
  expect(r.statusCode, r.body).toBe(201);
  return { id: r.json().link.id as string, token: /\/beitreten\/([\w-]{43})$/.exec(r.json().url)![1] };
};
const mails = async (to: string) => (await s.db.query("SELECT kind, subject, text_body AS text FROM mail_outbox WHERE to_addr = $1 ORDER BY id", [to])).rows;
/** Enters the address and returns the code of the mail. */
const start = async (token: string, email: string) => {
  const r = await call("POST", `/${token}`, { email });
  expect([r.statusCode, r.body]).toEqual([202, ""]);
  const all = await mails(email);
  return new RegExp(`/beitreten/${token}/([\\w-]{43})`).exec(all[all.length - 1].text)![1];
};
const confirm = (token: string, code: string, firstName = "Nora") => call("POST", `/${token}/confirm`, { code, firstName, lastName: "Zyxwvu" });
const code = (r: { statusCode: number; json: () => any }) => [r.statusCode, r.json().code];
const count = async (sql: string, ...args: unknown[]) => (await s.db.query(`SELECT count(*)::int AS n FROM ${sql}`, args)).rows[0].n as number;
const persons = () => count("person WHERE last_name = 'Zyxwvu'");
const account = async (email: string) => (await s.db.query("SELECT password_hash AS hash, email_verified_at AS verified FROM account WHERE email = $1", [email])).rows[0];

describe("a join link", () => {
  it("lets a new address join: mail first, then person, invite and log without name or address", async () => {
    const { id, token } = await create({ role: "head_coach" });
    expect((await call("GET", `/${token}`)).json()).toEqual({ clubName: expect.any(String), role: "head_coach", approval: false, expiresAt: new Date(+NOW + 7 * 86400_000).toISOString() });
    const c = await start(token, "nora@example.test");
    expect([await persons(), await count("account WHERE email = 'nora@example.test'")]).toEqual([0, 0]);
    const r = await confirm(token, c, " Nora ");
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ state: "joined", inviteUrl: expect.stringContaining("/einladung/") });
    const p = (await s.db.query("SELECT id, first_name, roles FROM person WHERE last_name = 'Zyxwvu'")).rows[0];
    expect(p).toMatchObject({ first_name: "Nora", roles: ["coach", "head_coach"] });
    expect((await mails("nora@example.test")).map((m) => m.kind)).toEqual(["join", "invite"]);
    expect((await s.db.query("SELECT by_club FROM invite WHERE person_id = $1", [p.id])).rows).toEqual([{ by_club: false }]);
    expect(code(await confirm(token, c))).toEqual([404, "invite_invalid"]); // the code is used up
    expect(await count("join_request")).toBe(0);
    const log = (await s.db.query("SELECT person_id, action, detail FROM audit_log ORDER BY id")).rows;
    expect(log.map((l) => l.action)).toEqual(["join_link.create", "invite.create", "mail.invite_queued", "person.join"]);
    expect(log[3]).toEqual({ person_id: p.id, action: "person.join", detail: { personId: p.id, role: "head_coach", joinLinkId: id } });
    expect(JSON.stringify(log)).not.toMatch(/nora@|Zyxwvu|"Nora/);
  });

  it("answers a known and an unknown address alike and changes no account before the code", async () => {
    const { token } = await create();
    await addLogin(s.db, { name: "V", email: "v@example.test", verified: true });
    await addLogin(s.db, { name: "U", email: "u@example.test", verified: false });
    await s.db.query("DELETE FROM person WHERE name IN ('V', 'U')");
    const before = [await account("v@example.test"), await account("u@example.test")];
    const codes = [];
    for (const e of ["v@example.test", "u@example.test", "new@example.test"]) codes.push(await start(token, e));
    const all = await Promise.all(["v@example.test", "u@example.test", "new@example.test"].map(async (e) => (await mails(e)).map((m) => [m.kind, m.subject, m.text.replace(/beitreten\/\S+/, "")])));
    expect(all[1]).toEqual(all[0]);
    expect(all[2]).toEqual(all[0]);
    expect([await account("v@example.test"), await account("u@example.test")]).toEqual(before);

    const verified = await confirm(token, codes[0]);
    expect(verified.json()).toEqual({ state: "joined" });
    expect(await account("v@example.test")).toEqual(before[0]);
    expect((await mails("v@example.test"))[1].kind).toBe("member_added");
    const unverified = await confirm(token, codes[1]);
    expect(unverified.json().inviteUrl).toBeTruthy();
    expect((await account("u@example.test")).hash).toBeNull(); // the old password may be somebody else's
  });

  it("keeps link and code after 409 already_member", async () => {
    const { token } = await create({ singleUse: true });
    const c = await start(token, "lea@getu.test");
    expect(code(await confirm(token, c))).toEqual([409, "already_member"]);
    expect([await count("join_link"), await count("join_request")]).toEqual([1, 1]);
    expect(code(await confirm(token, c))).toEqual([409, "already_member"]);
  });

  it("lets exactly one of two parallel confirmations of a single-use link in", async () => {
    const { token } = await create({ singleUse: true });
    const a = await start(token, "a@example.test");
    const b = await start(token, "b@example.test");
    const r = await Promise.all([confirm(token, a), confirm(token, b)]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 404]);
    expect([await persons(), await count("join_link")]).toEqual([1, 0]);
  });

  it("uses an account that somebody else creates during the confirmation", async () => {
    const { token } = await create();
    const c = await start(token, "race@example.test");
    const other = await s.db.connect();
    try {
      await other.query("BEGIN");
      await other.query("INSERT INTO account (email) VALUES ('race@example.test')");
      const answer = confirm(token, c).then((r) => r);
      // The confirmation does not see the uncommitted account, so its own insert waits on the address.
      await vi.waitFor(async () => expect(await count("pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO account%'")).toBe(1));
      await other.query("COMMIT");
      expect((await answer).statusCode).toBe(200);
    } finally {
      other.release();
    }
    expect([await persons(), await count("account WHERE email = 'race@example.test'")]).toEqual([1, 1]);
  });

  it("stops when deleted, expired, suspended or mail is off", async () => {
    const dead = async (token: string, c: string) => {
      for (const r of [await call("GET", `/${token}`), await call("POST", `/${token}`, { email: "x@example.test" }), await confirm(token, c)]) expect(code(r)).toEqual([404, "invite_invalid"]);
    };
    const gone = await create();
    const c1 = await start(gone.token, "d@example.test");
    expect((await lea("DELETE", `/join-links/${gone.id}`)).statusCode).toBe(204);
    await dead(gone.token, c1);

    const link = await create({ validDays: 1 });
    const c2 = await start(link.token, "e@example.test");
    setTransport(null);
    await dead(link.token, c2);
    on();
    await s.db.query("UPDATE club SET status = 'suspended'");
    await dead(link.token, c2);
    expect(code(await lea("GET", "/join-links"))).toEqual([409, "club_suspended"]);
    await s.db.query("UPDATE club SET status = 'active'");
    setNow(new Date(+NOW + 86400_000));
    await dead(link.token, c2);
    expect((await lea("GET", "/join-links")).json()).toEqual([]);
    setNow(NOW);
    expect(await persons()).toBe(0);
  });

  it("keeps a waiting request after the link is deleted; approve joins, refuse sends nothing", async () => {
    const { id, token } = await create({ approval: true, singleUse: true });
    const c = await start(token, "w@example.test");
    expect((await confirm(token, c)).json()).toEqual({ state: "requested" });
    expect([await persons(), await count("join_link")]).toEqual([0, 0]);
    expect((await lea("DELETE", `/join-links/${id}`)).statusCode).toBe(404);
    setNow(new Date(+NOW + 60_000)); // the list is oldest first
    const other = await create({ approval: true });
    expect((await confirm(other.token, await start(other.token, "r@example.test"), "Rolf")).json()).toEqual({ state: "requested" });
    await lea("DELETE", `/join-links/${other.id}`);
    setNow(NOW);

    const list = (await lea("GET", "/join-requests")).json();
    expect(list).toEqual([
      { id: expect.any(String), firstName: "Nora", lastName: "Zyxwvu", email: "w@example.test", role: "coach", requestedAt: NOW.toISOString() },
      expect.objectContaining({ email: "r@example.test" }),
    ]);
    const marco = await as(s.app, "marco", "v2");
    for (const [m, u] of [["GET", "/join-links"], ["GET", "/join-requests"], ["POST", `/join-requests/${list[0].id}/approve`], ["DELETE", `/join-requests/${list[0].id}`]] as const)
      expect(code(await marco(m, u)), u).toEqual([403, "forbidden"]);

    const ok = await lea("POST", `/join-requests/${list[0].id}/approve`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await s.db.query("SELECT last_name, roles FROM person WHERE id = $1", [ok.json().personId])).rows[0]).toEqual({ last_name: "Zyxwvu", roles: ["coach"] });
    expect((await mails("w@example.test")).map((m) => m.kind)).toEqual(["join", "invite"]);
    expect((await lea("DELETE", `/join-requests/${list[1].id}`)).statusCode).toBe(204);
    expect((await mails("r@example.test")).map((m) => m.kind)).toEqual(["join"]);
    expect((await lea("GET", "/join-requests")).json()).toEqual([]);
    const log = JSON.stringify((await s.db.query("SELECT detail FROM audit_log WHERE action LIKE 'join%'")).rows);
    expect(log).not.toMatch(/@example|Zyxwvu|Rolf/);
  });

  it("mails every admin who can log in once when a request starts to wait, without name or address", async () => {
    const admin = (name: string, o: object = {}) => addLogin(s.db, { name, email: `${name}@example.test`, verified: true, roles: "{coach,club_admin}", ...o });
    await admin("second");
    await admin("locked", { locked: true });
    await admin("unverified", { verified: false });
    await admin("nopw", { pw: false });
    await admin("head", { roles: "{coach,head_coach}" });
    const sent = async () => (await s.db.query("SELECT to_addr, text_body, html_body, subject FROM mail_outbox WHERE subject = 'GeTu.club: Anfrage wartet auf Freigabe' ORDER BY to_addr")).rows;
    const to = async () => (await sent()).map((m) => m.to_addr);
    const both = ["lea@getu.test", "second@example.test"];

    const open = await create();
    await confirm(open.token, await start(open.token, "direct@example.test"));
    const { token } = await create({ approval: true });
    const first = await start(token, "nora@example.test");
    expect(await to()).toEqual([]); // nothing without approval, nothing for a typed address
    await confirm(token, first);
    expect(await to()).toEqual(both);
    for (const m of await sent()) {
      expect(m.text_body).toContain(`${s.cfg.publicUrl}/admin/personen`);
      expect(m.subject + m.text_body + m.html_body).not.toMatch(/Nora|Zyxwvu|nora@/);
    }

    setNow(new Date(+NOW + 120_000));
    await confirm(token, await start(token, "nora@example.test"));
    expect(await to()).toEqual(both); // replaces the waiting request
    const [request] = (await lea("GET", "/join-requests")).json();
    await lea("DELETE", `/join-requests/${request.id}`);
    setNow(new Date(+NOW + 240_000));
    await confirm(token, await start(token, "nora@example.test"));
    setNow(NOW);
    expect(await to()).toEqual(both.flatMap((a) => [a, a]));
  });

  it("shows another club's admin nothing", async () => {
    const { id, token } = await create({ approval: true });
    await confirm(token, await start(token, "w@example.test"));
    const request = (await lea("GET", "/join-requests")).json()[0].id;
    const b = (await s.db.query("INSERT INTO club (slug, name) VALUES ('b-join', 'TV Zweitdorf') RETURNING id")).rows[0].id;
    const bea = await addLogin(s.db, { name: "Bea", email: "bea@example.test", verified: true, roles: "{coach,head_coach,club_admin}" });
    await s.db.query("UPDATE person SET club_id = $1 WHERE id = $2", [b, bea.id]);
    const v2 = await as(s.app, "bea@example.test", "v2");
    expect((await v2("GET", "/join-links")).json()).toEqual([]);
    expect((await v2("GET", "/join-requests")).json()).toEqual([]);
    for (const r of [await v2("DELETE", `/join-links/${id}`), await v2("POST", `/join-requests/${request}/approve`), await v2("DELETE", `/join-requests/${request}`)]) expect(code(r)).toEqual([404, "not_found"]);
  });

  it("purges expired links, old codes after a day and waiting requests after 30", async () => {
    await create({ validDays: 1, approval: true });
    const long = await create({ validDays: 30, approval: true });
    await confirm(long.token, await start(long.token, "waits@example.test"));
    const c = await start(long.token, "late@example.test");
    const at = (ms: number) => new Date(+NOW + ms);
    setNow(at(86400_000));
    expect(code(await confirm(long.token, c))).toEqual([404, "invite_invalid"]);
    setNow(NOW);
    await purgeJoins(s.db, at(86400_000));
    expect([await count("join_link"), await count("join_request")]).toEqual([1, 1]);
    await purgeJoins(s.db, at(30 * 86400_000));
    expect([await count("join_link"), await count("join_request")]).toEqual([0, 0]);
  });

  it("limits mails per address, requests per club and per client", async () => {
    const { token } = await create();
    const post = (email: string, ip?: string) => call("POST", `/${token}`, { email }, ip);
    const n = async () => (await mails("o@example.test")).length;
    for (let i = 0; i < 6; i++) {
      setNow(new Date(+NOW + i * 120_000));
      expect((await post("o@example.test")).statusCode).toBe(202);
      expect((await post("o@example.test")).statusCode).toBe(202); // within 60 s
    }
    expect(await n()).toBe(5);
    setNow(NOW);
    await s.db.query("INSERT INTO join_request (link_id, code_hash, email, role, created_at) SELECT gen_random_uuid(), 'x', 'bulk' || i, 'coach', $1 FROM generate_series(1, 55) i", [new Date(+NOW - 600_000)]);
    const full = await post("p@example.test");
    expect([full.statusCode, full.json().code]).toEqual([429, "rate_limited"]);
    await s.db.query("DELETE FROM join_request");
    for (let i = 0; i < 30; i++) expect((await post("q@example.test", "198.51.100.9")).statusCode).toBe(202);
    for (const r of [await post("q@example.test", "198.51.100.9"), await call("POST", `/${token}/confirm`, { code: "x", firstName: "a", lastName: "b" }, "198.51.100.9")]) expect(code(r)).toEqual([429, "rate_limited"]);
    const l = await s.app.inject({ method: "POST", url: "/api/v2/auth/prelogin", payload: { email: "q@example.test" }, headers: { "x-forwarded-for": "198.51.100.9" } });
    expect(l.statusCode).toBe(200);
  });
});
