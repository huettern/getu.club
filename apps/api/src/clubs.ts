import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { DEFAULT_ABBREVIATIONS } from "./abbreviations.js";
import { audit, platformAudit } from "./audit.js";
import { now } from "./clock.js";
import { tx, withAccount, withClub, type Db, logErr } from "./db.js";
import { checkFeatures, FEATURES } from "./features.js";
import { HttpError } from "./errors.js";
import { esc, linkMail, mailReady, queueMail, wrapHtml } from "./mail.js";
import { invitePerson, lockNames, namePart, removePerson } from "./people.js";

/** The coach roles of a member: Leitung, Hauptleitung, Vereinsadmin (the highest one is what the UI shows). */
export const MEMBER_ROLES = { coach: ["coach"], head_coach: ["coach", "head_coach"], club_admin: ["coach", "head_coach", "club_admin"] } as const;
export const COACH ="'{coach,head_coach,club_admin}'::text[]";

export type NewClub = { slug: string; name: string; adminEmail: string; adminName?: string; adminFirstName?: string; adminLastName?: string; features?: string[] };
/** An account that already exists for an address: its login state, its name (that of its person in the club opened last) and the names of its clubs. */
export type Known = { id: string; pw: boolean; unverified?: boolean; name: string | null; first: string | null; last: string | null; clubs: string[] };

/** The clubs an account is a member of (a coach role there), the club opened last first, through the account scope. */
const membershipsOf = async (db: Db, id: string) =>
  (await withAccount(db, id, (c) => c.query(`SELECT p.name, p.first_name, p.last_name, c.name AS club FROM person p JOIN club c ON c.id = p.club_id JOIN account a ON a.id = p.account_id
    WHERE p.account_id = $1 AND p.roles && ${COACH} ORDER BY (c.id = a.last_club_id) DESC, c.name`, [id]))).rows as { name: string; first_name: string; last_name: string; club: string }[];

