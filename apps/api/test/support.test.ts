import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { setNow } from "../src/clock.js";
import { u32 } from "../src/crypto.js";
import { withClub } from "../src/db.js";
import { FEATURE_OF_V2 } from "../src/features.js";
import { getSodium, sha256 } from "../src/password.js";
import { chainHash, endExpiredGrants, pruneLogs } from "../src/support.js";
import { login, NOW, setup, keepData } from "./helpers.js";

// ADR 0024 pull request 2: grants, support sessions and their logs on the server (crypto spec §9). The vectors of crypto/vectors/v1/support.json prove the chain and the grant formulas against the generator.
let s: Awaited<ReturnType<typeof setup>>;
let sodium: Awaited<ReturnType<typeof getSodium>>;
const vectors = JSON.parse(readFileSync(new URL("../../../crypto/vectors/v1/support.json", import.meta.url), "utf8"));
const SUPPORT_PK: string = vectors.grant[0].grant.support_pk;
let signer: { publicKey: Uint8Array; privateKey: Uint8Array };
let leaId: string;
let lea: Call;
let pia: { cookie: Record<string, string>; call: Call };

type Call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => ReturnType<typeof s.app.inject>;
const caller = (cookie: Record<string, string>): Call => (method, url, payload) => s.app.inject({ method, url: `/api/v2${url}`, cookies: cookie, payload: payload as any });
const person = async (who: string) => { const { cookie } = await login(s.app, who, "getu-dev", "v2"); return { cookie, call: caller(cookie) }; };

beforeAll(async () => {
  s = await setup();
  s.cfg.supportPk = SUPPORT_PK;
  sodium = await getSodium();
  signer = sodium.crypto_sign_keypair();
  leaId = (await s.db.query("SELECT id FROM account WHERE username = 'lea'")).rows[0].id;
  lea = (await person("lea")).call; // club admin and platform admin of the seeded club
  // The roster says lea is a club_admin with this signing key, and the club has keys at epoch 1.
  await s.db.query("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [leaId, randomBytes(32), signer.publicKey, randomBytes(64), randomBytes(105)]);
  await s.db.query("INSERT INTO club_roster (seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES (1, $1, 'member_added', '{club_admin}', $2, $3, $4, $1)",
    [leaId, randomBytes(32), Buffer.from(JSON.stringify({ s_pk: Buffer.from(signer.publicKey).toString("hex") })), randomBytes(64)]);
  for (const scope of [1, 2, 3, 131]) await s.db.query("INSERT INTO club_scope (scope, epoch) VALUES ($1, 1)", [scope]);
  // A platform admin without any club: the support person.
  await s.db.query("INSERT INTO account (email, email_verified_at, password_hash, platform_admin) SELECT 'pia@getu.test', now(), password_hash, true FROM account WHERE username = 'marco'");
  pia = await person("pia@getu.test");
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

const sortDeep = (v: any): any => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sortDeep(x)])) : v);
const canon = (o: object) => JSON.stringify(sortDeep(o));
const cat = (...p: (string | Uint8Array)[]) => Buffer.concat(p.map((x) => (typeof x === "string" ? Buffer.from(x) : x)));
const u16 = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const hash32 = (b: Uint8Array) => Buffer.from(sodium.crypto_generichash(32, b, null));
const UNTIL = "2026-11-15T11:00:00Z"; // NOW (2026-11-14T11:00:00Z) plus 24 hours

const wrapFor = (grantId: string, scope: number, epoch: number, o: { wrapped?: Buffer } = {}) => {
  const wrapped = o.wrapped ?? Buffer.concat([Buffer.from([1]), randomBytes(80)]);
  const sig = sodium.crypto_sign_detached(cat("getu/v1/grant-wrap|", u16(s.clubId), u16(grantId), Buffer.from([scope]), u32(epoch), hash32(wrapped)), signer.privateKey);
  return { scope, epoch, wrapped: b64(wrapped), sig: b64(sig) };
};
/** A grant as an admin's client builds it, signed with the roster's key; `o` breaks one part. */
const body = (o: { id?: string; scopes?: number[]; until?: string; reason?: string; pk?: string; raw?: string; wraps?: ReturnType<typeof wrapFor>[]; key?: { privateKey: Uint8Array } } = {}) => {
  const id = o.id ?? randomUUID();
  const scopes = o.scopes ?? [1, 2];
  const raw = o.raw ?? canon({ grant_id: id, scopes, until: o.until ?? UNTIL, reason: o.reason ?? "Hilfe bei der Mitgliederliste", support_pk: o.pk ?? SUPPORT_PK });
  const sig = sodium.crypto_sign_detached(cat("getu/v1/grant|", u16(s.clubId), raw), (o.key ?? signer).privateKey);
  return { id, scopes, body: { grant: b64(Buffer.from(raw)), sig: b64(sig), wraps: o.wraps ?? scopes.map((sc) => wrapFor(id, sc, 1)) } };
};
const grant = async (o: Parameters<typeof body>[0] = {}) => {
  const g = body(o);
  const r = await lea("POST", "/club/grants", g.body);
  expect(r.statusCode, r.body).toBe(201);
  return { ...g, res: r };
};

