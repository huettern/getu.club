import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { DEFAULT_ABBREVIATIONS } from "./abbreviations.js";
import { audit, platformAudit } from "./audit.js";
import { tx, withAccount, withClub, type Db } from "./db.js";
import { checkFeatures, FEATURES } from "./features.js";
import { HttpError } from "./errors.js";
import { linkMail, mailReady, queueMail } from "./mail.js";
import { invitePerson, namePart } from "./people.js";

/** The coach roles of a member: Leiter:in, Hauptleiter:in, Vereinsadmin (the highest one is what the UI shows). */
export const MEMBER_ROLES = { coach: ["coach"], head_coach: ["coach", "head_coach"], club_admin: ["coach", "head_coach", "club_admin"] } as const;
export const COACH ="'{coach,head_coach,club_admin}'::text[]";

export type NewClub = { slug: string; name: string; adminEmail: string; adminName?: string; adminFirstName?: string; adminLastName?: string; features?: string[] };
/** An account that already exists for an address: its login state, its name (that of its person in the club opened last) and the names of its clubs. */
export type Known = { id: string; pw: boolean; name: string | null; first: string | null; last: string | null; clubs: string[] };

/** The clubs an account is a member of (a coach role there), the club opened last first, through the account scope. */
const membershipsOf = async (db: Db, id: string) =>
  (await withAccount(db, id, (c) => c.query(`SELECT p.name, p.first_name, p.last_name, c.name AS club FROM person p JOIN club c ON c.id = p.club_id JOIN account a ON a.id = p.account_id
    WHERE p.account_id = $1 AND p.roles && ${COACH} ORDER BY (c.id = a.last_club_id) DESC, c.name`, [id]))).rows as { name: string; first_name: string; last_name: string; club: string }[];

/** The account with this (lower-cased) address, or null. */
export async function accountInfo(db: Db, email: string): Promise<Known | null> {
  const a = (await db.query("SELECT id, password_hash IS NOT NULL AS pw FROM account WHERE lower(email) = $1", [email])).rows[0];
  if (!a) return null;
  const ms = await membershipsOf(db, a.id);
  return { id: a.id, pw: a.pw, name: ms[0]?.name ?? null, first: ms[0]?.first_name ?? null, last: ms[0]?.last_name ?? null, clubs: ms.map((m) => m.club) };
}

/** How an account is named on the platform (ADR 0012 decision 7): its address, else its username, never a person's name. */
export async function accountName(db: Db, id: string): Promise<string> {
  return (await db.query("SELECT COALESCE(email, username) AS n FROM account WHERE id = $1", [id])).rows[0]?.n ?? "";
}

/** Name and clubs of a platform admin's account, for the admin list. */
export const accountClubs = async (db: Db, id: string) => (await membershipsOf(db, id)).map((m) => m.club);

/**
 * Puts an address into the open club (`c` is a transaction in that club) as a person with `roles`: on its existing account (409 `already_member` when it is in the club already) or on a new one.
 * An account without a password gets an invite (`url`; mailed when `send` is not false and mail is on), one with a password a notice mail. Audits with `by`.
 */
export async function addMember(c: PoolClient, o: { email: string; name?: string; firstName?: string; lastName?: string; roles: readonly string[]; known: Known | null; club: string; publicUrl: string; send?: boolean; by: "platform"; intro: string }) {
  // Name parts (v2), or one name that a database trigger splits (v1 and the CLI).
  const accountId = o.known?.id ?? (await c.query("INSERT INTO account (email) VALUES ($1) RETURNING id", [o.email])).rows[0].id;
  let personId: string;
  try {
    personId = (await c.query("INSERT INTO person (name, first_name, last_name, account_id, roles, section) VALUES ($1, $2, $3, $4, $5, 'Tu') RETURNING id", [o.firstName ?? o.name, o.firstName ?? "", o.lastName ?? "", accountId, o.roles])).rows[0].id;
  } catch (e: any) {
    throw e.code === "23505" ? new HttpError(409, "already_member") : e;
  }
  let url: string | null = null;
  let mailQueued = false;
  if (!o.known?.pw) ({ url, mailQueued } = await invitePerson(c, o.publicUrl, personId, { by: o.by, send: o.send, intro: o.intro }));
  else if (o.send ?? mailReady()) {
    mailQueued = await queueMail(c, linkMail({ kind: "member_added", to: o.email, subject: "GeTu.club: neuer Verein", publicUrl: o.publicUrl, intro: `Du bist jetzt Mitglied in «${o.club}» auf GeTu.club.\nBeim nächsten Anmelden kannst du den Verein auswählen.`, button: "GeTu.club öffnen", link: o.publicUrl, outro: "Dein Passwort bleibt wie es ist." }));
    if (mailQueued) await audit(c, o.by, "mail", "mail.member_queued", { personId });
  }
  return { personId, accountId, url, mailQueued };
}

