import type { Q } from "./db.js";

export type Area = "plan" | "calendar" | "people" | "system" | "auth" | "mail" | "elements" | "settings" | "pay";

/** A user as `req.user` is one (`actor` is the real person while the session acts as that user, ADR 0025), or who acted without a person row. */
type Who = { id: string; actor?: { id: string; logged?: boolean }; apiKey?: { id: string; logged?: boolean } } | "platform" | "system";

/**
 * Appends to the change log. Pass the transaction `c` of the change itself, so both commit or neither. `detail` holds ids, codes, counts, dates and field names, never a name, address, amount or free text:
 * the client builds the sentence (table in ADR 0012). While acting, the row is the actor's and `detail.actingPersonId` the person acted for; a change by an API key has `detail.apiKeyId`; without a person, `detail.by` says who.
 */
export const audit = (c: Q, who: Who, area: Area, action: string, detail: object = {}) => {
  const u = typeof who === "string" ? undefined : who;
  if (u?.actor) u.actor.logged = true; // Tells the `acting.write` hook of `app.ts` that this request has its line.
  if (u?.apiKey) u.apiKey.logged = true; // The same for the `api_key.write` hook.
  return c.query("INSERT INTO audit_log (person_id, area, action, detail) VALUES ($1, $2, $3, $4)", [u ? (u.actor ?? u).id : null, area, action, !u ? { ...detail, by: who } : u.actor ? { ...detail, actingPersonId: u.id } : u.apiKey ? { ...detail, apiKeyId: u.apiKey.id } : detail]);
};

export type PlatformArea = "clubs" | "members" | "features" | "admins" | "system" | "backup";

/** Appends to the platform log (global, no club). Pass the transaction `c` of the change itself. `by.accountId` is null for the CLI and the system. */
export const platformAudit = (c: Q, by: { accountId?: string | null; name: string }, area: PlatformArea, action: string, text: string, clubId: string | null = null, detail: object = {}) =>
  c.query("INSERT INTO platform_audit (account_id, actor, target_club_id, area, action, text, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)", [by.accountId ?? null, by.name, clubId, area, action, text, detail]);

/** Deletes platform log entries after 3 years (record of processing A7); only the owner connection may delete them. */
export const purgePlatformAudit = (owner: Q, at: Date) => owner.query("DELETE FROM platform_audit WHERE at <= $1::timestamptz - interval '3 years'", [at]);

/** Turns an ISO date (2026-11-13) into the Swiss form (13.11.2026). */
export const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** What a log entry says of a group session: by ids and date, because a plan rebuild can delete the row itself. */
export const slotOf = async (c: Q, groupSessionId: string) =>
  (await c.query(`SELECT x.training_id AS "trainingId", gs.group_id AS "groupId", x.date::text AS date FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE gs.id = $1`, [groupSessionId])).rows[0];

/** The changed fields of a request body for the log, without the sealed copies. */
export const fields = (b: object) => Object.keys(b).filter((k) => !/(Ct|Bidx)$/.test(k));
