import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit } from "./audit.js";
import { auth } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { fromV1, isV2, rowToV1 } from "./codes.js";

// Import of the STV element catalogue (Schweizerischer Turnverband): a pure diff and validation, plus the only SQL parts (loadElements, applyElements).

export type El = { id: number; title: string; apparatus: string | null; difficulty: string | null; levels: string[]; groups: string[]; criteria: string[]; pictogram: string | null };
export type StoredEl = El & { withdrawn: boolean };
export type ElementsFile = { schemaVersion: 3; source?: string; elements: El[]; pictograms: Record<string, string>; thumbnails: Record<string, string> };
export type Summary = { created: number; changed: number; withdrawn: number; restored: number; unchanged: number };
type Field = "title" | "apparatus" | "difficulty" | "levels" | "groups" | "criteria" | "pictogram";
export type Item = { action: "create" | "update" | "withdraw" | "restore"; id: number; title: string; apparatus: string | null; changes?: { field: Field; from: unknown; to: unknown }[] };
export type Op = { op: "put"; el: El } | { op: "withdraw"; id: number };
export type Diff = { items: Item[]; summary: Summary; ops: Op[]; token: string };

const FIELDS: Field[] = ["title", "apparatus", "difficulty", "levels", "groups", "criteria", "pictogram"];
const SETS = new Set<Field>(["levels", "groups"]); // Compared as sets, so the order does not count.
const key = (f: Field, v: unknown) => JSON.stringify(SETS.has(f) ? [...(v as string[])].sort() : v);
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Takes the existing rows and the file, and returns what an import would change. Sees pictogram hashes only, never image bytes or thumbnails. */
export function diffElements(existing: StoredEl[], file: Pick<ElementsFile, "elements">, fileSha256 = ""): Diff {
  const have = new Map(existing.map((e) => [e.id, e]));
  const inFile = new Set(file.elements.map((e) => e.id));
  const items: Item[] = [];
  const ops: Op[] = [];
  const summary: Summary = { created: 0, changed: 0, withdrawn: 0, restored: 0, unchanged: 0 };

  for (const el of [...file.elements].sort((a, b) => a.id - b.id)) {
    const cur = have.get(el.id);
    const head = { id: el.id, title: el.title, apparatus: el.apparatus };
    if (!cur) {
      items.push({ action: "create", ...head });
      ops.push({ op: "put", el });
      summary.created++;
      continue;
    }
    const changes = FIELDS.filter((f) => key(f, cur[f]) !== key(f, el[f])).map((field) => ({ field, from: cur[field], to: el[field] }));
    if (cur.withdrawn) {
      items.push({ action: "restore", ...head, ...(changes.length && { changes }) });
      summary.restored++;
    } else if (changes.length) {
      items.push({ action: "update", ...head, changes });
      summary.changed++;
    } else {
      summary.unchanged++;
      continue;
    }
    ops.push({ op: "put", el });
  }
  for (const cur of [...existing].sort((a, b) => a.id - b.id))
    if (!cur.withdrawn && !inFile.has(cur.id)) {
      items.push({ action: "withdraw", id: cur.id, title: cur.title, apparatus: cur.apparatus });
      ops.push({ op: "withdraw", id: cur.id });
      summary.withdrawn++;
    }
  items.sort((a, b) => a.id - b.id);
  return { items, summary, ops, token: sha256(fileSha256 + JSON.stringify({ items, summary, ops })) };
}

