import { audit } from "./audit.js";
import { zurichToday } from "./clock.js";
import { dropLostScopes } from "./crypto.js";
import type { Q } from "./db.js";
import { HttpError } from "./errors.js";
import { linkMail, mailReady, queueMail } from "./mail.js";
import { newToken, sha256 } from "./password.js";
import { getSettings } from "./settings.js";

// The people logic shared by the club admin (auth.ts) and the platform admin (platform.ts). Every function runs in the club's scope (`c` is a transaction in that club) and audits with `by`:
// `by` is a user, or "platform" (a platform admin or the command line) or "system" (a join link, ADR 0030), so the club's log shows who acted without a person row.
type By = { id: string } | "platform" | "system";

export const CLUB = "nullif(current_setting('app.club_id', true), '')::uuid"; // The request's club, for rows that need it without a column default.
export const when = (d: Date | string) => new Date(d).toLocaleString("de-CH", { timeZone: "Europe/Zurich", dateStyle: "short", timeStyle: "short" });
/** Takes the club's display-name lock (the key the migration uses) before any person row is locked: a writer holding it must never wait for a row that this one holds. */
export const lockNames = (c: Q) => c.query(`SELECT pg_advisory_xact_lock(hashtext('person_names:' || ${CLUB}))`);
export const fullName = (first: string, last: string) => `${first} ${last}`.trim();
/** A name part of API v2: trimmed, and not empty once trimmed (the schema's minLength counts the spaces). */
export const namePart = (v: string) => { const t = v.trim(); if (!t) throw new HttpError(400, "validation"); return t; };
export const LEADER_ROLES = ["coach", "head_coach", "club_admin"];
export const roleText = (r: string[]) => (r.includes("club_admin") ? "Admin" : r.includes("head_coach") ? "Hauptleitung" : r.includes("coach") ? "Leitung" : "ohne Login-Rolle");
export const jsTaken = (e: any) => (e.code === "23505" && /^person_club_js_number(_bidx)?$/.test(e.constraint) ? new HttpError(409, "js_number_taken") : e);
export const taken = (e: any) => (e.code === "23505" ? (/^person_club_js_number(_bidx)?$/.test(e.constraint) ? jsTaken(e) : new HttpError(409, "email_taken")) : e);

/** Locks the club's admins who have an account (so concurrent changes cannot both pass) and refuses when `id` is the last unlocked one, the last who can log in. */
export const keepAnAdmin = async (c: Q, id: string) => {
  const admins = (await c.query("SELECT p.id, a.login_locked FROM person p JOIN account a ON a.id = p.account_id WHERE 'club_admin' = ANY(p.roles) FOR UPDATE OF p")).rows;
  const others = admins.filter((a) => a.id !== id && !a.login_locked).length;
  if (!others && admins.some((a) => a.id === id && !a.login_locked)) throw new HttpError(409, "last_admin");
};

/** Whether an account is more than the request's club: it has a person in another club or is a platform admin. A club admin must not reset, lock or re-address it, as that would hand them the other clubs. */
export async function sharedAccount(c: Q, acc: string) {
  // The account scope lets the check see the persons of other clubs.
  const prev = (await c.query("SELECT current_setting('app.account_id', true) AS v")).rows[0].v ?? "";
  await c.query("SELECT set_config('app.account_id', $1, true)", [acc]);
  const a = (await c.query("SELECT platform_admin FROM account WHERE id = $1 FOR UPDATE", [acc])).rows[0]; // a club or a platform admin that adds the account meanwhile waits for this change
  const elsewhere = (await c.query("SELECT 1 FROM person WHERE account_id = $1 AND club_id <> " + CLUB, [acc])).rowCount;
  await c.query("SELECT set_config('app.account_id', $1, true)", [prev]);
  return !!a?.platform_admin || !!elsewhere;
}

