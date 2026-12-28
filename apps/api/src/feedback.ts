import type { FastifyInstance } from "fastify";
import type { Config } from "./app.js";
import { auth } from "./auth.js";
import { dec } from "./crypto.js";
import { withClub, type Db } from "./db.js";
import { isV2Api } from "./edge.js";
import { HttpError } from "./errors.js";
import { esc, queueMail, wrapHtml } from "./mail.js";
import { getSodium } from "./password.js";
import { ctCols } from "./sealed.js";
import { getSettings } from "./settings.js";

const KIND = ["bug", "idea", "question"];
const ART: Record<string, string> = { bug: "Fehler", idea: "Verbesserung", question: "Frage" };
const STATUS = { type: "string", enum: ["new", "done"] };
/** A sealed text reads as `""`; `textSealed` is sent to v2 only. */
export const select = () => `SELECT f.id, f.at, CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id', p.id, 'name', p.name) END AS person, f.kind, coalesce(f.text, '') AS text${ctCols("f.text_sealed")},
  CASE WHEN f.page_path IS NULL THEN NULL ELSE jsonb_build_object('path', f.page_path, 'title', coalesce(f.page_title, '')) END AS page, f.client, f.status, (f.screenshot IS NOT NULL OR f.screenshot_sealed IS NOT NULL) AS "hasScreenshot"
  FROM feedback f LEFT JOIN person p ON p.id = f.person_id`;

const MAX_SHOT = 1024 * 1024;
const MAGIC: Record<string, number[]> = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] };
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** `0x01 || crypto_box_seal(plain, feedback_pk)` (crypto spec §9). */
async function seal(pk: string, plain: Buffer) {
  return Buffer.concat([Buffer.from([1]), (await getSodium()).crypto_box_seal(plain, Buffer.from(pk, "hex"))]);
}

/**
 * The start-up step of ADR 0024 decision 5 (owner connection): seals every stored plaintext row and nulls it, one row per transaction, so it can be stopped and run again.
 * Throws on a malformed key, so the server does not start and store plaintext.
 */
export async function sealStoredFeedback(owner: Db, pk: string) {
  if (!/^[0-9a-f]{64}$/.test(pk)) throw new Error("FEEDBACK_PK must be 64 hex characters.");
  let sealed = 0;
  for (const { id: club } of (await owner.query("SELECT id FROM club")).rows) {
    // The owner may be a superuser, which row-level security does not bind, so the rows are chosen by club.
    while (await withClub(owner, club, async (c) => {
      const r = (await c.query("SELECT id, text, screenshot FROM feedback WHERE club_id = $1 AND (text IS NOT NULL OR screenshot IS NOT NULL) LIMIT 1 FOR UPDATE", [club])).rows[0];
      if (!r) return false;
      await c.query(
        "UPDATE feedback SET text = NULL, screenshot = NULL, text_sealed = coalesce($2, text_sealed), screenshot_sealed = coalesce($3, screenshot_sealed) WHERE id = $1",
        [r.id, r.text === null ? null : await seal(pk, Buffer.from(r.text)), r.screenshot && await seal(pk, r.screenshot)],
      );
      return true;
    })) sealed++;
  }
  return sealed;
}

// Decoded: 1 MiB plus the 49 bytes of the sealed box.
const MAX_SEALED_SHOT = MAX_SHOT + 49;

