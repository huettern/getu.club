import { readFileSync } from "node:fs";
import nodemailer from "nodemailer";
import type { Config } from "./app.js";
import { audit } from "./audit.js";
import type { PoolClient } from "pg";
import { tx, withClub, withPlatform, type Db, type Q, logErr } from "./db.js";
import { getSettings } from "./settings.js";

export type Transport = { sendMail(m: { from: string; to: string; replyTo?: string; subject: string; text: string; html: string; attachments?: { filename: string; content: Buffer; cid: string; contentDisposition: "inline" }[] }): Promise<unknown> };
export type Mail = { kind: string; to: string; replyTo?: string | null; subject: string; text: string; html: string };

// The transport is installed once at startup (server.ts) or by a test; with none installed, mail is off.
let transport: Transport | null = null;
export const setTransport = (t: Transport | null) => void (transport = t);

/** Port 1025 without a user (Mailpit, the local test mail server) is plain; with a user it must use STARTTLS (an upgrade of a plain connection to TLS) or TLS on port 465. */
export const smtpTransport = (c: Config): Transport =>
  nodemailer.createTransport({ host: c.smtpHost, port: c.smtpPort, secure: c.smtpPort === 465, ignoreTLS: !c.smtpUser, requireTLS: !!c.smtpUser, auth: c.smtpUser ? { user: c.smtpUser, pass: c.smtpPassword } : undefined },
    // These headers stop Mailjet (https://dev.mailjet.com/smtp-relay/custom-headers/) from adding an open pixel and rewriting links.
    { headers: { "X-Mailjet-TrackOpen": "0", "X-Mailjet-TrackClick": "0" } });

/** Dev and test must never reach a real mail server. */
export function assertMailGuard(c: Pick<Config, "appEnv" | "mailEnabled" | "smtpHost">) {
  if (c.appEnv !== "prod" && c.mailEnabled && !["mailpit", "localhost", "127.0.0.1"].includes(c.smtpHost))
    throw new Error(`Refusing to start: APP_ENV "${c.appEnv}" must send mail only to mailpit, localhost or 127.0.0.1 (SMTP_HOST is "${c.smtpHost}").`);
}

/** True when a transport is installed, i.e. queueMail will store the mail. */
export const mailReady = () => !!transport;

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const ACCOUNT_FOOTER = "Gesendet von GeTu.club";
// The header image travels inside each mail (Content-ID), so opening a mail loads nothing from a server and Gmail shows it.
// It is read at import, so a missing file stops the start and not the first mail.
const HEADER = { filename: "email-header.png", content: readFileSync(new URL("../../web/public/email-header.png", import.meta.url)), cid: "email-header", contentDisposition: "inline" as const };
const images = (html: string) => (html.includes(`src="cid:${HEADER.cid}"`) ? [HEADER] : undefined);
/** Brand header image above the content, footer line below it. */
export const wrapHtml = (body: string, footer = ACCOUNT_FOOTER) => `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><img src="cid:${HEADER.cid}" width="600" height="120" alt="GeTu.club">${body}<p>${esc(footer)}</p></div>`;
/** The one mail shape of the app: greeting (never with a name, ADR 0012 decision 3), intro, one button-link, outro (plain text and minimal HTML with the same words). */
export const linkMail = (m: { kind: string; to: string; subject: string; intro: string; button: string; link: string; outro: string }): Mail => {
  return {
    kind: m.kind, to: m.to, subject: m.subject,
    text: `Hoi\n\n${m.intro}\n\n${m.link}\n\n${m.outro}\n\n${ACCOUNT_FOOTER}\n`,
    html: wrapHtml(`<p>Hoi</p><p>${esc(m.intro).replace(/\n/g, "<br>")}</p><p><a href="${m.link}">${esc(m.button)}</a></p><p>Funktioniert der Knopf nicht: ${m.link}</p><p>${esc(m.outro).replace(/\n/g, "<br>")}</p>`),
  };
};

let wake: (() => void) | null = null;

/** Stores a mail and wakes the worker. Returns false and stores nothing when mail is off, so callers never fail because of it. */
export async function queueMail(db: Q, m: Mail): Promise<boolean> {
  if (!transport) return false;
  await db.query("INSERT INTO mail_outbox (kind, to_addr, reply_to, subject, text_body, html_body) VALUES ($1, $2, $3, $4, $5, $6)", [m.kind, m.to, m.replyTo ?? null, m.subject, m.text, m.html]);
  wake?.();
  return true;
}

const address = (mailFrom: string) => mailFrom.match(/<([^>]+)>/)?.[1] ?? mailFrom;

/** Sends at once, without the outbox: its rows belong to a club, and a platform admin may have none chosen. Throws when the mail server refuses. */
export async function sendNow(mailFrom: string, m: Mail) {
  await transport?.sendMail({ from: `"GeTu.club" <${address(mailFrom)}>`, to: m.to, subject: m.subject, text: m.text, html: m.html, attachments: images(m.html) });
}