/** Every entry of a log is the next one's predecessor: `seq` counts on, `prev_hash` and `hash` follow the formula, from the anchor (or 32 zero bytes) on. */
const verify = async (table: "club_grant_log" | "club_support_access_log", log: "grant" | "access") => {
  const a = (await s.db.query("SELECT seq, hash FROM club_log_anchor WHERE log = $1 AND club_id = $2", [log, s.clubId])).rows[0];
  let prev: Buffer = a?.hash ?? Buffer.alloc(32);
  let seq = a ? Number(a.seq) : 0;
  const rows = (await s.db.query(`SELECT seq, entry, hash FROM ${table} WHERE club_id = $1 ORDER BY seq`, [s.clubId])).rows;
  for (const r of rows) {
    const e = JSON.parse(r.entry);
    expect([e.seq, e.prev_hash, r.entry]).toEqual([++seq, prev.toString("hex"), canon(e)]);
    expect(r.hash.equals(chainHash(sodium, prev, r.entry))).toBe(true);
    prev = r.hash;
  }
  return rows.map((r) => JSON.parse(r.entry));
};
const accessRows = async () => (await s.db.query("SELECT entry FROM club_support_access_log WHERE club_id = $1 ORDER BY seq", [s.clubId])).rows.map((r) => JSON.parse(r.entry));
const open = async (g: { id: string }, who = pia) => {
  const r = await who.call("POST", "/support/session", { grantId: g.id });
  expect(r.statusCode, r.body).toBe(200);
  return r;
};

describe("the chain", () => {
  it("is BLAKE2b-256(prev_hash || entry) over the canonical JSON, as the generator wrote it", () => {
    for (const log of [vectors.grant_log, vectors.access_log]) {
      let prev = Buffer.alloc(32);
      for (const v of log.entries) {
        expect(canon(v.entry)).toBe(Buffer.from(v.canonical, "hex").toString());
        expect(v.entry.prev_hash).toBe(prev.toString("hex"));
        prev = chainHash(sodium, prev, Buffer.from(v.canonical, "hex").toString());
        expect(prev.toString("hex")).toBe(v.hash);
      }
      // after pruning two entries the first remaining one names the anchor
      const p = log.pruned;
      expect(p.entries[0].entry.prev_hash).toBe(p.anchor.hash);
      expect(chainHash(sodium, Buffer.from(p.anchor.hash, "hex"), Buffer.from(p.entries[0].canonical, "hex").toString()).toString("hex")).toBe(p.entries[0].hash);
    }
  });
});