/** The account with this (lower-cased) address, or null. */
export async function accountInfo(db: Db, email: string): Promise<Known | null> {
  const a = (await db.query("SELECT id, password_hash IS NOT NULL AS pw, email_verified_at IS NULL AS unverified FROM account WHERE lower(email) = $1", [email])).rows[0];
  if (!a) return null;
  const ms = await membershipsOf(db, a.id);
  return { id: a.id, pw: a.pw, unverified: a.unverified, name: ms[0]?.name ?? null, first: ms[0]?.first_name ?? null, last: ms[0]?.last_name ?? null, clubs: ms.map((m) => m.club) };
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
export async function addMember(c: PoolClient, o: { email: string; name?: string; firstName?: string; lastName?: string; roles: readonly string[]; known: Pick<Known, "id" | "pw" | "unverified"> | null; club: string; publicUrl: string; send?: boolean; by: "platform" | "system"; intro: string }) {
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
  // A password on an unverified address may not be its owner's: clear it first, so the address gets an invite, not a reset nobody asked for.
  if (o.known?.pw && o.known.unverified) {
    await c.query("UPDATE account SET password_hash = NULL WHERE id = $1", [accountId]);
    await c.query("DELETE FROM login_session WHERE account_id = $1", [accountId]);
  }
  if (!o.known?.pw || o.known.unverified) ({ url, mailQueued } = await invitePerson(c, o.publicUrl, personId, { by: o.by, send: o.send, intro: o.intro }));
  else if (o.send ?? mailReady()) {
    mailQueued = await queueMail(c, linkMail({ kind: "member_added", to: o.email, subject: "GeTu.club: neuer Verein", intro: `Du bist jetzt Mitglied in «${o.club}» auf GeTu.club.\nBeim nächsten Anmelden kannst du den Verein auswählen.`, button: "GeTu.club öffnen", link: o.publicUrl, outro: "Dein Passwort bleibt wie es ist." }));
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
 * Deletes a club with all its rows in one transaction (irreversible; needs the owner connection).
 * Accounts that belong to no club any more go too, unless they are platform admins. With `due` (the hourly job) only a club that is still suspended and past `delete_after`. Sessions and invites of the club go with the `club` row (ON DELETE CASCADE);
 * `platform_audit` rows keep their text and lose only `target_club_id` (ON DELETE SET NULL), and one «club deleted» entry is added.
 */
export async function deleteClub(db: Db, slug: string, by: string, due?: Date) {
  const info = await clubRowCounts(db, slug);
  if (!info) throw new HttpError(404, "not_found");
  await withClub(db, info.id, async (c) => {
    // Checked again under the row lock, so a platform admin's cancellation wins.
    if (due && !(await c.query("SELECT 1 FROM club WHERE id = $1 AND status = 'suspended' AND delete_after <= $2 FOR UPDATE", [info.id, due])).rowCount) return;
    const accounts = (await c.query("SELECT account_id AS id FROM person WHERE club_id = $1 AND account_id IS NOT NULL ORDER BY account_id", [info.id])).rows;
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
    for (const { id } of accounts) {
      await c.query("SELECT set_config('app.account_id', $1, true)", [id]); // Lets the check see persons in other clubs.
      await c.query("DELETE FROM account WHERE id = $1 AND NOT platform_admin AND NOT EXISTS (SELECT 1 FROM person WHERE account_id = $1)", [id]);
    }
    await platformAudit(c, { name: by }, "clubs", "club.delete", `Verein «${info.name}» gelöscht`, null, { slug, name: info.name, rows: info.counts });
  });
  return info;
}

/** Deletes the clubs whose 60 days after «Verein mitlöschen» are over (hourly, on the owner connection). */
export async function purgeDeletedClubs(owner: Db, at: Date) {
  for (const { slug } of (await owner.query("SELECT slug FROM club WHERE status = 'suspended' AND delete_after <= $1", [at])).rows)
    await deleteClub(owner, slug, "System", at).catch((e) => console.error("club deletion:", logErr(e))); // One failing club does not keep the others.
}

const CLUB_GRACE_MS = 60 * 86400_000;
/**
 * Deletes an account at once (ADR 0027), in one transaction: it leaves every club (`removePerson` mode `leave`), a club in `deleteClubs` is suspended for 60 days, and a mail confirms it.
 * 409 `last_platform_admin`; 409 `last_admin` with `clubs` while it is the only admin of a club not in `deleteClubs`; 400 for an entry of which it is not the only admin.
 */
export async function deleteAccount(db: Db, accountId: string, deleteClubs: string[]) {
  await tx(db, async (c) => {
    const scope = (clubId: string) => c.query("SELECT set_config('app.club_id', $1, true)", [clubId]);
    const mine = (await c.query("SELECT id, club_id FROM person WHERE account_id = $1 ORDER BY club_id", [accountId])).rows as { id: string; club_id: string }[];
    // Club locks before account locks, the order `updatePerson` takes them in; a second admin who deletes at the same time waits here.
    for (const m of mine) {
      await scope(m.club_id);
      await lockNames(c);
    }
    const locked = (await c.query("SELECT id, email, username, platform_admin FROM account WHERE platform_admin OR id = $1 ORDER BY id FOR UPDATE", [accountId])).rows;
    const a = locked.find((x) => x.id === accountId);
    if (!a) return;
    if (a.platform_admin && locked.filter((x) => x.platform_admin).length === 1) throw new HttpError(409, "last_platform_admin");
    const sole: string[] = [];
    for (const m of mine) {
      await scope(m.club_id);
      // Only admins who can log in count. The club is named, because the account scope also shows one's own rows elsewhere.
      const r = (await c.query("SELECT COALESCE(bool_or(p.account_id = $1), false) AS me, count(*) FILTER (WHERE p.account_id <> $1 AND NOT a.login_locked)::int AS others FROM person p JOIN account a ON a.id = p.account_id WHERE p.club_id = $2 AND 'club_admin' = ANY(p.roles)", [accountId, m.club_id])).rows[0];
      if (r.me && !r.others) sole.push(m.club_id);
    }
    if (deleteClubs.some((id) => !sole.includes(id))) throw new HttpError(400, "validation");
    if (sole.some((id) => !deleteClubs.includes(id))) throw new HttpError(409, "last_admin", undefined, { clubs: (await c.query("SELECT id, name FROM club WHERE id = ANY($1) ORDER BY name", [sole])).rows });
    for (const m of mine) {
      await scope(m.club_id);
      await removePerson(c, m.id, { id: m.id }, "leave");
      if (deleteClubs.includes(m.club_id)) {
        const { name } = (await c.query("UPDATE club SET status = 'suspended', status_reason = 'Vom letzten Admin gelöscht', status_changed_at = now(), delete_after = $2 WHERE id = $1 RETURNING name", [m.club_id, new Date(+now() + CLUB_GRACE_MS)])).rows[0];
        // The account is named as the trigger of migration 055 would leave it.
        await platformAudit(c, { name: "Gelöschtes Konto" }, "clubs", "club.suspend", `Verein «${name}» gesperrt: Vom letzten Admin gelöscht, wird nach 60 Tagen gelöscht`, m.club_id);
      }
    }
    await scope(""); // The mail belongs to no club.
    await c.query("DELETE FROM login_attempt WHERE login = ANY($1)", [[a.email, a.username].filter(Boolean).map((x: string) => x.toLowerCase())]);
    await c.query("DELETE FROM registration WHERE email = lower($1)", [a.email]);
    await c.query("DELETE FROM account WHERE id = $1", [accountId]);
    if (a.email) {
      const text = "Dein Konto bei GeTu.club ist gelöscht.\nWarst du das nicht? Dann melde dich beim Admin deines Vereins.";
      await queueMail(c, { kind: "account_deleted", to: a.email, subject: "Dein Konto ist gelöscht", text: `Hoi\n\n${text}\n`, html: wrapHtml(`<p>Hoi</p><p>${esc(text).replace(/\n/g, "<br>")}</p>`) });
    }
  }, { accountId });
}