const body = {
  type: "object", additionalProperties: false, required: ["kind", "text", "client"],
  properties: {
    kind: { type: "string", enum: KIND },
    text: { type: "string", minLength: 5, maxLength: 5000 },
    // Only a relative app path: the admin table links it, so no scheme, no //host, no backslash (/\evil) and no control characters.
    page: { type: "object", additionalProperties: false, required: ["path", "title"], properties: { path: { type: "string", maxLength: 500, pattern: "^/(?!/)[^:\\\\\\u0000-\\u001f\\u007f]*$" }, title: { type: "string", maxLength: 200 } } },
    // 1 MiB (mebibyte) decoded is at most 1398104 base64 characters; the exact size is checked after decoding.
    screenshot: { type: "object", additionalProperties: false, required: ["type", "data"], properties: { type: { type: "string", enum: Object.keys(MAGIC) }, data: { type: "string", maxLength: 1_398_104 } } },
    client: { type: "object", additionalProperties: false, required: ["version", "userAgent", "viewportWidth"], properties: { version: { type: "string", maxLength: 100 }, userAgent: { type: "string", maxLength: 500 }, viewportWidth: { type: "integer", minimum: 0, maximum: 20000 } } },
  },
};
// v2 only: the sealed fields, and `text` or `textSealed` (checked in the handler).
const bodyV2 = {
  ...body, required: ["kind", "client"],
  properties: {
    ...body.properties,
    textSealed: { type: "string", pattern: "^[A-Za-z0-9_-]*$", minLength: 67, maxLength: 26_734 },
    screenshotSealed: { type: "object", additionalProperties: false, required: ["type", "data"], properties: { type: { type: "string", enum: Object.keys(MAGIC) }, data: { type: "string", pattern: "^[A-Za-z0-9_-]*$", maxLength: 1_398_167 } } },
  },
};

type Body = { textSealed?: string; screenshotSealed?: { type: string; data: string }; kind: string; text?: string; page?: { path: string; title: string }; client: { version: string; userAgent: string; viewportWidth: number }; screenshot?: { type: string; data: string } };

/** Deletes feedback, screenshots included, 12 months after it was sent (privacy notice), club by club on the owner connection like the other retention jobs. */
export async function purgeFeedback(owner: Db, at: Date) {
  // The owner may be a superuser, which row-level security does not bind, so the statement names the club.
  for (const { id } of (await owner.query("SELECT id FROM club")).rows)
    await withClub(owner, id, (c) => c.query("DELETE FROM feedback WHERE club_id = $1 AND at <= $2::timestamptz - interval '12 months'", [id, at]));
}