describe("POST /club/grants", () => {
  it("stores the signed grant, its wraps and a chained log entry, and lists it as active", async () => {
    const g = await grant({ scopes: [1, 3] });
    const entry = JSON.parse(Buffer.from(g.res.json().entry, "base64url").toString());
    expect(Object.keys(entry)).toEqual(["account_id", "at", "grant", "grant_id", "kind", "prev_hash", "seq", "sig"]);
    expect(entry).toMatchObject({ kind: "grant", grant_id: g.id, account_id: leaId, at: "2026-11-14T11:00:00Z", grant: { scopes: [1, 3], until: UNTIL } });
    expect(g.res.json()).toMatchObject({ seq: entry.seq, personId: expect.any(String) });
    expect((await s.db.query("SELECT scope FROM club_grant_wrap WHERE grant_id = $1 ORDER BY scope", [g.id])).rows.map((r) => r.scope)).toEqual([1, 3]);
    await verify("club_grant_log", "grant");
    const list = (await lea("GET", "/club/grants")).json();
    expect(list.entries.map((e: any) => e.seq)).toContain(entry.seq);
    expect(list.anchor).toBeNull();
    expect(list.active).toContainEqual({ grantId: g.id, scopes: [1, 3], until: UNTIL, reason: "Hilfe bei der Mitgliederliste", grantedBy: leaId });
    expect((await lea("GET", `/club/grants?after=${entry.seq}`)).json().entries).toEqual([]);
  });

  it("refuses what the rules of spec §9 refuse: 400 validation", async () => {
    const id = randomUUID();
    const w = (scopes: number[]) => scopes.map((sc) => wrapFor(id, sc, 1));
    const canonGrant = { grant_id: id, scopes: [1], until: UNTIL, reason: "x", support_pk: SUPPORT_PK };
    const cases: [string, Parameters<typeof body>[0]][] = [
      ["not canonical", { id, raw: JSON.stringify(canonGrant, null, 1) }],
      ["a key too many", { id, raw: canon({ ...canonGrant, extra: 1 }) }],
      ["a key missing", { id, raw: canon({ grant_id: id, scopes: [1], until: UNTIL, reason: "x" }) }],
      ["no scope", { id, scopes: [], wraps: w([1]) }],
      ["scopes unsorted", { id, scopes: [2, 1], wraps: w([1, 2]) }],
      ["scopes repeated", { id, scopes: [1, 1], wraps: w([1]) }],
      ["scope 131", { id, scopes: [131], wraps: w([1]) }],
      ["until in the past", { id, until: "2026-11-14T10:59:59Z" }],
      ["until at now", { id, until: "2026-11-14T11:00:00Z" }],
      ["until past 7 days and a minute", { id, until: "2026-11-21T11:01:01Z" }],
      ["until with a fraction", { id, until: "2026-11-15T11:00:00.000Z" }],
      ["no reason", { id, reason: "" }],
      ["untrimmed reason", { id, reason: " x" }],
      ["reason of 501 characters", { id, reason: "x".repeat(501) }],
      ["another support key", { id, pk: "11".repeat(32) }],
      ["uppercase grant id", { id: id.toUpperCase() }],
      ["a wrap missing", { id, scopes: [1, 2], wraps: w([1]) }],
      ["a wrap too many", { id, scopes: [1], wraps: w([1, 2]) }],
      ["a wrap twice", { id, scopes: [1, 2], wraps: [...w([1]), ...w([1])] }],
      ["a wrap of 80 bytes", { id, scopes: [1], wraps: [wrapFor(id, 1, 1, { wrapped: Buffer.concat([Buffer.from([1]), randomBytes(79)]) })] }],
      ["a wrap of suite 2", { id, scopes: [1], wraps: [wrapFor(id, 1, 1, { wrapped: Buffer.concat([Buffer.from([2]), randomBytes(80)]) })] }],
      ["a wrap signed for another grant", { id, scopes: [1], wraps: [wrapFor(randomUUID(), 1, 1)] }],
    ];
    for (const [name, o] of cases) {
      const r = await lea("POST", "/club/grants", body(o).body);
      expect([name, r.statusCode, r.json().code]).toEqual([name, 400, "validation"]);
    }
    expect((await lea("POST", "/club/grants", { ...body().body, wraps: [{ ...wrapFor(id, 1, 1), scope: 131 }] })).statusCode).toBe(400);
  });

  it("is 409 key_epoch_stale for a wrap of another epoch and 409 id_taken for a grant id the log has, an ended one included", async () => {
    const id = randomUUID();
    const stale = await lea("POST", "/club/grants", body({ id, scopes: [1], wraps: [wrapFor(id, 1, 2)] }).body);
    expect([stale.statusCode, stale.json().code]).toEqual([409, "key_epoch_stale"]);
    const g = await grant({ id });
    const again = await lea("POST", "/club/grants", g.body);
    expect([again.statusCode, again.json().code]).toEqual([409, "id_taken"]);
    expect((await lea("DELETE", `/club/grants/${id}`)).statusCode).toBe(204);
    expect((await lea("POST", "/club/grants", g.body)).json().code).toBe("id_taken"); // a signed grant is never accepted twice
  });

  it("is 409 id_taken for a grant id another club has", async () => {
    const id = randomUUID();
    const other = randomUUID();
    await s.db.query("INSERT INTO club (id, slug, name) VALUES ($1, 'fremd', 'Fremd')", [other]);
    await withClub(s.db, other, (c) => c.query("INSERT INTO club_grant_log (seq, kind, grant_id, at, entry, hash) VALUES (1, 'grant', $1, now(), '{}', $2)", [id, randomBytes(32)]));
    const r = await lea("POST", "/club/grants", body({ id }).body);
    expect([r.statusCode, r.json().code]).toEqual([409, "id_taken"]);
  });

  it("is 403 forbidden for a signer the roster does not list as club_admin and for a signature that does not verify", async () => {
    const other = sodium.crypto_sign_keypair();
    const r = await lea("POST", "/club/grants", body({ key: other }).body); // lea's roster key is another one
    expect([r.statusCode, r.json().code]).toEqual([403, "forbidden"]);
    // an admin the roster has as coach
    await s.db.query("INSERT INTO club_roster (seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES (2, $1, 'role_changed', '{coach}', $2, $3, $4, $1)", [leaId, randomBytes(32), Buffer.from(JSON.stringify({ s_pk: Buffer.from(signer.publicKey).toString("hex") })), randomBytes(64)]);
    try {
      expect((await lea("POST", "/club/grants", body().body)).json().code).toBe("forbidden");
    } finally {
      await s.db.query("DELETE FROM club_roster WHERE seq = 2");
    }
  });

  it("accepts the grant of the vectors (their club, key, clock and epochs) and refuses a wrap signed for another grant", async () => {
    const v = vectors.grant[0];
    const club = [v.club_id.slice(0, 8), v.club_id.slice(8, 12), v.club_id.slice(12, 16), v.club_id.slice(16, 20), v.club_id.slice(20)].join("-");
    await s.db.query("INSERT INTO club (id, slug, name) VALUES ($1, 'vektor', 'Vektor')", [club]);
    const token = randomBytes(32).toString("base64url");
    const acc = await withClub(s.db, club, async (c) => {
      const a = (await c.query("INSERT INTO account (username) VALUES ('vektor-admin') RETURNING id")).rows[0].id;
      await c.query("INSERT INTO person (name, account_id, roles, section) VALUES ('Vera', $1, '{club_admin}', 'Tu')", [a]);
      await c.query("INSERT INTO account_key (account_id, suite, x_pk, s_pk, sig, seal_amk) VALUES ($1, 1, $2, $3, $4, $5)", [a, randomBytes(32), Buffer.from(v.signer_pk, "hex"), randomBytes(64), randomBytes(105)]);
      await c.query("INSERT INTO club_roster (seq, account_id, kind, roles, x_pk, entry, sig, signer_account_id) VALUES (1, $1, 'member_added', '{club_admin}', $2, $3, $4, $1)", [a, randomBytes(32), Buffer.from(JSON.stringify({ s_pk: v.signer_pk })), randomBytes(64)]);
      await c.query("INSERT INTO club_scope (scope, epoch) VALUES (1, 1), (2, 258)");
      await c.query("INSERT INTO login_session (token_hash, account_id, club_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')", [sha256(token), a, club]);
      return a;
    });
    const wraps = vectors.grant_wrap.filter((w: any) => w.grant_id === v.grant.grant_id && !w.fails).map((w: any) => ({ scope: w.scope, epoch: w.epoch, wrapped: b64(Buffer.from(w.wrapped, "hex")), sig: b64(Buffer.from(w.sig, "hex")) }));
    expect(wraps.map((w: any) => w.scope)).toEqual([1, 2]);
    const post = (w = wraps) => caller({ getu_session: token })("POST", "/club/grants", { grant: b64(Buffer.from(v.canonical, "hex")), sig: b64(Buffer.from(v.sig, "hex")), wraps: w });
    setNow(new Date("2026-03-01T09:00:00Z"));
    try {
      // a wrap whose signature is another scope's, and the vector whose epoch changed under its signature
      const bad = await post([wraps[0], { ...wraps[1], sig: wraps[0].sig }]);
      expect([bad.statusCode, bad.json().code]).toEqual([400, "validation"]);
      const stale = vectors.grant_wrap.find((w: any) => w.name === "grant_wrap_wrong_epoch");
      expect((await post([wraps[0], { scope: 2, epoch: 259, wrapped: b64(Buffer.from(stale.wrapped, "hex")), sig: b64(Buffer.from(stale.sig, "hex")) }])).statusCode).toBe(400);
      s.cfg.supportPk = "00".repeat(32);
      expect((await post()).statusCode).toBe(400);
      s.cfg.supportPk = SUPPORT_PK;
      const ok = await post();
      expect(ok.statusCode, ok.body).toBe(201);
      expect(JSON.parse(Buffer.from(ok.json().entry, "base64url").toString())).toMatchObject({ account_id: acc, grant: v.grant, sig: v.sig, seq: 1, prev_hash: "0".repeat(64) });
    } finally {
      setNow(NOW);
    }
  });
});