/** Name, e-mail (already cleaned), roles and login lock of a person; returns the log `detail` (changed field names and new roles, never a value of a name or address), or null when nothing changed. `self` is the caller's own person, who cannot lock themselves. */
export async function updatePerson(c: Q, id: string, b: { name?: string; firstName?: string; lastName?: string; email?: string; roles?: string[]; loginLocked?: boolean; jsNumber?: string | null; coachFunction?: string; firstNameCt?: Buffer; lastNameCt?: Buffer; coachFunctionCt?: Buffer; jsNumberCt?: Buffer; jsNumberBidx?: Buffer }, by: By, self?: string) {
  await lockNames(c);
  const cur = (await c.query("SELECT p.name, p.first_name, p.last_name, p.roles, p.js_number, p.coach_function, p.account_id, a.email, COALESCE(a.email_verified_at IS NOT NULL, false) AS verified, COALESCE(a.login_locked, false) AS login_locked FROM person p LEFT JOIN account a ON a.id = p.account_id WHERE p.id = $1 FOR UPDATE OF p", [id])).rows[0];
  if (!cur) throw new HttpError(404, "not_found");
  // A v1 rename sends back what the screen showed (display, first or full name); it must not overwrite the last name.
  const sent = b.name?.trim().toLowerCase();
  if (sent !== undefined && [cur.name, cur.first_name, fullName(cur.first_name, cur.last_name)].some((x: string) => x.toLowerCase() === sent)) b = { ...b, name: undefined };
  const v2Name = b.firstName !== undefined || b.lastName !== undefined;
  const oldFull = fullName(cur.first_name, cur.last_name);
  const newFull = fullName(b.firstName ?? cur.first_name, b.lastName ?? cur.last_name);
  if (b.roles?.includes("js_coach") && !b.roles.some((r) => LEADER_ROLES.includes(r))) throw new HttpError(400, "validation"); // The J+S coach role (Jugend+Sport) is held next to a coach role.
  const locking = b.loginLocked === true && !!cur.account_id && !cur.login_locked;
  if (locking && id === self) throw new HttpError(409, "cannot_lock_self");
  if (locking || (b.roles && !b.roles.includes("club_admin") && cur.roles.includes("club_admin"))) await keepAnAdmin(c, id);
  const newEmail = b.email !== undefined && b.email !== cur.email?.toLowerCase();
  let acc: string | null = cur.account_id;
  const lock = b.loginLocked !== undefined && !!acc && b.loginLocked !== cur.login_locked;
  if (by !== "platform" && acc && (newEmail || lock) && (await sharedAccount(c, acc))) throw new HttpError(409, "account_shared");
  try {
    await c.query("UPDATE person SET name = COALESCE($2, name), first_name = COALESCE($7, first_name), last_name = COALESCE($8, last_name), roles = COALESCE($3, roles), js_number = CASE WHEN $4 THEN $5 ELSE js_number END, coach_function = COALESCE($6, coach_function), first_name_ct = COALESCE($9, first_name_ct), last_name_ct = COALESCE($10, last_name_ct), coach_function_ct = COALESCE($11, coach_function_ct), js_number_ct = COALESCE($12, js_number_ct), js_number_bidx = COALESCE($13, js_number_bidx) WHERE id = $1", [id, b.name ?? null, b.roles ?? null, b.jsNumber !== undefined, b.jsNumber ?? null, b.coachFunction ?? null, b.firstName ?? null, b.lastName ?? null, b.firstNameCt ?? null, b.lastNameCt ?? null, b.coachFunctionCt ?? null, b.jsNumberCt ?? null, b.jsNumberBidx ?? null]);
    if (acc && b.loginLocked !== undefined) await c.query("UPDATE account SET login_locked = $2 WHERE id = $1", [acc, b.loginLocked]);
    if (newEmail) {
      if (acc) await c.query("UPDATE account SET email = $2, email_verified_at = NULL WHERE id = $1", [acc, b.email]);
      else {
        acc = (await c.query("INSERT INTO account (email) VALUES ($1) RETURNING id", [b.email])).rows[0].id;
        await c.query("UPDATE person SET account_id = $2 WHERE id = $1", [id, acc]);
      }
    }
  } catch (e) {
    throw taken(e);
  }
  if (b.roles) await dropLostScopes(c, acc, cur.roles, b.roles);
  if (newEmail) await c.query("DELETE FROM invite WHERE person_id = $1 AND used_at IS NULL", [id]); // The invite was made for the old address.
  if (acc && (locking || (newEmail && cur.verified))) await c.query("DELETE FROM login_session WHERE account_id = $1", [acc]);
  // Without a coach role there is no login, so the open sessions in this club end too.
  if (acc && b.roles && !b.roles.some((r) => LEADER_ROLES.includes(r))) await c.query("DELETE FROM login_session WHERE account_id = $1 AND club_id = " + CLUB, [acc]);
  const roles = !!b.roles && (roleText(b.roles) !== roleText(cur.roles) || b.roles.includes("js_coach") !== cur.roles.includes("js_coach"));
  const renamed = v2Name && newFull !== oldFull;
  const changed = [
    b.name !== undefined && b.name !== cur.name && "name",
    renamed && b.firstName !== undefined && b.firstName !== cur.first_name && "firstName",
    renamed && b.lastName !== undefined && b.lastName !== cur.last_name && "lastName",
    newEmail && "email",
    roles && "roles",
    b.coachFunction && b.coachFunction !== cur.coach_function && "coachFunction",
    b.jsNumber !== undefined && b.jsNumber !== cur.js_number && "jsNumber",
    lock && "loginLocked",
  ].filter(Boolean);
  if (!changed.length) return null;
  const detail = { personId: id, fields: changed, ...(roles && { roles: b.roles }), ...(lock && { loginLocked: b.loginLocked }) };
  await audit(c, by, "people", "person.update", detail);
  return detail;
}

