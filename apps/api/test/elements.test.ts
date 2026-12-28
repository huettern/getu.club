import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkPictograms, diffElements, type ElementsFile, type El, type StoredEl } from "../src/elements.js";
import { addLogin, as, catalogueV1, haveCatalogue, keepData, login as loginAs, setup } from "./helpers.js";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`pic${n}`)]);
const webp = (n: number) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from(`t${n}`)]);

/** n elements, each with its own tiny pictogram (ids 1..n); `without` elements get none. */
function mk(n: number, without = 0): ElementsFile {
  const f: ElementsFile = { schemaVersion: 3, elements: [], pictograms: {}, thumbnails: {} };
  for (let i = 1; i <= n; i++) {
    const p = i > n - without ? null : sha(png(i));
    if (p) { f.pictograms[p] = png(i).toString("base64"); f.thumbnails[p] = webp(i).toString("base64"); }
    f.elements.push({ id: i, title: `Element ${i}`, apparatus: "Bo", difficulty: "SW4", levels: ["K1-P", "K2-P"], groups: ["G"], criteria: ["c"], pictogram: p });
  }
  return f;
}
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const stored = (els: El[], withdrawn = false): StoredEl[] => els.map((e) => ({ ...clone(e), withdrawn }));

describe.skipIf(!haveCatalogue)("diffElements with the real catalogue", () => {
  const real = (haveCatalogue ? JSON.parse(readFileSync(new URL("../../../seed/stv-elements/elements.json", import.meta.url), "utf8")) : { elements: [] }) as ElementsFile;
  const els = real.elements;
  const same = () => stored(els);
  const one = (change: (e: StoredEl) => void, i = 5) => { const s = same(); change(s[i]); return diffElements(s, real); };

  it("everything is created against an empty table", () => {
    const d = diffElements([], real);
    expect(els).toHaveLength(888);
    expect(d.summary).toEqual({ created: 888, changed: 0, withdrawn: 0, restored: 0, unchanged: 0 });
    expect(d.items.every((i) => i.action === "create")).toBe(true);
  });

  it("its own content lists nothing and the token is stable", () => {
    const d = diffElements(same(), real, "abc");
    expect(d.items).toEqual([]);
    expect(d.summary.unchanged).toBe(888);
    expect(diffElements(same(), real, "abc").token).toBe(d.token);
    expect(diffElements(same(), real, "abd").token).not.toBe(d.token);
  });

  it.each([
    ["title", (e: StoredEl) => (e.title += "x")],
    ["apparatus", (e: StoredEl) => (e.apparatus = e.apparatus === "RE" ? "BA" : "RE")],
    ["difficulty", (e: StoredEl) => (e.difficulty = "SW9")],
    ["levels", (e: StoredEl) => (e.levels = [...e.levels, "B"])],
    ["groups", (e: StoredEl) => (e.groups = [...e.groups, "Neu"])],
    ["criteria", (e: StoredEl) => (e.criteria = [...e.criteria, "Neu"])],
    ["pictogram", (e: StoredEl) => (e.pictogram = "0".repeat(64))],
  ] as const)("a changed %s is one update with exactly that change", (field, change) => {
    const s = same(), before = clone(s[5]);
    change(s[5]);
    const d = diffElements(s, real);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({ action: "update", id: els[5].id, title: els[5].title, apparatus: els[5].apparatus });
    expect(d.items[0].changes).toEqual([{ field, from: s[5][field], to: before[field] }]);
  });

  it("withdraw, no double listing, restore, restore with changes", () => {
    const without = { elements: els.filter((e) => e.id !== els[5].id) };
    const d = diffElements(same(), without);
    expect(d.items).toEqual([{ action: "withdraw", id: els[5].id, title: els[5].title, apparatus: els[5].apparatus }]);
    expect(d.summary.withdrawn).toBe(1);
    const s = same(); s[5].withdrawn = true;
    expect(diffElements(s, without).items).toEqual([]);
    expect(diffElements(s, real).items).toEqual([{ action: "restore", id: els[5].id, title: els[5].title, apparatus: els[5].apparatus }]);
    s[5].title = "alt";
    expect(diffElements(s, real).items[0]).toMatchObject({ action: "restore", changes: [{ field: "title", from: "alt", to: els[5].title }] });
  });

  it("reordered levels, groups and elements are no change; any differing item changes the token", () => {
    expect(one((e) => { e.levels = [...e.levels].reverse(); e.groups = [...e.groups].reverse(); }).items).toEqual([]);
    const a = diffElements(same(), { elements: [...els].reverse() }, "f");
    expect(a.items).toEqual([]);
    expect(a.token).toBe(diffElements(same(), real, "f").token);
    expect(one((e) => (e.title += "x")).token).not.toBe(one((e) => (e.title += "y")).token);
  });
});