describe("ending a grant", () => {
  it("appends one end entry, deletes the wraps and marks the scopes for rotation; a second end and an unknown grant change nothing", async () => {
    const g = await grant({ scopes: [1, 3] });
    await s.db.query("UPDATE club_scope SET rotate = false WHERE club_id = $1", [s.clubId]);
    const before = (await s.db.query("SELECT count(*)::int AS n FROM club_grant_log WHERE club_id = $1", [s.clubId])).rows[0].n;
    expect((await lea("DELETE", `/club/grants/${g.id}`)).statusCode).toBe(204);
    expect((await lea("DELETE", `/club/grants/${g.id}`)).statusCode).toBe(204);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_grant_log WHERE club_id = $1", [s.clubId])).rows[0].n).toBe(before + 1);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_grant_wrap WHERE grant_id = $1", [g.id])).rows[0].n).toBe(0);
    expect((await s.db.query("SELECT scope FROM club_scope WHERE rotate AND club_id = $1 ORDER BY scope", [s.clubId])).rows.map((r) => r.scope)).toEqual([1, 3]);
    const log = await verify("club_grant_log", "grant");
    expect(log.at(-1)).toMatchObject({ kind: "end", grant_id: g.id, account_id: leaId });
    expect(Object.keys(log.at(-1)).sort()).toEqual(["account_id", "at", "grant_id", "kind", "prev_hash", "seq"]);
    expect((await lea("DELETE", `/club/grants/${randomUUID()}`)).statusCode).toBe(404);
    expect((await lea("GET", "/club/grants")).json().active.map((a: any) => a.grantId)).not.toContain(g.id);
  });

  it("unbinds the support sessions of the grant when it ends by DELETE and by expiry", async () => {
    const bind = async (id: string) => {
      const t = randomBytes(32).toString("base64url");
      await s.db.query("INSERT INTO login_session (token_hash, account_id, club_id, support_grant_id, expires_at) SELECT $1, id, $2, $3, now() + interval '1 day' FROM account WHERE email = 'pia@getu.test'", [sha256(t), s.clubId, id]);
      return sha256(t);
    };
    const row = async (h: string) => (await s.db.query("SELECT support_grant_id, club_id FROM login_session WHERE token_hash = $1", [h])).rows[0];
    const a = await grant({ scopes: [1] });
    const ha = await bind(a.id);
    expect((await row(ha)).support_grant_id).toBe(a.id);
    expect((await lea("DELETE", `/club/grants/${a.id}`)).statusCode).toBe(204);
    expect(await row(ha)).toEqual({ support_grant_id: null, club_id: null });
    const b = await grant({ scopes: [1] });
    const hb = await bind(b.id);
    await endExpiredGrants(s.appDb, new Date("2026-11-15T11:00:00Z"));
    expect(await row(hb)).toEqual({ support_grant_id: null, club_id: null });
  });

  it("the expiry worker writes the end entry of an expired grant with no account", async () => {
    const g = await grant({ scopes: [2] });
    await endExpiredGrants(s.appDb, NOW);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_grant_wrap WHERE grant_id = $1", [g.id])).rows[0].n).toBe(1); // not yet
    const later = new Date("2026-11-15T11:00:00Z");
    await endExpiredGrants(s.appDb, later);
    await endExpiredGrants(s.appDb, later);
    const ends = (await verify("club_grant_log", "grant")).filter((e) => e.kind === "end" && e.grant_id === g.id);
    expect(ends).toEqual([expect.objectContaining({ account_id: null, at: "2026-11-15T11:00:00Z" })]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_grant_wrap WHERE grant_id = $1", [g.id])).rows[0].n).toBe(0);
  });
});

