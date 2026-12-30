import type { FastifyInstance } from "fastify";
import { catchUpStart, gaps } from "./attendance.js";
import { auth, COOKIE } from "./auth.js";
import { now as clockNow } from "./clock.js";
import { tx, withClub, type Db, type Q, logErr } from "./db.js";
import { isV2Api } from "./edge.js";
import type { PushMessage, PushTransport } from "./fcm.js";
import { sha256 } from "./password.js";

let transport: PushTransport | null = null;
/** Test seam, like `setTransport` in apps/api/src/mail.ts. Without a transport the worker sends nothing. */
export const setPushTransport = (t: PushTransport | null) => { transport = t; };

const DEFAULTS = { notify_attendance: false, notify_hour: 20, notify_every: 1, notify_open_slots: true, notify_open_hour: 7 };
const row = (r: typeof DEFAULTS) => ({ notifyAttendance: r.notify_attendance, notifyHour: r.notify_hour, notifyEvery: r.notify_every, notifyOpenSlots: r.notify_open_slots, notifyOpenHour: r.notify_open_hour });
const COLS = "notify_attendance, notify_hour, notify_every, notify_open_slots, notify_open_hour";

/** Deletes send-log rows more than 90 days old (Zurich dates; the period is promised in `docs/transparency.md`), club by club on the owner connection like `purgeFeedback`; the longest cadence (`notify_every`, 7 days) never looks that far back. */
export async function purgePushSent(owner: Db, at: Date) {
  // The owner may be a superuser, which row-level security does not bind, so the statement names the club.
  for (const { id } of (await owner.query("SELECT id FROM club")).rows)
    await withClub(owner, id, (c) => c.query("DELETE FROM push_sent WHERE club_id = $1 AND sent_on < ($2::timestamptz AT TIME ZONE 'Europe/Zurich')::date - 90", [id, at]));
}

/** Deletes planned absences more than 90 days after their date (ADR 0029), in the same way as `purgePushSent`. */
export async function purgeParticipantAbsences(owner: Db, at: Date) {
  for (const { id } of (await owner.query("SELECT id FROM club")).rows)
    await withClub(owner, id, (c) => c.query("DELETE FROM participant_absence WHERE club_id = $1 AND date < ($2::timestamptz AT TIME ZONE 'Europe/Zurich')::date - 90", [id, at]));
}

export function reminderRoutes(api: FastifyInstance, db: Db) {
  const head = { preValidation: auth(db, "head_coach") };
  const coach = { preValidation: auth(db, "coach") };

  // v1 notices go to head coaches for the last 14 days; v2 notices go to every coach, and `catchUp` reaches back to the start of the current J+S (Jugend+Sport) course or season.
  const v2 = isV2Api(api);
  // A string enum, not a boolean: the app runs the Ajv JSON schema validator with coerceTypes: false, so "true" would fail a boolean.
  api.get("/me/tasks", { preValidation: v2 ? coach.preValidation : head.preValidation, schema: v2 ? { querystring: { type: "object", properties: { catchUp: { type: "string", enum: ["true", "false"] }, perSession: { type: "string", enum: ["true", "false"] } } } } : undefined }, async (req) => {
    const now = clockNow();
    const query = (req.query ?? {}) as { catchUp?: string; perSession?: string };
    const attendance = await gaps(db, now, req.user!.id, v2 && query.catchUp === "true" ? await catchUpStart(db, now) : null, { v2, perSession: v2 && query.perSession === "true" });
    return { count: attendance.length, attendance };
  });

  api.get("/me/preferences", coach, async (req) => {
    const r = (await db.query(`SELECT ${COLS} FROM person_pref WHERE person_id = $1`, [req.user!.id])).rows[0];
    return row(r ?? DEFAULTS);
  });

  api.put("/me/preferences", {
    ...coach,
    schema: { body: { type: "object", additionalProperties: false, required: ["notifyAttendance", "notifyHour", "notifyEvery"], properties: {
      notifyAttendance: { type: "boolean" }, notifyHour: { type: "integer", minimum: 0, maximum: 23 }, notifyEvery: { type: "integer", enum: [1, 2, 7] },
      notifyOpenSlots: { type: "boolean" }, notifyOpenHour: { type: "integer", minimum: 0, maximum: 23 },
    } } },
  }, async (req) => {
    const b = req.body as { notifyAttendance: boolean; notifyHour: number; notifyEvery: number; notifyOpenSlots?: boolean; notifyOpenHour?: number };
    const r = (await db.query(
      `INSERT INTO person_pref (person_id, notify_attendance, notify_hour, notify_every, notify_open_slots, notify_open_hour) VALUES ($1, $2, $3, $4, coalesce($5, true), coalesce($6, 7))
       ON CONFLICT (club_id, person_id) DO UPDATE SET notify_attendance = EXCLUDED.notify_attendance, notify_hour = EXCLUDED.notify_hour, notify_every = EXCLUDED.notify_every, notify_open_slots = coalesce($5, person_pref.notify_open_slots), notify_open_hour = coalesce($6, person_pref.notify_open_hour)
       RETURNING ${COLS}`,
      [req.user!.id, b.notifyAttendance, b.notifyHour, b.notifyEvery, b.notifyOpenSlots ?? null, b.notifyOpenHour ?? null],
    )).rows[0];
    return row(r);
  });

  api.post("/me/devices", {
    ...coach,
    schema: { body: { type: "object", additionalProperties: false, required: ["token", "platform"], properties: { token: { type: "string", minLength: 1, maxLength: 4096 }, platform: { type: "string", enum: ["android", "ios"] } } } },
  }, async (req, reply) => {
    const b = req.body as { token: string; platform: string };
    // One phone, one person: a token another account left behind in any club (a logout without network) moves to the caller.
    await inEveryClub(db, "DELETE FROM push_device WHERE token = $1 AND person_id NOT IN (SELECT id FROM person WHERE account_id = $2)", [b.token, req.user!.accountId]);
    await db.query("INSERT INTO push_device (person_id, token, platform, session_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (club_id, token) DO UPDATE SET updated_at = now(), session_hash = EXCLUDED.session_hash", [req.user!.id, b.token, b.platform, sha256(req.cookies[COOKIE]!)]);
    return reply.code(204).send();
  });

  // No club or role needed: a logout must end the pushes of all the account's clubs, whatever the current one allows.
  api.delete("/me/devices/:token", { preValidation: auth(db, undefined, false), schema: { params: { type: "object", properties: { token: { type: "string" } } } } }, async (req, reply) => {
    await inEveryClub(db, "DELETE FROM push_device WHERE token = $1 AND person_id IN (SELECT id FROM person WHERE account_id = $2)", [(req.params as { token: string }).token, req.user!.accountId]);
    return reply.code(204).send();
  });
}