describe("checkPictograms", () => {
  const bad = (f: ElementsFile) => expect(() => checkPictograms(f)).toThrow();
  const first = (f: ElementsFile) => Object.keys(f.pictograms)[0];
  it("accepts a good file", () => expect(() => checkPictograms(mk(3, 1))).not.toThrow());
  it("rejects each defect", () => {
    const f = mk(2);
    const mut = (fn: (f: ElementsFile, k: string) => void) => { const g = clone(f); fn(g, first(g)); bad(g); };
    mut((g, k) => (g.pictograms[k] = "***not base64***"));
    mut((g, k) => (g.pictograms[k] = Buffer.from("not a png").toString("base64")));
    mut((g, k) => { const b = png(9); delete g.pictograms[k]; g.pictograms[k] = b.toString("base64"); }); // hash differs from the key
    mut((g, k) => { const b = Buffer.concat([png(1), Buffer.alloc(1024 * 1024)]); g.pictograms[sha(b)] = b.toString("base64"); g.thumbnails[sha(b)] = webp(1).toString("base64"); g.elements[0].pictogram = sha(b); delete g.pictograms[k]; delete g.thumbnails[k]; });
    mut((g) => (g.elements[0].pictogram = "a".repeat(64)));
    mut((g) => { g.elements[0].pictogram = null; }); // key referenced by no element
    mut((g) => (g.elements[1].id = 1)); // duplicate id
  });
  it("rejects each thumbnail defect", () => {
    const f = mk(2);
    const mut = (fn: (f: ElementsFile, k: string) => void) => { const g = clone(f); fn(g, first(g)); bad(g); };
    mut((g, k) => delete g.thumbnails[k]);
    mut((g) => (g.thumbnails["b".repeat(64)] = webp(7).toString("base64")));
    mut((g, k) => (g.thumbnails[k] = "***"));
    mut((g, k) => (g.thumbnails[k] = png(1).toString("base64"))); // not RIFF....WEBP
    mut((g, k) => (g.thumbnails[k] = Buffer.concat([webp(1), Buffer.alloc(64 * 1024)]).toString("base64")));
  });
});