describe("a support session", () => {
  it("is for platform admins only, and answers with the signed grant and its wraps", async () => {
    const g = await grant({ scopes: [1, 2] });
    const coach = await person("marco");
    expect((await coach.call("POST", "/support/session", { grantId: g.id })).statusCode).toBe(403);
    expect((await coach.call("GET", "/support/grants")).statusCode).toBe(403);
    expect((await pia.call("POST", "/support/session", { grantId: randomUUID() })).statusCode).toBe(404);
    expect((await pia.call("GET", "/support/session")).statusCode).toBe(404);
    const list = (await pia.call("GET", "/support/grants")).json();
    expect(list.find((x: any) => x.grantId === g.id)).toMatchObject({ clubId: s.clubId, clubName: expect.any(String), scopes: [1, 2], grantedBy: leaId });
    const r = (await open(g)).json();
    expect(r).toMatchObject({ clubId: s.clubId, active: true, signerAccountId: leaId });
    expect(Buffer.from(r.grant, "base64url").toString()).toBe(Buffer.from(g.body.grant, "base64url").toString());
    expect(r.sig).toBe(g.body.sig);
    expect(r.wraps).toEqual(g.body.wraps);
    expect((await pia.call("GET", "/support/session")).json()).toEqual(r);
    expect((await pia.call("DELETE", "/support/session")).statusCode).toBe(204);
  });

  it("ends with the platform admin: a removed one reads nothing through the old session", async () => {
    const g = await grant({ scopes: [1] });
    const id = (await s.db.query("INSERT INTO account (email, email_verified_at, password_hash, platform_admin) SELECT 'rex@getu.test', now(), password_hash, true FROM account WHERE username = 'marco' RETURNING id")).rows[0].id;
    const rex = await person("rex@getu.test");
    await open(g, rex);
    expect((await rex.call("GET", "/people")).statusCode).toBe(200);
    await s.db.query("UPDATE account SET platform_admin = false WHERE id = $1", [id]);
    expect((await rex.call("GET", "/people")).statusCode).toBe(403);
    await s.db.query("UPDATE account SET platform_admin = true WHERE id = $1", [id]);
    expect((await lea("DELETE", `/platform/admins/${id}`)).statusCode).toBe(204);
    expect((await rex.call("GET", "/people")).statusCode).toBe(401);
  });

  it("allows only club operations, GET /me and the session routes; everything else is 403 forbidden before the handler, and logged", async () => {
    const g = await grant({ scopes: [1] });
    const p = await person("pia@getu.test");
    const before = (await accessRows()).length;
    await open(g, p);
    const me = (await p.call("GET", "/me")).json();
    expect(me).toMatchObject({ platformAdmin: true, club: { id: s.clubId } });
    expect((await p.call("GET", "/people")).statusCode).toBe(200);
    const id = randomUUID();
    const refused: [string, string, string][] = [["GET", "/club/reseal", "/club/reseal"], ["GET", "/calendar/feeds", "/calendar/feeds"], ["GET", "/platform/clubs", "/platform/clubs"], ["GET", "/me/clubs", "/me/clubs"], ["GET", "/support/grants", "/support/grants"], ["PUT", "/me/club", "/me/club"], ["POST", "/people", "/people"],
      ["POST", "/support/session", "/support/session"], ["POST", "/account/deletion", "/account/deletion"], ["PATCH", "/settings", "/settings"], ["DELETE", `/people/${id}`, "/people/:id"], ["POST", "/club/grants", "/club/grants"], ["DELETE", `/club/grants/${g.id}`, "/club/grants/:id"]];
    for (const [m, u] of refused) {
      const r = await p.call(m as any, u, m === "GET" || m === "DELETE" ? undefined : {});
      expect([m, u, r.statusCode, r.json().code]).toEqual([m, u, 403, "forbidden"]);
    }
    expect((await s.db.query("SELECT 1 FROM club_grant_log WHERE kind = 'end' AND grant_id = $1", [g.id])).rowCount).toBe(0); // the DELETE never reached its handler
    const rows = (await verify("club_support_access_log", "access")).slice(before);
    expect(rows.map((e) => `${e.method} ${e.route} ${e.status}`)).toEqual(["GET /me 200", "GET /people 200", ...refused.map(([m, , route]) => `${m} ${route} 403`)]);
    expect(rows[0]).toMatchObject({ grant_id: g.id, account_name: "pia@getu.test", params: {}, query: [], rows: 1 });
    expect(Object.keys(rows[0]).sort()).toEqual(["account_id", "account_name", "at", "grant_id", "method", "params", "prev_hash", "query", "route", "rows", "seq", "status"]);
    expect(rows[1].rows).toBeGreaterThan(1); // the people of the club: the length of the array
    expect(rows.at(-1)).toMatchObject({ method: "DELETE", route: "/club/grants/:id", params: { id: g.id }, status: 403, rows: 0 });
    await p.call("DELETE", "/support/session");
  });

  it("reads as club_admin, js_coach only with scope 3, and sees no other club", async () => {
    const other = (await s.db.query("INSERT INTO club (slug, name) VALUES ('anderer', 'Anderer Verein') RETURNING id")).rows[0].id;
    await withClub(s.db, other, (c) => c.query("INSERT INTO person (name, roles, section) VALUES ('Fremd', '{coach}', 'Tu')"));
    const p = await person("pia@getu.test");
    await open(await grant({ scopes: [1] }), p);
    expect((await p.call("GET", "/js/courses")).statusCode).toBe(403); // js_coach needs scope 3
    const names = (await p.call("GET", "/people")).json().map((x: any) => x.name);
    expect(names).not.toContain("Fremd");
    expect(names.length).toBeGreaterThan(3);
    await p.call("DELETE", "/support/session");
    await open(await grant({ scopes: [3] }), p);
    expect((await p.call("GET", "/js/courses")).statusCode).not.toBe(403);
    await p.call("DELETE", "/support/session");
  });

  it("logs a request without query values, bodies or headers", async () => {
    const p = await person("pia@getu.test");
    const before = (await accessRows()).length;
    await open(await grant({ scopes: [1] }), p);
    await p.call("GET", `/people?zeta=geheim-1&alpha=geheim-2`);
    const row = (await s.db.query("SELECT entry FROM club_support_access_log WHERE club_id = $1 ORDER BY seq DESC LIMIT 1", [s.clubId])).rows[0].entry;
    expect(row).not.toContain("geheim");
    expect(JSON.parse(row)).toMatchObject({ query: ["alpha", "zeta"], route: "/people" });
    expect((await accessRows()).length).toBe(before + 1);
    await p.call("DELETE", "/support/session");
  });

  it("walks every GET of the v2 route table without changing a club row or answering 500, and logs each authenticated one", async () => {
    const g = await grant({ scopes: [1, 2, 3] });
    const p = await person("pia@getu.test");
    await open(g, p);
    const tables = (await s.db.query("SELECT table_name AS t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'club_id' AND table_name <> 'club_support_access_log'")).rows.map((r) => r.t as string);
    const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await s.db.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '' ORDER BY x::text), '')) AS h FROM ${t} x`)).rows[0]])));
    const before = await snapshot();
    const uuid = randomUUID();
    const unlogged: string[] = [];
    for (const key of Object.keys(FEATURE_OF_V2).filter((k) => k.startsWith("GET ")).sort()) {
      const n = (await accessRows()).length;
      const r = await p.call("GET", key.slice(4).replace(/\{\w+\}/g, uuid));
      expect([key, r.statusCode === 500]).toEqual([key, false]);
      const added = (await accessRows()).length - n;
      if (added === 0) unlogged.push(key);
      else expect([key, added]).toEqual([key, 1]);
    }
    expect(await snapshot()).toEqual(before);
    // only the routes without a session at all (public, or a platform token; they read no club data) leave no row
    expect(unlogged).toEqual(["GET /auth/invites/{token}", "GET /auth/join-links/{token}", "GET /auth/registrations/{token}", "GET /feedback-export", "GET /feedback-export/{id}/screenshot", "GET /healthz", "GET /public/login-page"]);
    await verify("club_support_access_log", "access");
    await p.call("DELETE", "/support/session");
  });

  it("chains the log of concurrent requests", async () => {
    const p = await person("pia@getu.test");
    await open(await grant({ scopes: [1] }), p);
    const before = (await accessRows()).length;
    expect((await Promise.all(Array.from({ length: 20 }, () => p.call("GET", "/people")))).every((r) => r.statusCode === 200)).toBe(true);
    expect((await verify("club_support_access_log", "access")).length).toBe(before + 20);
    await p.call("DELETE", "/support/session");
  });

  it("leaving the session and logging out each commit with their own log row", async () => {
    const p = await person("pia@getu.test");
    const g = await grant({ scopes: [1] });
    await open(g, p);
    const n = (await accessRows()).length;
    expect((await p.call("DELETE", "/support/session")).statusCode).toBe(204);
    expect((await accessRows()).slice(n)).toEqual([expect.objectContaining({ method: "DELETE", route: "/support/session", status: 204, grant_id: g.id })]);
    expect((await p.call("GET", "/people")).json().code).toBe("club_required");
    expect((await p.call("DELETE", "/support/session")).statusCode).toBe(204); // without a binding
    expect((await accessRows()).length).toBe(n + 1);
    await open(g, p);
    expect((await p.call("DELETE", "/auth/session")).statusCode).toBe(204);
    expect((await accessRows()).at(-1)).toMatchObject({ method: "DELETE", route: "/auth/session", status: 204 });
    expect((await p.call("GET", "/me")).statusCode).toBe(401);
  });

  it("refuses an expired grant before the worker ran, an ended one at once, and shows the session as inactive", async () => {
    const p = await person("pia@getu.test");
    const g = await grant({ scopes: [1, 2] });
    await open(g, p);
    setNow(new Date("2026-11-15T11:00:00Z")); // from `until` on
    try {
      const r = await p.call("GET", "/people");
      expect([r.statusCode, r.json().code]).toEqual([403, "support_inactive"]);
      expect((await accessRows()).at(-1)).toMatchObject({ route: "/people", status: 403 });
      expect((await p.call("GET", "/support/session")).json()).toMatchObject({ active: false });
      expect((await p.call("GET", "/me")).json().club).toBeNull();
      expect((await p.call("GET", "/club/reseal")).json().code).toBe("forbidden"); // not support_inactive
      expect((await p.call("POST", "/people", {})).json().code).toBe("forbidden");
      expect((await pia.call("POST", "/support/session", { grantId: g.id })).json().code).toBe("support_inactive");
    } finally {
      setNow(NOW);
    }
    expect((await p.call("GET", "/people")).statusCode).toBe(200);
    expect((await lea("DELETE", `/club/grants/${g.id}`)).statusCode).toBe(204); // ended: the session is unbound at once
    expect((await p.call("GET", "/people")).json().code).toBe("club_required");
    expect((await p.call("GET", "/support/session")).statusCode).toBe(404);
  });

  it("a log row that cannot be written turns the answer into 500 without a body, and the unbinding is not committed without its row", async () => {
    const p = await person("pia@getu.test");
    const g = await grant({ scopes: [1] });
    await open(g, p);
    await s.db.query("REVOKE INSERT ON club_support_access_log FROM getu_app");
    try {
      const r = await p.call("GET", "/people");
      expect([r.statusCode, r.body]).toEqual([500, ""]);
      expect((await p.call("DELETE", "/support/session")).statusCode).toBe(500);
    } finally {
      await s.db.query("GRANT INSERT ON club_support_access_log TO getu_app");
    }
    expect((await s.db.query("SELECT support_grant_id FROM login_session WHERE support_grant_id = $1", [g.id])).rowCount).toBe(1);
    expect((await p.call("DELETE", "/support/session")).statusCode).toBe(204);
  });
});

describe("retention", () => {
  const old = (seq: number, at: string, log = "club_grant_log") =>
    s.db.query(`INSERT INTO ${log} (seq, at, entry, hash, ${log === "club_grant_log" ? "kind, grant_id" : "grant_id, account_id"}) VALUES ($1, $2, $3, $4, ${log === "club_grant_log" ? "'end', $5" : "$5, $5"})`,
      [seq, at, `{"seq":${seq}}`, randomBytes(32), randomUUID()]);

  it("deletes the prefix of entries older than 2 years that a younger one does not follow, and anchors its last entry, also when the clock stepped back", async () => {
    // a clean log in which the clock steps back between entry 2 and 3
    await s.db.query("DELETE FROM club_grant_wrap WHERE club_id = $1", [s.clubId]);
    await s.db.query("DELETE FROM club_grant_log WHERE club_id = $1", [s.clubId]);
    await old(1, "2024-01-01T00:00:00Z");
    await old(2, "2026-06-01T00:00:00Z");
    await old(3, "2024-01-02T00:00:00Z");
    await pruneLogs(s.db, NOW);
    expect((await s.db.query("SELECT seq FROM club_grant_log WHERE club_id = $1 ORDER BY seq", [s.clubId])).rows.map((r) => Number(r.seq))).toEqual([2, 3]);
    expect((await s.db.query("SELECT seq, log FROM club_log_anchor WHERE club_id = $1", [s.clubId])).rows.map((r) => [Number(r.seq), r.log])).toEqual([[1, "grant"]]);
  });

  it("keeps a verifiable chain: all entries pruned, the next one continues from the anchor", async () => {
    await s.db.query("DELETE FROM club_grant_log WHERE club_id = $1", [s.clubId]);
    await s.db.query("DELETE FROM club_log_anchor WHERE club_id = $1", [s.clubId]);
    await s.db.query("DELETE FROM club_support_access_log WHERE club_id = $1", [s.clubId]);
    setNow(new Date("2024-01-01T10:00:00Z"));
    try {
      for (let i = 0; i < 3; i++) {
        const g = await grant({ until: `2024-01-0${i + 2}T10:00:00Z`, scopes: [1] });
        expect((await lea("DELETE", `/club/grants/${g.id}`)).statusCode).toBe(204);
      }
    } finally {
      setNow(NOW);
    }
    await verify("club_grant_log", "grant");
    const last = (await s.db.query("SELECT seq, hash FROM club_grant_log WHERE club_id = $1 ORDER BY seq DESC LIMIT 1", [s.clubId])).rows[0];
    await pruneLogs(s.db, NOW);
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_grant_log WHERE club_id = $1", [s.clubId])).rows[0].n).toBe(0);
    expect((await lea("GET", "/club/grants")).json()).toMatchObject({ entries: [], anchor: { seq: Number(last.seq), hash: b64(last.hash) } });
    await grant({ scopes: [2] });
    const rows = await verify("club_grant_log", "grant");
    expect(rows).toEqual([expect.objectContaining({ seq: Number(last.seq) + 1, prev_hash: last.hash.toString("hex") })]);
    // the support log prunes the same way
    await old(1, "2024-01-01T00:00:00Z", "club_support_access_log");
    await old(2, "2024-01-02T00:00:00Z", "club_support_access_log");
    await pruneLogs(s.db, NOW);
    expect((await s.db.query("SELECT seq FROM club_log_anchor WHERE log = 'access' AND club_id = $1", [s.clubId])).rows[0].seq).toBe("2");
    await pruneLogs(s.db, NOW); // nothing more to do
    expect((await s.db.query("SELECT count(*)::int AS n FROM club_log_anchor WHERE club_id = $1", [s.clubId])).rows[0].n).toBe(2);
  });

  it("is beyond the API role: no update or delete of a log, no write of the anchor", async () => {
    for (const sql of [
      "UPDATE club_grant_log SET kind = kind", "DELETE FROM club_grant_log", "UPDATE club_support_access_log SET at = at", "DELETE FROM club_support_access_log",
      "INSERT INTO club_log_anchor (log, seq, hash) VALUES ('grant', 1, '\\x00')", "UPDATE club_log_anchor SET seq = seq", "DELETE FROM club_log_anchor", "UPDATE club_grant_wrap SET epoch = epoch",
    ]) await expect(withClub(s.appDb, s.clubId, (c) => c.query(sql)), sql).rejects.toThrow(/permission denied/);
  });
});