/** Runs one statement in each club in turn, because `push_device` shows only one club at a time and a phone's token is in every club of its account.
 * shortcut: one statement per club, upgrade to a database function when an instance has hundreds of clubs. */
const inEveryClub = (db: Db, sql: string, args: unknown[]) =>
  tx(db, async (c) => {
    for (const { id } of (await c.query("SELECT id FROM club")).rows) {
      await c.query("SELECT set_config('app.club_id', $1, true)", [id]);
      await c.query(sql, args);
    }
  });

const plural = (n: number) => (n === 1 ? "1 Anwesenheit offen" : `${n} Anwesenheiten offen`);

type Notice = { personId: string; message: Omit<PushMessage, "token"> };

/** Runs the notices of every active club that has the matching feature. One club's failure does not stop the others, and no database transaction stays open while a push is sent. */
export async function processReminders(db: Db, now: Date, log: (e: unknown) => void = (e) => console.error(logErr(e))) {
  if (!transport) return;
  const kinds = [
    { feature: "attendance", due: attendanceReminders, sql: "INSERT INTO push_sent (person_id, sent_on) VALUES ($1, ($2::timestamptz AT TIME ZONE 'Europe/Zurich')::date) ON CONFLICT DO NOTHING" },
    { feature: "trainingsplan", due: openSlotNotices, sql: "INSERT INTO person_pref (person_id, open_sent_on) VALUES ($1, ($2::timestamptz AT TIME ZONE 'Europe/Zurich')::date) ON CONFLICT (club_id, person_id) DO UPDATE SET open_sent_on = EXCLUDED.open_sent_on" },
  ];
  for (const c of (await db.query("SELECT id, features FROM club WHERE status = 'active'")).rows) {
    for (const k of kinds) {
      if (!c.features.includes(k.feature)) continue;
      try {
        for (const n of await withClub(db, c.id, (q) => k.due(q, c.id, now))) {
          // `sql` marks the day only after a send succeeded, so a failing send is retried next minute. A success repeats only when the mark itself cannot be written.
          if (await pushTo(db, c.id, n, log)) await withClub(db, c.id, (q) => q.query(k.sql, [n.personId, now.toISOString()])).catch(log);
        }
      } catch (e) {
        log(e);
      }
    }
  }
}