describe("API", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let lea: Awaited<ReturnType<typeof as>>;
  beforeAll(async () => {
    s = await setup();
    lea = await as(s.app, "lea");
    for (const t of ["packet_getu_element_list", "packet_getu_element_hint", "packet_getu_element_import", "packet_getu_element", "packet_getu_element_pictogram"]) await s.db.query(`DELETE FROM ${t}`); // the seed's catalogue is not these tests' fixture
  });
  beforeEach(keepData(() => s.db));
  afterAll(() => s.close());
  const count = async (t: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
  const preview = (f: unknown) => lea("POST", "/elements/import/preview", f);
  const apply = (f: unknown, token: string, extra = "") => lea("POST", `/elements/import?token=${token}${extra}`, f);
  const run = async (f: ElementsFile, extra = "") => apply(f, (await preview(f)).json().token, extra);

  it("401 without login, 403 for coaches, 200 for admin", async () => {
    const f = mk(1);
    for (const [m, u] of [["POST", "/elements/import/preview"], ["POST", "/elements/import?token=x"], ["GET", "/element-imports"]] as const)
      expect((await s.app.inject({ method: m, url: `/api/v1${u}`, payload: f as any })).statusCode, u).toBe(401);
    for (const who of ["marco", "hanna"]) {
      if (who === "hanna") await addLogin(s.db, { name: "Hanna", username: "hanna", roles: "{coach,head_coach}" });
      const c = await as(s.app, who);
      for (const [m, u] of [["POST", "/elements/import/preview"], ["POST", "/elements/import?token=x"], ["GET", "/element-imports"]] as const)
        expect((await c(m, u, f)).statusCode, `${who} ${u}`).toBe(403);
    }
    expect((await preview(f)).statusCode).toBe(200);
    expect((await lea("GET", "/element-imports")).json()).toEqual([]);
  });

  it("validation: schema, size, not JSON; nothing written", async () => {
    const f = mk(2);
    const post = (b: any) => lea("POST", "/elements/import/preview", b);
    const cases: any[] = [
      { ...f, extra: 1 }, { ...f, schemaVersion: 2 }, { ...f, schemaVersion: 1 },
      { ...f, elements: [{ ...f.elements[0], id: 0 }, f.elements[1]] },
      { ...f, elements: [{ ...f.elements[0], title: "x".repeat(301) }, f.elements[1]] },
      { ...f, elements: [{ ...f.elements[0], apparatus: "Xx" }, f.elements[1]] },
      { ...f, elements: Array.from({ length: 6000 }, (_, i) => ({ ...f.elements[0], id: i + 1 })) },
      { ...f, thumbnails: undefined },
    ];
    for (const b of cases) expect((await post(b)).statusCode).toBe(400);
    const v2 = await as(s.app, "lea", "v2");
    const why = async (b: unknown) => (await v2("POST", "/packets/getu/elements/import/preview", b as object)).json();
    expect(await why(cases[5])).toMatchObject({ code: "validation", path: "/elements/0/apparatus", reason: "enum" });
    expect(await why(cases[0])).toMatchObject({ path: "/extra", reason: "additionalProperties" });
    expect(await why({ ...f, elements: Array(2).fill({ ...f.elements[0], apparatus: null }) })).toMatchObject({ path: "/elements/1/id", reason: "duplicate" });
    expect((await post(cases[5])).json()).not.toHaveProperty("path");
    expect(await count("packet_getu_element")).toBe(0);
  });

  it("not JSON and a body over 64 MiB are 400 validation", async () => {
    const login = await loginAs(s.app, "lea");
    const raw = (payload: string) => s.app.inject({ method: "POST", url: "/api/v1/elements/import/preview", cookies: login.cookie, payload, headers: { "content-type": "application/json" } });
    expect((await raw("{nope")).statusCode).toBe(400);
    const big = await raw(`{"x":"${"a".repeat(65 * 1024 * 1024)}"}`);
    expect([big.statusCode, big.json().code]).toEqual([400, "validation"]);
    expect(await count("packet_getu_element")).toBe(0);
  });

  it("preview writes nothing; apply writes elements, pictograms, one run row and an audit row", async () => {
    const f = mk(3, 1);
    const p = (await preview(f)).json();
    expect(p).toMatchObject({ fileSha256: sha(JSON.stringify(f)), summary: { created: 3, changed: 0, withdrawn: 0, restored: 0, unchanged: 0 } });
    expect(await count("packet_getu_element")).toBe(0);
    const r = await apply(f, p.token);
    expect([r.statusCode, r.json()]).toEqual([200, p.summary]);
    expect([await count("packet_getu_element"), await count("packet_getu_element_pictogram"), await count("packet_getu_element_import")]).toEqual([3, 2, 1]);
    expect((await s.db.query("SELECT bytes, length(thumb) AS t FROM packet_getu_element_pictogram ORDER BY bytes LIMIT 1")).rows[0].t).toBeGreaterThan(0);
    const hist = (await lea("GET", "/element-imports")).json();
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ fileSha256: p.fileSha256, person: { name: expect.any(String) }, summary: p.summary });
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE area = 'elements'")).rows[0].n).toBe(1);
  });

  it("the same file again changes nothing and records no run", async () => {
    const f = mk(3, 1);
    await run(f);
    const p = (await preview(f)).json();
    expect(p.items).toEqual([]);
    const r = await apply(f, p.token);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ created: 0, changed: 0, withdrawn: 0, restored: 0 });
    expect(await count("packet_getu_element_import")).toBe(1);
  });

  it("a changed thumbnail alone is no change", async () => {
    const f = mk(3, 1);
    await run(f);
    const k = Object.keys(f.thumbnails)[0];
    f.thumbnails[k] = webp(99).toString("base64");
    expect((await preview(f)).json().items).toEqual([]);
  });

  it("stale token (other file, or table changed) is 409 preview_stale and writes nothing", async () => {
    const a = mk(4, 1), b = mk(5, 1);
    await run(mk(3, 1));
    const token = (await preview(a)).json().token;
    const r = await apply(b, token);
    expect([r.statusCode, r.json().code]).toEqual([409, "preview_stale"]);
    const t2 = (await preview(a)).json().token;
    await s.db.query("UPDATE packet_getu_element SET title = 'anders' WHERE id = 2");
    expect((await apply(a, t2)).json().code).toBe("preview_stale");
    expect((await s.db.query("SELECT title FROM packet_getu_element WHERE id = 2")).rows[0].title).toBe("anders");
    expect(await count("packet_getu_element")).toBe(3);
    await s.db.query("UPDATE packet_getu_element SET title = 'Element 2' WHERE id = 2");
  });

  it("two applies at once: the second gets preview_stale", async () => {
    await run(mk(3, 1));
    const f = mk(4, 1);
    const token = (await preview(f)).json().token;
    const rs = await Promise.all([apply(f, token), apply(f, token)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.statusCode === 409)!.json().code).toBe("preview_stale");
    expect(await count("packet_getu_element")).toBe(4);
    expect(await count("packet_getu_element_import")).toBe(2);
  });

  it("a withdrawn element keeps its row and pictogram; restore clears it", async () => {
    const f = mk(4, 1);
    await run(f);
    const g = { ...f, elements: f.elements.slice(0, 3) }; // drops element 4 (no pictogram) ...
    expect((await run(g)).statusCode).toBe(200);
    expect((await s.db.query("SELECT withdrawn_at IS NOT NULL AS w FROM packet_getu_element WHERE id = 4")).rows[0].w).toBe(true);
    const h = { ...f, elements: f.elements.slice(1), pictograms: { ...f.pictograms }, thumbnails: { ...f.thumbnails } }; // ... then drops 1, which has a pictogram
    const k = f.elements[0].pictogram!;
    delete h.pictograms[k]; delete h.thumbnails[k];
    const p = (await preview(h)).json();
    expect(p.items.map((i: any) => i.action).sort()).toEqual(["restore", "withdraw"]);
    expect((await apply(h, p.token)).statusCode).toBe(200);
    const row = (await s.db.query("SELECT withdrawn_at, pictogram FROM packet_getu_element WHERE id = 1")).rows[0];
    expect(row.withdrawn_at).not.toBeNull();
    expect((await s.db.query("SELECT 1 FROM packet_getu_element_pictogram WHERE sha256 = $1", [row.pictogram])).rowCount).toBe(1);
    expect((await s.db.query("SELECT withdrawn_at FROM packet_getu_element WHERE id = 4")).rows[0].withdrawn_at).toBeNull();
  });

  it("mass withdrawal is 409 unless allowed", async () => {
    for (const t of ["packet_getu_element_list", "packet_getu_element_hint", "packet_getu_element_import", "packet_getu_element"]) await s.db.query(`DELETE FROM ${t}`);
    const big = mk(40, 40);
    expect((await run(big)).statusCode).toBe(200);
    const small = mk(2, 2);
    const p = (await preview(small)).json();
    expect(p.summary.withdrawn).toBe(38);
    const r = await apply(small, p.token);
    expect([r.statusCode, r.json().code]).toEqual([409, "mass_withdrawal"]);
    expect(await count("packet_getu_element_import")).toBe(1);
    expect((await apply(small, p.token, "&allowMassWithdrawal=true")).statusCode).toBe(200);
    expect((await s.db.query("SELECT count(*)::int AS n FROM packet_getu_element WHERE withdrawn_at IS NOT NULL")).rows[0].n).toBe(38);
  });
});