/**
 * Takes a person out of the club. `delete` removes the row (the club admin's "Person entfernen"); `unlink` is the platform's: the row stays when it is a gymnast or has history
 * (attendance, hints, log authorship), without account and coach roles; `delete` refuses that for someone who is only a participant. Both: 409 `last_admin` / `person_in_use` (a slot from today on, or a regular coach), the sessions of the account in this club end, an account nobody belongs to any more goes too.
 * `leave` is one's own account deletion (ADR 0027): the row always stays, future slots open instead of `person_in_use`, devices and preferences go; the caller decides about the last admin.
 */
export async function removePerson(c: Q, id: string, by: By, mode: "delete" | "unlink" | "leave") {
  await lockNames(c);
  const cur = (await c.query("SELECT roles, account_id FROM person WHERE id = $1 FOR UPDATE", [id])).rows[0];
  if (!cur) throw new HttpError(404, "not_found");
  if (mode !== "leave" && cur.roles.includes("club_admin")) await keepAnAdmin(c, id);
  await dropLostScopes(c, cur.account_id, cur.roles, []);
  if (mode === "leave") {
    await c.query("UPDATE coach_slot SET person_id = NULL, origin = NULL, until_time = NULL WHERE person_id = $1 AND group_session_id IN (SELECT gs.id FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE x.date >= $2)", [id, zurichToday()]);
    for (const t of ["regular_coach", "push_device", "person_pref", "push_sent"]) await c.query(`DELETE FROM ${t} WHERE person_id = $1`, [id]);
  }
  // Past slots are history, not a use: they keep the row, but must not keep the login and the keys.
  else if ((await c.query("SELECT 1 FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE s.person_id = $1 AND x.date >= $2 UNION ALL SELECT 1 FROM regular_coach WHERE person_id = $1 LIMIT 1", [id, zurichToday()])).rowCount) throw new HttpError(409, "person_in_use");
  const keep = async (roles: string[]) => {
    await c.query("DELETE FROM invite WHERE person_id = $1 AND used_at IS NULL", [id]);
    await c.query("UPDATE person SET account_id = NULL, roles = $2 WHERE id = $1", [id, roles]);
  };
  if (mode !== "delete" && cur.roles.includes("participant")) await keep(["participant"]);
  else if (mode === "leave") await keep([]);
  else {
    await c.query("SAVEPOINT remove_person");
    try {
      await c.query("DELETE FROM person WHERE id = $1", [id]);
    } catch (e: any) {
      // For someone who is only a participant, a kept row would look like nothing happened.
      if (e.code !== "23503" || (mode === "delete" && cur.roles.join() === "participant")) throw e;
      await c.query("ROLLBACK TO SAVEPOINT remove_person");
      await keep(cur.roles.includes("participant") ? ["participant"] : []);
    }
  }
  if (cur.account_id) {
    await c.query("DELETE FROM login_session WHERE account_id = $1 AND club_id = " + CLUB, [cur.account_id]);
    // An account nobody belongs to any more goes too, so its address is free again. The account scope lets the check see its persons in other clubs.
    await c.query("SELECT set_config('app.account_id', $1, true)", [cur.account_id]);
    await c.query("DELETE FROM account WHERE id = $1 AND NOT platform_admin AND NOT EXISTS (SELECT 1 FROM person WHERE account_id = $1)", [cur.account_id]);
  }
  await audit(c, by, "people", "person.delete", { personId: id });
}