/** One notification per due head coach: setting on, local hour reached, cadence elapsed since the last send, at least one open gap, at least one device. */
async function attendanceReminders(q: Q, clubId: string, now: Date): Promise<Notice[]> {
  const due = (await q.query(
    `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich') AS t)
     SELECT f.person_id AS id FROM person_pref f JOIN person p ON p.id = f.person_id, z
     WHERE f.notify_attendance AND p.roles && ARRAY['head_coach', 'club_admin'] AND extract(hour FROM z.t) >= f.notify_hour
       AND NOT EXISTS (SELECT 1 FROM push_sent s WHERE s.person_id = f.person_id AND s.sent_on > z.t::date - f.notify_every::int)
       AND EXISTS (SELECT 1 FROM push_device d WHERE d.person_id = f.person_id)`,
    [now.toISOString()],
  )).rows;
  if (!due.length) return [];
  const open = await gaps(q, now);
  if (!open.length) return [];
  return due.map((p) => ({ personId: p.id, message: { title: "Anwesenheit", body: plural(open.length), data: { kind: "attendance_gap", date: open[0].date, clubId } } }));
}

/** Sends to one person's devices; true when at least one went out. Tokens that Firebase Cloud Messaging (FCM) or Apple reports as unregistered are deleted. */
async function pushTo(db: Db, clubId: string, n: Notice, log: (e: unknown) => void) {
  let sent = false;
  // An expired login gets no more notices. A deleted one took its devices with it (foreign key, migration 057).
  await withClub(db, clubId, (q) => q.query("DELETE FROM push_device WHERE person_id = $1 AND session_hash IN (SELECT token_hash FROM login_session WHERE expires_at <= now())", [n.personId]));
  for (const d of (await withClub(db, clubId, (q) => q.query("SELECT id, token, platform FROM push_device WHERE person_id = $1", [n.personId]))).rows) {
    try {
      const r = await transport!({ ...n.message, token: d.token, platform: d.platform });
      if (r === "unregistered") await withClub(db, clubId, (q) => q.query("DELETE FROM push_device WHERE id = $1", [d.id]));
      else if (r === "ok") sent = true;
    } catch (e) {
      log(e);
    }
  }
  return sent;
}

/** Morning notice to every coach with the setting on (default on): once per day from their hour, when today still has a group without a coach they could take.
 * Counts only planned, not yet ended sessions that neither overlap one of their own slots nor fall on a day they are absent. The caller marks the day in `open_sent_on` once a send has succeeded. */
async function openSlotNotices(q: Q, clubId: string, now: Date): Promise<Notice[]> {
  const notices: Notice[] = [];
  const due = (await q.query(
    `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich') AS t)
     SELECT p.id FROM person p LEFT JOIN person_pref f ON f.person_id = p.id, z
     WHERE p.roles && ARRAY['coach', 'head_coach', 'club_admin'] AND COALESCE(f.notify_open_slots, true)
       AND extract(hour FROM z.t) >= COALESCE(f.notify_open_hour, 7) AND f.open_sent_on IS DISTINCT FROM z.t::date
       AND EXISTS (SELECT 1 FROM push_device d WHERE d.person_id = p.id)`,
    [now.toISOString()],
  )).rows;
  for (const p of due) {
    const n = (await q.query(
      `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich') AS t)
       SELECT count(*)::int AS n FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id JOIN training_group g ON g.id = gs.group_id, z
       WHERE s.person_id IS NULL AND x.status = 'planned' AND gs.status = 'planned' AND NOT g.archived AND x.date = z.t::date AND x.end_time > z.t::time
         AND NOT EXISTS (SELECT 1 FROM absence a WHERE a.person_id = $2 AND a.date = x.date AND a.kind <> 'P')
         AND NOT EXISTS (SELECT 1 FROM coach_slot h JOIN group_session hg ON hg.id = h.group_session_id JOIN session y ON y.id = hg.session_id WHERE h.person_id = $2 AND y.status = 'planned' AND hg.status = 'planned' AND y.date = x.date AND y.start_time < x.end_time AND y.end_time > x.start_time)`,
      [now.toISOString(), p.id],
    )).rows[0].n as number;
    if (!n) continue;
    const body = n === 1 ? "Heute hat 1 Gruppe keine Leitung" : `Heute haben ${n} Gruppen keine Leitung`;
    notices.push({ personId: p.id, message: { title: "Leitung gesucht", body, data: { kind: "open_slots", clubId } } });
  }
  return notices;
}

/** A one-minute timer, like the backup timer in backup.ts. shortcut: one API instance, so one worker; two would both send, upgrade when the API runs more than once. */
export function startReminderWorker(db: Db, log: (e: unknown) => void = (e) => console.error(logErr(e))) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await processReminders(db, clockNow(), log); } catch (e) { log(e); } finally { busy = false; }
  }, 60_000).unref();
}