describe.skipIf(!haveCatalogue)("read API", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let marco: Awaited<ReturnType<typeof as>>, lea: Awaited<ReturnType<typeof as>>;
  beforeAll(async () => { s = await setup(); marco = await as(s.app, "marco"); lea = await as(s.app, "lea"); });
  afterAll(() => s.close());
  const ids = async (q: string) => { const r = await marco("GET", `/elements${q}`); if (r.statusCode !== 200) throw new Error(r.body); return r.json().map((e: any) => e.id); };

  it("401 without login, 200 for a plain coach, no image bytes", async () => {
    expect((await s.app.inject({ method: "GET", url: "/api/v1/elements" })).statusCode).toBe(401);
    const r = await marco("GET", "/elements");
    expect(r.statusCode).toBe(200);
    const all = r.json();
    expect(all.length).toBeGreaterThan(0);
    expect(Object.keys(all[0]).sort()).toEqual(["apparatus", "criteria", "difficulty", "groups", "id", "levels", "pictogram", "title", "withdrawn"]);
    expect(r.body).not.toContain("iVBOR");
    expect(all.every((e: any) => !e.withdrawn)).toBe(true);
  });

  it("lists the apparatus in the v1 order (the stored upper-case codes would put Sp before SR)", async () => {
    const codes = ["SP", "SSB", "SR", "RE", "BO", "BA"];
    for (const [i, a] of codes.entries()) await s.db.query("INSERT INTO packet_getu_element (id, title, apparatus) VALUES ($1, 'Ord', $2)", [9101 + i, a]);
    const got = (await marco("GET", "/elements")).json().filter((e: any) => e.title === "Ord").map((e: any) => e.apparatus);
    await s.db.query("DELETE FROM packet_getu_element WHERE id BETWEEN 9101 AND 9106");
    expect(got).toEqual(["Ba", "Bo", "Re", "SR", "SSB", "Sp"]);
  });

  it("filters: apparatus, level, q (case-insensitive, % literal), combinations, bad query", async () => {
    const all = (await marco("GET", "/elements")).json();
    const bo = await ids("?apparatus=Bo");
    expect(bo).toEqual(all.filter((e: any) => e.apparatus === "Bo").map((e: any) => e.id));
    expect(bo.length).toBeGreaterThan(0);
    const lvl = all.find((e: any) => e.levels.includes("K4-W")) ? "K4-W" : all.find((e: any) => e.levels.length).levels[0];
    expect(await ids(`?level=${encodeURIComponent(lvl)}`)).toEqual(all.filter((e: any) => e.levels.includes(lvl)).map((e: any) => e.id));
    const word = all[0].title.slice(0, 4);
    expect(await ids(`?q=${encodeURIComponent(word.toUpperCase())}`)).toEqual(await ids(`?q=${encodeURIComponent(word.toLowerCase())}`));
    expect(await ids("?q=%25")).toEqual(all.filter((e: any) => e.title.includes("%")).map((e: any) => e.id));
    expect(await ids("?q=_")).toEqual(all.filter((e: any) => e.title.includes("_")).map((e: any) => e.id));
    expect(await ids(`?apparatus=Bo&level=${encodeURIComponent(lvl)}&q=${encodeURIComponent(word)}`)).toEqual(
      all.filter((e: any) => e.apparatus === "Bo" && e.levels.includes(lvl) && e.title.toLowerCase().includes(word.toLowerCase())).map((e: any) => e.id),
    );
    for (const bad of ["?apparatus=Xx", "?foo=1", "?withdrawn=maybe", `?q=${"a".repeat(201)}`]) expect((await marco("GET", `/elements${bad}`)).statusCode, bad).toBe(400);
  });

  it("withdrawn elements are hidden unless asked for", async () => {
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = now() WHERE id = 1");
    expect(await ids("")).not.toContain(1);
    expect(await ids("?withdrawn=true")).toContain(1);
    expect((await marco("GET", "/elements?withdrawn=true")).json().find((e: any) => e.id === 1).withdrawn).toBe(true);
    await s.db.query("UPDATE packet_getu_element SET withdrawn_at = NULL WHERE id = 1");
  });

  it("ETag: 304 on repeat, new after an import, per query", async () => {
    const login = await loginAs(s.app, "marco");
    const get = (url: string, inm?: string) => s.app.inject({ method: "GET", url: `/api/v1${url}`, cookies: login.cookie, headers: inm ? { "if-none-match": inm } : {} });
    const a = await get("/elements");
    const etag = a.headers.etag as string;
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(a.headers["cache-control"]).toBe("private, no-cache");
    const b = await get("/elements", etag);
    expect([b.statusCode, b.body, b.headers["cache-control"]]).toEqual([304, "", "private, no-cache"]);
    expect((await get("/elements?apparatus=Bo")).headers.etag).not.toBe(etag);
    expect((await get("/elements?apparatus=Bo", etag)).statusCode).toBe(200);
    await s.db.query("DELETE FROM packet_getu_element_import");
    const file = catalogueV1();
    file.elements[0].title += " neu";
    const p = (await lea("POST", "/elements/import/preview", file)).json();
    expect((await lea("POST", `/elements/import?token=${p.token}`, file)).statusCode).toBe(200);
    const c = await get("/elements", etag);
    expect(c.statusCode).toBe(200);
    expect(c.headers.etag).not.toBe(etag);
  });

  it("pictograms: png, thumb webp, immutable, hash is the key, 404 and 401", async () => {
    const h = (await marco("GET", "/elements")).json().find((e: any) => e.pictogram).pictogram as string;
    const r = await marco("GET", `/elements/pictograms/${h}`);
    expect([r.statusCode, r.headers["content-type"], r.headers["cache-control"], r.headers["x-content-type-options"]]).toEqual([200, "image/png", "private, max-age=31536000, immutable", "nosniff"]);
    expect(sha(r.rawPayload)).toBe(h);
    const t = await marco("GET", `/elements/pictograms/${h}?size=thumb`);
    expect([t.statusCode, t.headers["content-type"]]).toEqual([200, "image/webp"]);
    expect(t.rawPayload.toString("latin1", 0, 4)).toBe("RIFF");
    expect((await marco("GET", `/elements/pictograms/${h}?size=big`)).statusCode).toBe(400);
    for (const bad of ["nope", "0".repeat(64), h.toUpperCase()]) expect((await marco("GET", `/elements/pictograms/${bad}`)).json().code, bad).toBe("not_found");
    expect((await s.app.inject({ method: "GET", url: `/api/v1/elements/pictograms/${h}` })).statusCode).toBe(401);
  });
});