/** The body of `createClub`, in the caller's transaction, whose scope is the new club `id`: the club, its default abbreviations, the first club admin and both log lines. */
export async function insertClub(c: PoolClient, o: { id: string; slug: string; name: string; features: readonly string[]; publicUrl: string; admin: { email: string; known: Known | null; send?: boolean; name?: string; firstName?: string; lastName?: string }; by: { accountId: string | null; name: string } }) {
  try {
    await c.query("INSERT INTO club (id, slug, name, features) VALUES ($1, $2, $3, $4)", [o.id, o.slug, o.name, o.features]);
  } catch (e: any) {
    throw e.code === "23505" ? new HttpError(409, "slug_taken") : e;
  }
  await c.query("INSERT INTO packet_getu_element_abbreviation (abbr, expansion) SELECT * FROM unnest($1::text[], $2::text[])", [DEFAULT_ABBREVIATIONS.map((a) => a[0]), DEFAULT_ABBREVIATIONS.map((a) => a[1])]);
  const intro = `Dein Verein «${o.name}» ist auf GeTu.club eingerichtet, du bist sein Admin.\nSetze dein Passwort über diesen Link. Danach meldest du dich mit dieser E-Mail-Adresse an.`;
  const m = await addMember(c, { ...o.admin, roles: MEMBER_ROLES.club_admin, club: o.name, publicUrl: o.publicUrl, by: "platform", intro });
  await audit(c, "platform", "system", "club.create", { slug: o.slug });
  await platformAudit(c, o.by, "clubs", "club.create", `Verein «${o.name}» angelegt`, o.id, { slug: o.slug, features: o.features });
  return m;
}

/**
 * An empty club (the default search abbreviations, no elements) plus its first club admin: on the account of `adminEmail` (created unverified when new) with, unless the account already has a password, a one-time invite whose link is returned (and mailed when mail is on).
 * `adminName` is needed only for a new address. Shared by `POST /platform/clubs` and the club CLI; `by` names the actor in the logs.
 */
export async function createClub(db: Db, b: NewClub, publicUrl: string, by: string, byAccount: string | null = null) {
  const features = b.features ?? FEATURES.filter((f) => f !== "contests");
  checkFeatures(features);
  const email = b.adminEmail.toLowerCase();
  const known = await accountInfo(db, email);
  // Name parts (v2), one name that a database trigger splits (v1 and the CLI), or the existing account's person.
  let who: { firstName?: string; lastName?: string; name?: string };
  if (b.adminFirstName !== undefined || b.adminLastName !== undefined) {
    if (b.adminFirstName === undefined || b.adminLastName === undefined) throw new HttpError(400, "validation");
    who = { firstName: namePart(b.adminFirstName), lastName: namePart(b.adminLastName) };
  } else if (b.adminName) who = { name: b.adminName };
  else if (known?.first) who = { firstName: known.first, lastName: known.last ?? "" };
  else throw new HttpError(400, "validation");
  const id = randomUUID();
  return tx(db, async (c) => {
    const m = await insertClub(c, { id, slug: b.slug, name: b.name, features, publicUrl, admin: { email, known, ...who }, by: { accountId: byAccount, name: by } });
    return { club: { id, slug: b.slug, name: b.name, hasLogo: false }, inviteUrl: m.url };
  }, { clubId: id });
}

/** Row count per club-owned table (plus login_session and invite) of the club with this slug, or null when there is none. Pass the owner pool: it crosses RLS only through the club scope. */
export async function clubRowCounts(db: Db, slug: string) {
  const club = (await db.query("SELECT id, name FROM club WHERE slug = $1", [slug])).rows[0] as { id: string; name: string } | undefined;
  if (!club) return null;
  return withClub(db, club.id, async (c) => {
    const tables = (await c.query("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'club_id' ORDER BY 1")).rows.map((r) => r.table_name as string);
    const counts: Record<string, number> = {};
    for (const t of tables) counts[t] = (await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE club_id = $1`, [club.id])).rows[0].n;
    return { ...club, counts };
  });
}

/**
 * Deletes a club with all its rows in one transaction (CLI only, irreversible; needs the owner connection).
 * Accounts are global and stay, even when this was their last club. Sessions and invites of the club go with the `club` row (ON DELETE CASCADE);
 * `platform_audit` rows keep their text and lose only `target_club_id` (ON DELETE SET NULL), and one «club deleted» entry is added.
 */
export async function deleteClub(db: Db, slug: string, by: string) {
  const info = await clubRowCounts(db, slug);
  if (!info) throw new HttpError(404, "not_found");
  await withClub(db, info.id, async (c) => {
    // Club tables reference each other (some without ON DELETE): retry the ones blocked by a foreign key until every table is empty.
    let todo = Object.keys(info.counts).filter((t) => t !== "login_session" && t !== "invite");
    while (todo.length) {
      const blocked: string[] = [];
      for (const t of todo) {
        await c.query("SAVEPOINT d");
        try {
          await c.query(`DELETE FROM ${t} WHERE club_id = $1`, [info.id]);
          await c.query("RELEASE SAVEPOINT d");
        } catch (e: any) {
          if (e.code !== "23503") throw e;
          await c.query("ROLLBACK TO SAVEPOINT d");
          blocked.push(t);
        }
      }
      if (blocked.length === todo.length) throw new Error(`Cannot empty: ${blocked.join(", ")}`);
      todo = blocked;
    }
    await c.query("DELETE FROM club WHERE id = $1", [info.id]);
    await platformAudit(c, { name: by }, "clubs", "club.delete", `Verein «${info.name}» gelöscht`, null, { slug, name: info.name, rows: info.counts });
  });
  return info;
}
