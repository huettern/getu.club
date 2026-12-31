import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import type { Config } from "./app.js";
import { audit } from "./audit.js";
import { auth, cleanEmail, ipLimiter } from "./auth.js";
import { now } from "./clock.js";
import { addMember, MEMBER_ROLES } from "./clubs.js";
import { tx, withClub, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { linkMail, mailReady, queueMail } from "./mail.js";
import { newToken, sha256 } from "./password.js";
import { lockNames, namePart } from "./people.js";

const HOUR = 3600_000;
/** How long the mailed code works and an unconfirmed request is kept, and how long a confirmed one waits for approval (ADR 0030). */
const CODE_MS = 24 * HOUR, WAIT_MS = 30 * 24 * HOUR;
const ago = (ms: number) => new Date(+now() - ms);
const invalid = () => new HttpError(404, "invite_invalid");
const LINK_COLS = 'id, role, single_use AS "singleUse", approval, created_at AS "createdAt", expires_at AS "expiresAt"';
type Role = "coach" | "head_coach";

/** Deletes expired links and requests that waited too long (hourly, on the owner connection, so every statement names the club). */
export async function purgeJoins(owner: Db, at: Date) {
  for (const { id } of (await owner.query("SELECT id FROM club")).rows)
    await withClub(owner, id, async (c) => {
      await c.query("DELETE FROM join_link WHERE club_id = $1 AND expires_at <= $2", [id, at]);
      await c.query("DELETE FROM join_request WHERE club_id = $1 AND CASE WHEN confirmed_at IS NULL THEN created_at <= $2 ELSE confirmed_at <= $3 END", [id, new Date(+at - CODE_MS), new Date(+at - WAIT_MS)]);
    });
}

/** Join links and the requests made through them (ADR 0030). */
export function joinRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const ipLimit = ipLimiter(); // Counted apart from `login`, because a coaches' meeting shares one address.

  /** The link of a token that works now: without mail nothing can prove a mailbox, and a suspended club takes nobody in. */
  const open = async (token: string) => {
    const tokenHash = sha256(token);
    // The token hash shows exactly this row without knowing the club.
    const link = mailReady() ? (await tx(db, (c) => c.query(`SELECT ${LINK_COLS}, club_id AS "clubId" FROM join_link WHERE token_hash = $1 AND expires_at > $2`, [tokenHash, now()]), { tokenHash })).rows[0] : undefined;
    const clubName = link && (await db.query("SELECT name FROM club WHERE id = $1 AND status = 'active'", [link.clubId])).rows[0]?.name;
    if (!clubName) throw invalid();
    return { ...link, clubName } as { id: string; clubId: string; clubName: string; role: Role; approval: boolean; expiresAt: Date };
  };

  /** Puts the confirmed address into the club of `c`; 409 `already_member`. The account is read here, under its row lock, so `addMember` never acts on an outdated state. */
  const join = async (c: PoolClient, o: { email: string; firstName: string; lastName: string; role: Role; club: string; intro: string }) => {
    await assertNew(c, o.email);
    const known = (await c.query("SELECT id, password_hash IS NOT NULL AS pw, email_verified_at IS NULL AS unverified FROM account WHERE lower(email) = $1 FOR UPDATE", [o.email])).rows[0] ?? null;
    // `system`: nobody in the club sees the mailed link, so opening it proves the mailbox.
    return addMember(c, { email: o.email, firstName: o.firstName, lastName: o.lastName, roles: MEMBER_ROLES[o.role], known, club: o.club, publicUrl: cfg.publicUrl, by: "system", intro: `${o.intro}\nSetze dein Passwort über diesen Link. Danach meldest du dich mit dieser E-Mail-Adresse an.` });
  };
  const assertNew = async (c: Q, email: string) => {
    if ((await c.query("SELECT 1 FROM person p JOIN account a ON a.id = p.account_id WHERE lower(a.email) = $1", [email])).rowCount) throw new HttpError(409, "already_member");
  };
  /** Runs once more when another transaction created the account of this address meanwhile; the second run finds it. */
  const retried = <T>(fn: () => Promise<T>) => fn().catch((e) => { if (e.code !== "23505") throw e; return fn(); });

  /** Mails every club_admin who can log in that somebody waits, without the applicant's name or address (ADR 0030). */
  const tellAdmins = async (c: Q, club: string) => {
    const admins = (await c.query("SELECT a.email FROM person p JOIN account a ON a.id = p.account_id WHERE 'club_admin' = ANY(p.roles) AND a.password_hash IS NOT NULL AND a.email_verified_at IS NOT NULL AND NOT a.login_locked")).rows;
    for (const { email } of admins)
      await queueMail(c, linkMail({ kind: "join", to: email, subject: "GeTu.club: Anfrage wartet auf Freigabe", intro: `Jemand möchte «${club}» auf GeTu.club beitreten und wartet auf die Freigabe.`, button: "Anfrage ansehen", link: `${cfg.publicUrl}/admin/personen`, outro: "Den Namen siehst du nach dem Anmelden. Ohne Antwort wird die Anfrage nach 30 Tagen gelöscht." }));
  };

  const token = { type: "object", properties: { token: { type: "string" } } };

  api.get("/auth/join-links/:token", { schema: { params: token } }, async (req) => {
    const { clubName, role, approval, expiresAt } = await open((req.params as any).token);
    return { clubName, role, approval, expiresAt };
  });

  api.post("/auth/join-links/:token", { preValidation: ipLimit, schema: { params: token, body: { type: "object", additionalProperties: false, required: ["email"], properties: { email: { type: "string", minLength: 3, maxLength: 200 } } } } }, async (req, reply) => {
    const t = (req.params as any).token as string;
    const link = await open(t);
    const email = cleanEmail((req.body as { email: string }).email);
    const code = newToken();
    // No account is looked up: every address gets the same answer and the same mail. The lock keeps parallel requests from all passing the limits.
    await withClub(db, link.clubId, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('join:' || current_setting('app.club_id')))");
      const at = now();
      const n = (await c.query("SELECT count(*)::int AS total, min(created_at) AS oldest, count(*) FILTER (WHERE email = $2)::int AS mine, count(*) FILTER (WHERE email = $2 AND created_at > $3)::int AS recent FROM join_request WHERE created_at > $1", [ago(HOUR), email, ago(60_000)])).rows[0];
      if (n.total >= 60) throw new HttpError(429, "rate_limited", undefined, { retryAfter: Math.ceil((+n.oldest + HOUR - +at) / 1000) });
      if (n.mine >= 5 || n.recent) return;
      await c.query("INSERT INTO join_request (link_id, code_hash, email, role, created_at) VALUES ($1, $2, $3, $4, $5)", [link.id, sha256(code), email, link.role, at]);
      await queueMail(c, linkMail({ kind: "join", to: email, subject: "Bestätige deine E-Mail-Adresse für GeTu.club", intro: `Mit dieser Adresse möchte jemand «${link.clubName}» auf GeTu.club beitreten. Über diesen Link machst du weiter:`, button: "Weiter", link: `${cfg.publicUrl}/beitreten/${t}/${code}`, outro: "Gültig für höchstens 24 Stunden und nur einmal.\nWarst du das nicht? Dann ignoriere diese E-Mail." }));
    });
    return reply.status(202).send();
  });

  const part = { type: "string", minLength: 1, maxLength: 100 };
  api.post("/auth/join-links/:token/confirm", { preValidation: ipLimit, schema: { params: token, body: { type: "object", additionalProperties: false, required: ["code", "firstName", "lastName"], properties: { code: { type: "string", minLength: 1, maxLength: 100 }, firstName: part, lastName: part } } } }, async (req) => {
    const link = await open((req.params as any).token);
    const b = req.body as { code: string; firstName: string; lastName: string };
    const [firstName, lastName] = [namePart(b.firstName), namePart(b.lastName)];
    // One transaction: any refusal rolls back, so the link and the code stay usable.
    return retried(() => withClub(db, link.clubId, async (c) => {
      await lockNames(c); // Before any row, the order of `acceptInvite`.
      // A second confirmation of a single-use link waits here and then finds no link.
      const l = (await c.query('SELECT single_use AS "singleUse", approval FROM join_link WHERE id = $1 AND expires_at > $2 FOR UPDATE', [link.id, now()])).rows[0];
      const r = l && (await c.query("SELECT id, email, role FROM join_request WHERE code_hash = $1 AND link_id = $2 AND confirmed_at IS NULL AND created_at > $3 FOR UPDATE", [sha256(b.code), link.id, ago(CODE_MS)])).rows[0];
      if (!r) throw invalid();
      let out: { state: "joined" | "requested"; inviteUrl?: string };
      if (l.approval) {
        await assertNew(c, r.email);
        await c.query("UPDATE join_request SET first_name = $2, last_name = $3, confirmed_at = $4 WHERE id = $1", [r.id, firstName, lastName, now()]);
        out = { state: "requested" };
      } else {
        const m = await join(c, { email: r.email, firstName, lastName, role: r.role, club: link.clubName, intro: `Du bist «${link.clubName}» auf GeTu.club beigetreten.` });
        await audit(c, { id: m.personId }, "people", "person.join", { personId: m.personId, role: r.role, joinLinkId: link.id });
        out = { state: "joined", ...(m.url && { inviteUrl: m.url }) };
      }
      const gone = (await c.query("DELETE FROM join_request WHERE email = $1 AND (id <> $2 OR $3) RETURNING confirmed_at", [r.email, r.id, !l.approval])).rows;
      // A request that replaces a waiting one is no news to the admins.
      if (l.approval && !gone.some((g) => g.confirmed_at)) await tellAdmins(c, link.clubName);
      if (l.singleUse) await c.query("DELETE FROM join_link WHERE id = $1", [link.id]);
      return out;
    }));
  });

  const admin = { preValidation: auth(db, "club_admin") };

  api.get("/join-links", admin, async () => (await db.query(`SELECT ${LINK_COLS} FROM join_link WHERE expires_at > $1 ORDER BY created_at DESC, id`, [now()])).rows);

  api.post("/join-links", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["role", "validDays", "singleUse", "approval"], properties: { role: { type: "string", enum: ["coach", "head_coach"] }, validDays: { type: "integer", minimum: 1, maximum: 30 }, singleUse: { type: "boolean" }, approval: { type: "boolean" } } } } }, async (req, reply) => {
    const b = req.body as { role: Role; validDays: number; singleUse: boolean; approval: boolean };
    const t = newToken();
    const link = await tx(db, async (c) => {
      const at = now();
      const l = (await c.query(`INSERT INTO join_link (token_hash, role, single_use, approval, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${LINK_COLS}`, [sha256(t), b.role, b.singleUse, b.approval, at, new Date(+at + b.validDays * 24 * HOUR)])).rows[0];
      await audit(c, req.user!, "people", "join_link.create", { joinLinkId: l.id, ...b });
      return l;
    });
    reply.status(201);
    return { link, url: `${cfg.publicUrl}/beitreten/${t}` };
  });

  api.delete("/join-links/:id", admin, async (req, reply) => {
    await tx(db, async (c) => {
      const l = (await c.query("DELETE FROM join_link WHERE id = $1 RETURNING id, role", [(req.params as any).id])).rows[0];
      if (!l) throw new HttpError(404, "not_found");
      await audit(c, req.user!, "people", "join_link.delete", { joinLinkId: l.id, role: l.role });
    });
    return reply.status(204).send();
  });

  api.get("/join-requests", admin, async () =>
    (await db.query('SELECT id, first_name AS "firstName", last_name AS "lastName", email, role, confirmed_at AS "requestedAt" FROM join_request WHERE confirmed_at > $1 ORDER BY confirmed_at, id', [ago(WAIT_MS)])).rows,
  );

  api.post("/join-requests/:id/approve", admin, async (req) => {
    const clubName = (await db.query("SELECT name FROM club WHERE id = $1", [req.user!.clubId])).rows[0].name as string;
    return retried(() => tx(db, async (c) => {
      await lockNames(c);
      const r = (await c.query('SELECT id, first_name AS "firstName", last_name AS "lastName", email, role FROM join_request WHERE id = $1 AND confirmed_at > $2 FOR UPDATE', [(req.params as any).id, ago(WAIT_MS)])).rows[0];
      if (!r) throw new HttpError(404, "not_found");
      const m = await join(c, { ...r, club: clubName, intro: `Deine Anfrage für «${clubName}» auf GeTu.club wurde angenommen.` });
      await audit(c, req.user!, "people", "join_request.approve", { joinRequestId: r.id, personId: m.personId, role: r.role });
      await c.query("DELETE FROM join_request WHERE email = $1", [r.email]);
      return { personId: m.personId };
    }));
  });

  api.delete("/join-requests/:id", admin, async (req, reply) => {
    await tx(db, async (c) => {
      const r = (await c.query("DELETE FROM join_request WHERE id = $1 AND confirmed_at IS NOT NULL RETURNING id, role", [(req.params as any).id])).rows[0];
      if (!r) throw new HttpError(404, "not_found");
      await audit(c, req.user!, "people", "join_request.refuse", { joinRequestId: r.id, role: r.role });
    });
    return reply.status(204).send();
  });
}
