import type { Q } from "./db.js";

export type Area = "plan" | "calendar" | "people" | "system" | "auth" | "mail" | "elements" | "settings" | "pay";

/** A user as `req.user` is one; `actor` is the real person while the session acts as that user (ADR 0025). */
type Who = { id: string; name: string; actor?: { id: string; name: string; logged?: boolean } };

/** How the change log and the attendance log name who did it. */
export const actorName = (who: Who) => (who.actor ? `${who.actor.name} als ${who.name}` : who.name);

/** Appends to the change log. Pass the transaction `c` of the change itself, so both commit or neither. `who` is a user, or a plain name (a lockout names the username tried). While acting, the row is the actor's and `detail.actingPersonId` the person acted for. */
export const audit = (c: Q, who: Who | string, area: Area, action: string, text: string, detail: object = {}) => {
  const u = typeof who === "string" ? undefined : who;
  if (u?.actor) u.actor.logged = true; // Tells the `acting.write` hook of `app.ts` that this request has its line.
  return c.query("INSERT INTO audit_log (person_id, actor, area, action, text, detail) VALUES ($1, $2, $3, $4, $5, $6)", [u ? (u.actor ?? u).id : null, u ? actorName(u) : who, area, action, text, u?.actor ? { ...detail, actingPersonId: u.id } : detail]);
};

export type PlatformArea = "clubs" | "members" | "features" | "admins" | "system" | "backup";

/** Appends to the platform log (global, no club). Pass the transaction `c` of the change itself. `by.accountId` is null for the CLI and the system. */
export const platformAudit = (c: Q, by: { accountId?: string | null; name: string }, area: PlatformArea, action: string, text: string, clubId: string | null = null, detail: object = {}) =>
  c.query("INSERT INTO platform_audit (account_id, actor, target_club_id, area, action, text, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)", [by.accountId ?? null, by.name, clubId, area, action, text, detail]);

/** How a platform admin appears in a club's change log (the club sees who changed its members; the CLI already names itself "Plattform ..."). */
export const clubActor = (name: string) => (name.startsWith("Plattform") ? name : `Plattform-Admin ${name}`);

/** Turns an ISO date (2026-11-13) into the Swiss form (13.11.2026). */
export const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Name of a row in a table that has one (training, facility, training_group, person). */
export const nameOf = async (c: Q, table: string, id: string) => (await c.query(`SELECT name FROM ${table} WHERE id = $1`, [id])).rows[0]?.name ?? "?";

/** "«Training» 13.11.2026" for a session, "«Training» · Gruppe · 13.11.2026" for a group session. */
export const sessionLabel = async (c: Q, id: string) =>
  (await c.query(`SELECT '«' || t.name || '» ' || to_char(x.date, 'DD.MM.YYYY') AS l FROM session x JOIN training t ON t.id = x.training_id WHERE x.id = $1`, [id])).rows[0]?.l ?? "?";
export const groupSessionLabel = async (c: Q, id: string) =>
  (await c.query(`SELECT '«' || t.name || '» · ' || g.name || ' · ' || to_char(x.date, 'DD.MM.YYYY') AS l FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN training t ON t.id = x.training_id JOIN training_group g ON g.id = gs.group_id WHERE gs.id = $1`, [id])).rows[0]?.l ?? "?";

/** German names of request fields, for "geändert: Name, Farbe". */
const FIELDS: Record<string, string> = {
  name: "Name", color: "Farbe", pos: "Reihenfolge", archived: "Archiv", resources: "Geräte", weekday: "Tag", startTime: "Beginn", endTime: "Ende", hallId: "Halle",
  level: "Stufe", coachesNeeded: "Leiter benötigt", rotation: "Rotation", perSession: "Geräte pro Training", trainingId: "Training", from: "Von", to: "Bis", label: "Bezeichnung",
  noTraining: "Wirkung", kind: "Art", status: "Status", disciplines: "Geräte", email: "E-Mail", roles: "Rolle", loginLocked: "Login-Sperre",
};
export const fields = (b: object) => Object.keys(b).filter((k) => !/(Ct|Bidx)$/.test(k)).map((k) => FIELDS[k] ?? k).join(", ");
