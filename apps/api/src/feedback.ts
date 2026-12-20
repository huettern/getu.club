import type { FastifyInstance } from "fastify";
import type { Config } from "./app.js";
import { auth } from "./auth.js";
import type { Db } from "./db.js";
import { HttpError } from "./errors.js";
import { esc, queueMail, wrapHtml } from "./mail.js";
import { getSettings } from "./settings.js";

const KIND = ["bug", "idea", "question"];
const ART: Record<string, string> = { bug: "Fehler", idea: "Verbesserung", question: "Frage" };
const STATUS = { type: "string", enum: ["new", "done"] };
export const SELECT = `SELECT f.id, f.at, CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id', p.id, 'name', p.name) END AS person, f.kind, f.text,
  CASE WHEN f.page_path IS NULL THEN NULL ELSE jsonb_build_object('path', f.page_path, 'title', coalesce(f.page_title, '')) END AS page, f.client, f.status, f.screenshot IS NOT NULL AS "hasScreenshot"
  FROM feedback f LEFT JOIN person p ON p.id = f.person_id`;

const MAX_SHOT = 1024 * 1024;
const MAGIC: Record<string, number[]> = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] };
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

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

type Body = { kind: string; text: string; page?: { path: string; title: string }; client: { version: string; userAgent: string; viewportWidth: number }; screenshot?: { type: string; data: string } };

export function feedbackRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const admin = { preValidation: auth(db, "club_admin") };
  // shortcut: in-memory (one API instance, reset on restart), upgrade to a shared store when there is more than one instance.
  const hits = new Map<string, number[]>();

  api.post("/feedback", { preValidation: auth(db), bodyLimit: 2 * MAX_SHOT, schema: { body } }, async (req, reply) => {
    const u = req.user!;
    const b = req.body as Body;
    const text = b.text.trim();
    if (text.length < 5) throw new HttpError(400, "validation");
    let shot: Buffer | null = null;
    if (b.screenshot) {
      shot = BASE64.test(b.screenshot.data) ? Buffer.from(b.screenshot.data, "base64") : null;
      if (!shot || !shot.length || shot.length > MAX_SHOT || !MAGIC[b.screenshot.type].every((x, i) => shot![i] === x)) throw new HttpError(400, "validation");
    }
    const now = Date.now();
    const h = (hits.get(u.id) ?? []).filter((t) => t > now - 3_600_000);
    if (h.length >= (cfg.appEnv === "prod" ? 10 : 100)) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil((h[0] + 3_600_000 - now) / 1000) });
    hits.set(u.id, [...h, now]);

    const id = (await db.query(
      "INSERT INTO feedback (person_id, kind, text, page_path, page_title, client, env, screenshot, screenshot_type) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
      [u.id, b.kind, text, b.page?.path ?? null, b.page?.title ?? null, b.client, cfg.appEnv, shot, shot ? b.screenshot!.type : null],
    )).rows[0].id;
    // Queued after the insert has committed, and a failure here is swallowed: the stored row is the record, the mail only a copy.
    try {
      const st = await getSettings(db), to = st.webmasterEmail.trim();
      const footer = `Gesendet von GeTu.club für ${st.clubName}.`;
      if (to) {
        const art = ART[b.kind], title = b.page?.title.trim() || "";
        const rows = [
          ["Von", `${u.name}${u.emailVerified && u.email ? ` <${u.email}>` : ""}`], ["Art", art],
          ["Seite", b.page ? `${title ? `${title} ` : ""}${b.page.path}` : "nicht mitgesendet"],
          ["Version", `${b.client.version} · ${cfg.appEnv}`], ["Gerät", `${b.client.userAgent} · ${b.client.viewportWidth} px breit`],
          ...(shot ? [["Bildschirmfoto", "mit Bildschirmfoto"]] : []),
          ["Zeit", new Date().toLocaleString("de-CH", { timeZone: "Europe/Zurich" })],
        ];
        const link = b.page ? `${cfg.publicUrl}${b.page.path}` : "";
        await queueMail(db, {
          kind: "feedback", to, replyTo: u.emailVerified ? u.email : null,
          subject: `[GeTu.club Feedback] ${art} · ${title || "ohne Seite"}`.replace(/\s+/g, " ").slice(0, 200),
          text: `${text}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n${link ? `\nIn GeTu.club ansehen: ${link}\n` : ""}\n${footer}\n`,
          html: wrapHtml(cfg.publicUrl, `<p>${esc(text).replace(/\n/g, "<br>")}</p><p>${rows.map(([k, v]) => `${k}: ${esc(v)}`).join("<br>")}</p>${link ? `<p><a href="${esc(link)}">In GeTu.club ansehen</a></p>` : ""}`, footer),
        });
      }
    } catch (e) { req.log.error(e); }
    return reply.status(201).send((await db.query(`${SELECT} WHERE f.id = $1`, [id])).rows[0]);
  });

  api.get("/feedback", { ...admin, schema: { querystring: { type: "object", properties: { status: STATUS } } } }, async (req) =>
    (await db.query(`${SELECT} WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.at DESC, f.id LIMIT 200`, [(req.query as any).status ?? null])).rows);

  api.get("/feedback/:id/screenshot", admin, async (req, reply) => {
    const row = (await db.query("SELECT screenshot, screenshot_type FROM feedback WHERE id::text = $1", [(req.params as any).id])).rows[0];
    if (!row?.screenshot) throw new HttpError(404, "not_found");
    return reply.header("Content-Security-Policy", "default-src 'none'").header("X-Content-Type-Options", "nosniff").type(row.screenshot_type).send(row.screenshot);
  });

  api.patch("/feedback/:id", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["status"], properties: { status: STATUS } } } }, async (req) => {
    const id = (req.params as any).id;
    if (!(await db.query("UPDATE feedback SET status = $2 WHERE id = $1", [id, (req.body as any).status])).rowCount) throw new HttpError(404, "not_found");
    return (await db.query(`${SELECT} WHERE f.id = $1`, [id])).rows[0];
  });
}