const RETRY_MINUTES = [1, 5, 30];
// A link is a URL with a long token as a path segment; the stored body keeps the words, never a usable link.
const LINK = /https?:\/\/[^\s"'<>]*(?<!\/)\/[\w-]{20,}[^\s"'<>]*/g;
export const redact = (s: string) => s.replace(LINK, "[Link entfernt]");

/** Sends every pending mail that is due, club by club and then those without a club; one mail failing does not stop the others. */
export async function processOutbox(db: Db, cfg: Pick<Config, "mailFrom">) {
  if (!transport) return;
  // Mails of a suspended club wait.
  const clubs: (string | null)[] = (await db.query("SELECT id FROM club WHERE status = 'active'")).rows.map((r) => r.id);
  // One club's failure, such as a database error, must not stop the mail of the others.
  for (const id of [...clubs, null]) await processClub(db, cfg, id).catch((e) => console.error(logErr(e)));
}

/** `clubId` null: the mails without a club (registration, deleted account), which only a transaction without a club sees. */
async function processClub(db: Db, cfg: Pick<Config, "mailFrom">, clubId: string | null) {
  const inClub = <T>(fn: (c: PoolClient) => Promise<T>) => tx(db, fn, clubId ? { clubId } : {});
  // Account mails carry no club; the feedback mail goes to the club's webmaster, so it names the club.
  const addr = address(cfg.mailFrom);
  const from = (kind: string, club: string) => `"GeTu.club${kind === "feedback" ? ` · ${club.replace(/["\\]/g, "")}` : ""}" <${addr}>`;
  const due = (await inClub((c) => c.query("SELECT id, kind, to_addr, reply_to, subject, text_body, html_body, attempts FROM mail_outbox WHERE status = 'pending' AND next_at <= now() AND club_id IS NOT DISTINCT FROM $1 ORDER BY id LIMIT 50", [clubId]))).rows;
  if (!due.length) return;
  const club = (await inClub((c) => getSettings(c))).clubName;
  for (const m of due) {
    try {
      await transport!.sendMail({ from: from(m.kind, club), to: m.to_addr, replyTo: m.reply_to ?? undefined, subject: m.subject, text: m.text_body, html: m.html_body, attachments: images(m.html_body) });
      await inClub((c) => c.query("UPDATE mail_outbox SET status = 'sent', sent_at = now(), last_attempt_at = now(), last_error = NULL, text_body = $2, html_body = $3 WHERE id = $1", [m.id, redact(m.text_body), redact(m.html_body)]));
    } catch (e) {
      const n = m.attempts + 1;
      const final = n > RETRY_MINUTES.length;
      // A mail that will not be retried must not keep its usable link, in the table or in backups.
      if (final) await inClub((c) => c.query("UPDATE mail_outbox SET text_body = $2, html_body = $3 WHERE id = $1", [m.id, redact(m.text_body), redact(m.html_body)]));
      await inClub(async (c) => {
        await c.query("UPDATE mail_outbox SET attempts = $2, last_error = $3, last_attempt_at = now(), status = $4, next_at = now() + make_interval(mins => $5) WHERE id = $1", [m.id, n, String((e as Error).message ?? e).slice(0, 500), final ? "failed" : "pending", RETRY_MINUTES[n - 1] ?? 0]);
        if (final && clubId) await audit(c, "system", "mail", "mail.failed", { mailId: m.id, kind: m.kind, attempts: n });
        else if (final) console.error(`mail ${m.id} (${m.kind}) failed after ${n} attempts`); // `audit_log` needs a club.
      });
    }
  }
}

/** Deletes sent and failed mails 7 days after their last attempt, club by club and then those without a club, on the owner connection like the other retention jobs; pending ones stay. */
export async function purgeMail(owner: Db, at: Date) {
  // The owner may be a superuser, which row-level security does not bind, so the statement names the club.
  for (const { id } of (await owner.query("SELECT id FROM club")).rows)
    await withClub(owner, id, (c) => c.query("DELETE FROM mail_outbox WHERE club_id = $1 AND status <> 'pending' AND last_attempt_at < $2::timestamptz - interval '7 days'", [id, at]));
  await withPlatform(owner, (c) => c.query("DELETE FROM mail_outbox WHERE club_id IS NULL AND status <> 'pending' AND last_attempt_at < $1::timestamptz - interval '7 days'", [at]));
}

/** shortcut: one API instance, so one worker and no row locking; upgrade with FOR UPDATE SKIP LOCKED (a row lock that skips rows another worker holds) when there are several instances. */
export function startMailWorker(db: Db, cfg: Pick<Config, "mailFrom">, log: (e: unknown) => void = (e) => console.error(logErr(e))) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await processOutbox(db, cfg); } catch (e) { log(e); } finally { busy = false; }
  };
  const timer = setInterval(tick, 15_000);
  wake = () => void tick();
  return () => { clearInterval(timer); wake = null; };
}