/** A wrong file: `path` is a JSON pointer into it and `reason` a short code (v2 only). */
const wrong = (path: string, reason: string) => new HttpError(400, "validation", undefined, isV2() ? { path, reason } : {});
// A base64 round trip rejects stray characters, wrong padding and non-canonical trailing bits.
const decode = (s: string, path: string) => {
  const b = Buffer.from(s, "base64");
  if (b.toString("base64") !== s) throw wrong(path, "encoding");
  return b;
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Beyond the JSON schema: ids are unique, pictograms are real PNG images whose hash is their key, thumbnails are real WebP images under the same keys, nothing referenced is missing and nothing unreferenced is carried. */
export function checkPictograms(file: ElementsFile): void {
  const ids = new Set<number>();
  file.elements.forEach((e, i) => {
    if (ids.has(e.id)) throw wrong(`/elements/${i}/id`, "duplicate");
    ids.add(e.id);
    if (e.pictogram && !(e.pictogram in file.pictograms)) throw wrong(`/elements/${i}/pictogram`, "missing");
  });
  const named = new Set(file.elements.flatMap((e) => (e.pictogram ? [e.pictogram] : [])));
  const keys = Object.keys(file.pictograms);
  for (const k of keys) {
    const path = `/pictograms/${k}`, png = decode(file.pictograms[k], path);
    if (png.length > 1024 * 1024) throw wrong(path, "too_large");
    if (!png.subarray(0, 8).equals(PNG)) throw wrong(path, "not_png");
    if (sha256(png) !== k) throw wrong(path, "hash_mismatch");
    if (!named.has(k)) throw wrong(path, "unused");
    if (!(k in file.thumbnails)) throw wrong(`/thumbnails/${k}`, "missing");
  }
  for (const k of Object.keys(file.thumbnails)) {
    const path = `/thumbnails/${k}`;
    if (!(k in file.pictograms)) throw wrong(path, "unused");
    const w = decode(file.thumbnails[k], path);
    if (w.length > 64 * 1024) throw wrong(path, "too_large");
    if (w.length < 12 || w.toString("latin1", 0, 4) !== "RIFF" || w.toString("latin1", 8, 12) !== "WEBP") throw wrong(path, "not_webp");
  }
}

export const loadElements = async (c: Q): Promise<StoredEl[]> =>
  (await c.query("SELECT id, title, apparatus, difficulty, levels, groups, criteria, pictogram, withdrawn_at IS NOT NULL AS withdrawn FROM packet_getu_element ORDER BY id")).rows.map(rowToV1);

const sum = (s: Summary) => s.created + s.changed + s.withdrawn + s.restored;

/**
 * The one apply function (API and seed). Takes the import lock, diffs against the table, and writes in the caller's transaction.
 * With `check`, a different token is 409 preview_stale and too many withdrawals 409 mass_withdrawal. A file that changes nothing writes nothing.
 */
export async function applyElements(c: Q, file: ElementsFile, personId: string | null, fileSha256: string, check?: { token: string; allowMassWithdrawal: boolean }): Promise<Summary> {
  await c.query("SELECT pg_advisory_xact_lock(hashtext('getu-elements-import'))");
  const existing = await loadElements(c);
  const d = diffElements(existing, file, fileSha256);
  if (check) {
    if (d.token !== check.token) throw new HttpError(409, "preview_stale");
    if (d.summary.withdrawn > Math.max(10, 0.1 * existing.filter((e) => !e.withdrawn).length) && !check.allowMassWithdrawal) throw new HttpError(409, "mass_withdrawal");
  }
  if (!sum(d.summary)) return d.summary;
  for (const [h, png] of Object.entries(file.pictograms)) {
    const buf = Buffer.from(png, "base64");
    // Thumbnails are derived: refresh a stored one only when it differs.
    await c.query(
      "INSERT INTO packet_getu_element_pictogram (sha256, png, thumb, bytes) VALUES ($1, $2, $3, $4) ON CONFLICT (club_id, sha256) DO UPDATE SET thumb = EXCLUDED.thumb WHERE packet_getu_element_pictogram.thumb IS DISTINCT FROM EXCLUDED.thumb",
      [h, buf, Buffer.from(file.thumbnails[h], "base64"), buf.length],
    );
  }
  for (const o of d.ops) {
    if (o.op === "withdraw") await c.query("UPDATE packet_getu_element SET withdrawn_at = now(), updated_at = now() WHERE id = $1", [o.id]);
    else {
      const e = o.el;
      await c.query(
        `INSERT INTO packet_getu_element (id, title, apparatus, difficulty, levels, groups, criteria, pictogram) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (club_id, id) DO UPDATE SET title = EXCLUDED.title, apparatus = EXCLUDED.apparatus, difficulty = EXCLUDED.difficulty, levels = EXCLUDED.levels,
           groups = EXCLUDED.groups, criteria = EXCLUDED.criteria, pictogram = EXCLUDED.pictogram, withdrawn_at = NULL, updated_at = now()`,
        [e.id, e.title, e.apparatus && fromV1(e.apparatus), e.difficulty, e.levels, e.groups, e.criteria, e.pictogram],
      );
    }
  }
  await c.query("INSERT INTO packet_getu_element_import (person_id, file_sha256, summary) VALUES ($1, $2, $3)", [personId, fileSha256, d.summary]);
  return d.summary;
}

const MiB = 1024 * 1024;
const str = (max: number, extra: object = {}) => ({ type: "string", maxLength: max, ...extra });
const hex = { type: "string", pattern: "^[0-9a-f]{64}$" };
const fileSchema = {
  type: "object", additionalProperties: false, required: ["schemaVersion", "elements", "pictograms", "thumbnails"],
  properties: {
    schemaVersion: { const: 3 },
    source: str(200),
    elements: {
      type: "array", minItems: 1, maxItems: 5000,
      items: {
        type: "object", additionalProperties: false, required: ["id", "title", "apparatus", "difficulty", "levels", "groups", "criteria", "pictogram"],
        properties: {
          id: { type: "integer", minimum: 1, maximum: 100000 },
          title: str(300, { minLength: 1 }),
          apparatus: { enum: ["Bo", "Re", "Ba", "SSB", "SR", "Sp", null] },
          difficulty: { type: ["string", "null"], pattern: "^SW\\d$" },
          levels: { type: "array", maxItems: 20, items: str(200) },
          groups: { type: "array", maxItems: 20, items: str(200) },
          criteria: { type: "array", maxItems: 50, items: str(1000) },
          pictogram: { type: ["string", "null"], pattern: "^[0-9a-f]{64}$" },
        },
      },
    },
    pictograms: { type: "object", maxProperties: 5000, propertyNames: hex, additionalProperties: str(1_400_000) },
    thumbnails: { type: "object", maxProperties: 5000, propertyNames: hex, additionalProperties: str(90_000) },
  },
};

/** Changes whenever the catalogue or the abbreviation table changes. */
export async function catalogueVersion(c: Q): Promise<string> {
  const i = (await c.query("SELECT id FROM packet_getu_element_import ORDER BY created_at DESC, id DESC LIMIT 1")).rows[0]?.id ?? "none";
  const e = (await c.query("SELECT count(*)::int AS n, max(updated_at) AS m FROM packet_getu_element")).rows[0];
  const a = (await c.query("SELECT md5(coalesce(string_agg(abbr || '=' || expansion, '|' ORDER BY abbr), '')) AS h FROM packet_getu_element_abbreviation")).rows[0].h;
  return `${i}|${e.n}|${e.m?.toISOString() ?? ""}|${a}`;
}

type Req = FastifyRequest & { fileSha256?: string };

export function elementRoutes(api: FastifyInstance, db: Db) {
  // Own scope: the raw bytes are hashed (the file identity), then parsed. Auth runs first (onRequest), so no anonymous client can make the server parse a 64 MiB (mebibyte) file.
  api.register(async (r) => {
    r.removeAllContentTypeParsers();
    r.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body: Buffer, done) => {
      (req as Req).fileSha256 = sha256(body);
      try { done(null, JSON.parse(body.toString("utf8"))); } catch { done(wrong("", "json")); }
    });
    const opts = (schema: object = {}) => ({ onRequest: auth(db, "club_admin"), bodyLimit: 64 * MiB, schema: { body: fileSchema, ...schema }, attachValidation: true });
    /** The first schema error as `wrong`; a missing or unknown property is part of the path. */
    const checkShape = (req: FastifyRequest) => {
      const err = req.validationError as any;
      if (!err) return;
      const [v] = err.validation;
      if (err.validationContext !== "body") throw new HttpError(400, "validation");
      const prop = v.params.missingProperty ?? v.params.additionalProperty ?? v.params.propertyName;
      throw wrong(prop === undefined ? v.instancePath : `${v.instancePath}/${prop}`, v.keyword);
    };

    r.post("/elements/import/preview", opts(), async (req) => {
      checkShape(req);
      const file = req.body as ElementsFile;
      checkPictograms(file);
      const fileSha256 = (req as Req).fileSha256!;
      const { token, summary, items } = diffElements(await loadElements(db), file, fileSha256);
      return { token, fileSha256, summary, items };
    });

    r.post("/elements/import", opts({ querystring: { type: "object", required: ["token"], properties: { token: { type: "string" }, allowMassWithdrawal: { type: "string", enum: ["true", "false"] } } } }), async (req) => {
      checkShape(req);
      const file = req.body as ElementsFile;
      checkPictograms(file);
      const q = req.query as { token: string; allowMassWithdrawal?: string };
      return tx(db, async (c) => {
        const s = await applyElements(c, file, req.user!.id, (req as Req).fileSha256!, { token: q.token, allowMassWithdrawal: q.allowMassWithdrawal === "true" });
        if (sum(s)) await audit(c, req.user!, "elements", "elements.import", s);
        return s;
      });
    });

    r.get(
      "/elements",
      {
        onRequest: auth(db, "coach"),
        schema: { querystring: { type: "object", additionalProperties: false, properties: { apparatus: { enum: ["Bo", "Re", "Ba", "SSB", "SR", "Sp"] }, level: str(200), q: str(200), withdrawn: { enum: ["true", "false"] } } } },
      },
      async (req, reply) => {
        const f = req.query as { apparatus?: string; level?: string; q?: string; withdrawn?: string };
        const etag = `"${sha256((await catalogueVersion(db)) + "?" + req.url.split("?")[1])}"`;
        reply.header("ETag", etag).header("Cache-Control", "private, no-cache");
        if ((req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) return reply.code(304).send();
        const where: string[] = [];
        const args: unknown[] = [];
        const add = (sql: string, v: unknown) => where.push(sql.replace("?", `$${args.push(v)}`));
        if (f.apparatus) add("apparatus = ?", fromV1(f.apparatus));
        if (f.level) add("levels @> ARRAY[?]::text[]", f.level);
        if (f.q) add("title ILIKE ?", `%${f.q.replace(/[\\%_]/g, "\\$&")}%`);
        if (f.withdrawn !== "true") where.push("withdrawn_at IS NULL");
        // v1 sorted mixed-case codes so that Sp (Sprung) came last; NULL stays last either way.
        return (await db.query(
          `SELECT id, title, apparatus, difficulty, levels, groups, criteria, pictogram, withdrawn_at IS NOT NULL AS withdrawn FROM packet_getu_element ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY (apparatus = 'SP'), apparatus, difficulty, title, id`,
          args,
        )).rows.map(rowToV1);
      },
    );

    r.get("/elements/pictograms/:sha256", { onRequest: auth(db, "coach"), schema: { querystring: { type: "object", additionalProperties: false, properties: { size: { enum: ["thumb"] } } } } }, async (req, reply) => {
      const { sha256: h } = req.params as { sha256: string };
      const thumb = (req.query as { size?: string }).size === "thumb";
      const row = /^[0-9a-f]{64}$/.test(h) ? (await db.query(`SELECT ${thumb ? "thumb" : "png"} AS img FROM packet_getu_element_pictogram WHERE sha256 = $1`, [h])).rows[0] : null;
      if (!row?.img) throw new HttpError(404, "not_found");
      return reply.header("Content-Type", thumb ? "image/webp" : "image/png").header("Cache-Control", "private, max-age=31536000, immutable").header("X-Content-Type-Options", "nosniff").send(row.img);
    });

    r.get("/element-imports", { onRequest: auth(db, "club_admin") }, async () =>
      (await db.query(
        `SELECT i.id, i.created_at AS "createdAt", CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id', p.id, 'name', p.name) END AS person, i.file_sha256 AS "fileSha256", i.summary
         FROM packet_getu_element_import i LEFT JOIN person p ON p.id = i.person_id ORDER BY i.created_at DESC, i.id LIMIT 20`,
      )).rows);
  });
}