export function feedbackRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const admin = { preValidation: auth(db, "club_admin") };
  // shortcut: in-memory (one API instance, reset on restart), upgrade to a shared store when there is more than one instance.
  const hits = new Map<string, number[]>();

  api.post("/feedback", { preValidation: auth(db), bodyLimit: 2 * MAX_SHOT, schema: { body: isV2Api(api) ? bodyV2 : body } }, async (req, reply) => {
    const u = req.user!;
    const sender = u.actor?.id ?? u.id; // While acting, the sender is the real person (ADR 0025).
    const b = req.body as Body;
    if ((b.text === undefined) === (b.textSealed === undefined) || (b.screenshot && b.screenshotSealed)) throw new HttpError(400, "validation");
    let text = b.text?.trim() ?? null;
    if (text !== null && text.length < 5) throw new HttpError(400, "validation");
    // Only the suite byte and the length can be checked: the server cannot open a box.
    const box = (s: string, min: number, max: number) => {
      const x = dec(s);
      if (x[0] !== 1 || x.length < min || x.length > max) throw new HttpError(400, "validation");
      return x;
    };
    let textSealed = b.textSealed === undefined ? null : box(b.textSealed, 50, 20_050);
    let shotSealed = b.screenshotSealed ? box(b.screenshotSealed.data, 50, MAX_SEALED_SHOT) : null;
    let shot: Buffer | null = null;
    if (b.screenshot) {
      shot = BASE64.test(b.screenshot.data) ? Buffer.from(b.screenshot.data, "base64") : null;
      if (!shot || !shot.length || shot.length > MAX_SHOT || !MAGIC[b.screenshot.type].every((x, i) => shot![i] === x)) throw new HttpError(400, "validation");
    }
    const now = Date.now();
    const h = (hits.get(sender) ?? []).filter((t) => t > now - 3_600_000);
    if (h.length >= (cfg.appEnv === "prod" ? 10 : 100)) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil((h[0] + 3_600_000 - now) / 1000) });
    hits.set(sender, [...h, now]);

    const shotType = b.screenshot?.type ?? b.screenshotSealed?.type ?? null;
    // With a key, what an older client sends in clear is sealed before it is stored.
    if (cfg.feedbackPk) {
      if (text !== null) [textSealed, text] = [await seal(cfg.feedbackPk, Buffer.from(text)), null];
      if (shot) [shotSealed, shot] = [await seal(cfg.feedbackPk, shot), null];
    }
    const id = (await db.query(
      "INSERT INTO feedback (person_id, kind, text, page_path, page_title, client, env, screenshot, screenshot_type, text_sealed, screenshot_sealed) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id",
      [sender, b.kind, text, b.page?.path ?? null, b.page?.title ?? null, b.client, cfg.appEnv, shot, shotType, textSealed, shotSealed],
    )).rows[0].id;
    // Queued after the insert has committed, and a failure here is swallowed: the stored row is the record, the mail only a copy.
    try {
      const st = await getSettings(db), to = st.webmasterEmail.trim();
      const footer = `Gesendet von GeTu.club für ${st.clubName}.`;
      if (to) {
        const art = ART[b.kind], title = b.page?.title.trim() || "";
        const rows = [
          ["Art", art],
          ["Seite", b.page ? `${title ? `${title} ` : ""}${b.page.path}` : "nicht mitgesendet"],
          ["Version", `${b.client.version} · ${cfg.appEnv}`], ["Gerät", `${b.client.userAgent} · ${b.client.viewportWidth} px breit`],
          ...(shotType ? [["Bildschirmfoto", "mit Bildschirmfoto"]] : []),
          ["Zeit", new Date().toLocaleString("de-CH", { timeZone: "Europe/Zurich" })],
        ];
        const link = b.page ? `${cfg.publicUrl}${b.page.path}` : "";
        // Never the message, a screenshot or the sender's name (ADR 0012 decision 3).
        const note = `Neues Feedback (${art}, ${title || "ohne Seite"}) – lesen auf der Plattform-Seite Feedback`;
        await queueMail(db, {
          kind: "feedback", to, replyTo: u.emailVerified ? u.email : null,
          subject: `[GeTu.club Feedback] ${art} · ${title || "ohne Seite"}`.replace(/\s+/g, " ").slice(0, 200),
          text: `${note}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n${link ? `\nIn GeTu.club ansehen: ${link}\n` : ""}\n${footer}\n`,
          html: wrapHtml(cfg.publicUrl, `<p>${esc(note)}</p><p>${rows.map(([k, v]) => `${k}: ${esc(v)}`).join("<br>")}</p>${link ? `<p><a href="${esc(link)}">In GeTu.club ansehen</a></p>` : ""}`, footer),
        });
      }
    } catch (e) { req.log.error(e); }
    return reply.status(201).send((await db.query(`${select()} WHERE f.id = $1`, [id])).rows[0]);
  });

  api.get("/feedback", { ...admin, schema: { querystring: { type: "object", properties: { status: STATUS } } } }, async (req) =>
    (await db.query(`${select()} WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.at DESC, f.id LIMIT 200`, [(req.query as any).status ?? null])).rows);

  api.get("/feedback/:id/screenshot", admin, async (req, reply) => {
    const row = (await db.query("SELECT screenshot, screenshot_type FROM feedback WHERE id::text = $1", [(req.params as any).id])).rows[0];
    if (!row?.screenshot) throw new HttpError(404, "not_found");
    return reply.header("Content-Security-Policy", "default-src 'none'").header("X-Content-Type-Options", "nosniff").type(row.screenshot_type).send(row.screenshot);
  });

  api.patch("/feedback/:id", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["status"], properties: { status: STATUS } } } }, async (req) => {
    const id = (req.params as any).id;
    if (!(await db.query("UPDATE feedback SET status = $2 WHERE id = $1", [id, (req.body as any).status])).rowCount) throw new HttpError(404, "not_found");
    return (await db.query(`${select()} WHERE f.id = $1`, [id])).rows[0];
  });
}