/** A one-time link for a person with an address: invite, or reset when the account has a password. `intro` is the invite mail's opening (the reset mail has its own). */
export async function invitePerson(c: Q, publicUrl: string, id: string, o: { by: By; send?: boolean; intro: string }) {
  const t = newToken();
  await lockNames(c); // Account deletion holds it while it locks the account and then the person.
  // Open links before the person and the account, the order `acceptInvite` takes them in.
  await c.query("SELECT 1 FROM invite WHERE person_id = $1 AND used_at IS NULL AND purpose <> 'verify_email' FOR UPDATE", [id]);
  // Locks the person, so concurrent invites cannot both survive.
  const p = (await c.query("SELECT p.account_id, a.email, COALESCE(a.password_hash IS NOT NULL, false) AS pw FROM person p LEFT JOIN account a ON a.id = p.account_id WHERE p.id = $1 FOR UPDATE OF p", [id])).rows[0];
  if (!p) throw new HttpError(404, "not_found");
  if (!p.email) throw new HttpError(400, "validation");
  const byClub = typeof o.by !== "string"; // Only a club admin gets to see the returned link.
  if (byClub && (await sharedAccount(c, p.account_id))) throw new HttpError(409, "account_shared"); // «Passwort vergessen» mails only the owner.
  const purpose = p.pw ? "reset" : "invite";
  // A person with a password gets a reset: the old password stops working at once.
  if (p.pw) {
    await c.query("UPDATE account SET password_hash = NULL WHERE id = $1", [p.account_id]);
    await c.query("DELETE FROM login_session WHERE account_id = $1", [p.account_id]);
  }
  await c.query("DELETE FROM invite WHERE person_id = $1 AND used_at IS NULL AND purpose = $2", [id, purpose]);
  const days = (await getSettings(c)).inviteDays;
  const add = (token: string, seen: boolean) => c.query(`INSERT INTO invite (token_hash, person_id, account_id, club_id, purpose, email, expires_at, by_club) VALUES ($1, $2, $3, ${CLUB}, $4, $5, now() + make_interval(days => $6), $7) RETURNING expires_at`, [sha256(token), id, p.account_id, purpose, p.email, days, seen]);
  const { rows } = await add(t, byClub);
  const send = (o.send ?? true) && mailReady();
  // A club admin sees the returned link, so the mail carries another one: opening that one proves the mailbox.
  const mailed = byClub && send ? newToken() : t;
  if (mailed !== t) await add(mailed, false);
  // The audit entry never holds the link or the token.
  await audit(c, o.by, "people", p.pw ? "person.reset" : "invite.create", { personId: id });
  const link = `${publicUrl}/einladung/${mailed}`;
  const until = `Der Link funktioniert einmal und ist gültig bis ${when(rows[0].expires_at)}.`;
  const mail = p.pw
    ? linkMail({ kind: "reset", to: p.email, subject: "Neues Passwort für GeTu.club", intro: "Für dein Login wurde ein neues Passwort angefordert. Über diesen Link setzt du es:", button: "Neues Passwort setzen", link, outro: `${until}\nWarst du das nicht? Dann ignoriere diese E-Mail, dein Passwort bleibt wie es ist.` })
    : linkMail({ kind: "invite", to: p.email, subject: "Dein Login für GeTu.club", intro: o.intro, button: "Passwort setzen", link, outro: `${until}\nDu hast diese E-Mail nicht erwartet? Dann ignoriere sie einfach.` });
  const mailQueued = send && (await queueMail(c, mail));
  if (mailQueued) await audit(c, o.by, "mail", p.pw ? "mail.reset_queued" : "mail.invite_queued", { personId: id });
  return { url: `${publicUrl}/einladung/${t}`, expiresAt: rows[0].expires_at, mailQueued };
}
