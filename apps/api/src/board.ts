import { now, zurichToday } from "./clock.js";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { audit, slotOf } from "./audit.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { LEADER_ROLES } from "./people.js";
import { loadGroupSessions, loadSessionBases, markEdited, slotById } from "./schedule.js";

const date = { type: "string", format: "date" };
const idParam = { params: { type: "object", properties: { id: { type: "string" } } } };

/** The one overlap rule: held, not cancelled session `x` (the queries also check the held group session) overlaps target session `t` in time. Shared by the already_coaching check and the board's myConflict. */
const OVERLAPS = "x.status = 'planned' AND x.date = t.date AND x.start_time < t.end_time AND x.end_time > t.start_time";

/** Person holds another slot in a session that overlaps in time with the session of `slotId`. Callers hold a lock on the person row. */
const coachesAtThatTime = async (c: import("pg").PoolClient, personId: string, slotId: string) =>
  !!(await c.query(
    `SELECT 1 FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id,
       (SELECT x2.date, x2.start_time, x2.end_time FROM coach_slot s2 JOIN group_session g2 ON g2.id = s2.group_session_id JOIN session x2 ON x2.id = g2.session_id WHERE s2.id = $2) t
     WHERE s.person_id = $1 AND s.id <> $2 AND gs.status = 'planned' AND ${OVERLAPS}`,
    [personId, slotId],
  )).rowCount;

/** Opens the slots of person `$1` in the sessions the added condition picks; callers add the `WHERE` and the closing bracket, and exclude past days, whose slots are the record of who led. */
const RELEASE = "UPDATE coach_slot SET person_id = NULL, origin = NULL, until_time = NULL WHERE person_id = $1 AND group_session_id IN (SELECT gs.id FROM group_session gs JOIN session x ON x.id = gs.session_id";

const lockPerson = (c: import("pg").PoolClient, id: string) => c.query("SELECT 1 FROM person WHERE id = $1 FOR UPDATE", [id]);

export function boardRoutes(api: FastifyInstance, db: Db) {
  const coach = { preValidation: auth(db, "coach") };

  api.get("/coach-slots", { ...coach, schema: { querystring: { type: "object", required: ["state"], properties: { state: { type: "string", enum: ["open", "mine"] }, from: date, to: date } } } }, async (req) => {
    const q = req.query as { state: "open" | "mine"; from?: string; to?: string };
    const mine = q.state === "mine";
    const { rows: [r] } = await db.query(
      "SELECT f::text AS from, COALESCE($2::date, f + 61)::text AS to FROM (SELECT COALESCE($1::date, $3::date) AS f) x",
      [q.from ?? null, q.to ?? null, zurichToday()],
    );
    if (q.to) await inRange(db, r.from, r.to);
    const { rows } = await db.query(
      `SELECT s.id AS slot_id, gs.id AS gs_id, t.id AS session_id, c.gs_id AS conflict_gs_id, c.group_id AS conflict_group_id, c.group_name AS conflict_group_name
       FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session t ON t.id = gs.session_id JOIN training_group g ON g.id = gs.group_id
       LEFT JOIN LATERAL (
         SELECT h.group_session_id AS gs_id, hg.group_id, tg.name AS group_name
         FROM coach_slot h JOIN group_session hg ON hg.id = h.group_session_id JOIN session x ON x.id = hg.session_id JOIN training_group tg ON tg.id = hg.group_id
         WHERE h.person_id = $3 AND hg.status = 'planned' AND ${OVERLAPS} ORDER BY x.start_time LIMIT 1) c ON true
       WHERE ${mine ? "s.person_id = $3" : "s.person_id IS NULL"} AND t.status = 'planned' AND gs.status = 'planned' AND t.date BETWEEN $1 AND $2
       ORDER BY t.date, t.start_time, g.name, s.seq`,
      [r.from, r.to, req.user!.id],
    );
    const sessions = new Map((await loadSessionBases(db, "x.id = ANY($1)", [[...new Set(rows.map((x) => x.session_id))]])).map((x) => [x.id, x]));
    const groups = new Map((await loadGroupSessions(db, "gs.id = ANY($1)", [[...new Set(rows.map((x) => x.gs_id))]])).map(({ sessionId, ...g }) => [g.id, g]));
    return rows.map((x) => {
      const groupSession = groups.get(x.gs_id)!;
      return { slot: groupSession.slots.find((s: any) => s.id === x.slot_id), session: sessions.get(x.session_id)!, groupSession, myConflict: x.conflict_gs_id && !mine ? { groupSession: { id: x.conflict_gs_id }, group: { id: x.conflict_group_id, name: x.conflict_group_name } } : null };
    });
  });

  api.post("/coach-slots/:id/claim", { ...coach, schema: idParam }, async (req) => {
    const { id } = req.params as { id: string };
    const meId = req.user!.id;
    const head = req.user!.roles.includes("head_coach") || req.user!.roles.includes("club_admin");
    return tx(db, async (c) => {
      await lockPerson(c, meId); // Serialises this person's concurrent claims, so the overlap check is safe.
      const s = (await c.query("SELECT s.group_session_id, x.status AS xs, gs.status AS gs, ($2::timestamptz > (x.date + x.end_time) AT TIME ZONE 'Europe/Zurich') AS ended FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE s.id = $1", [id, now().toISOString()])).rows[0];
      if (!s) throw new HttpError(404, "not_found");
      if (s.xs === "cancelled" || s.gs === "cancelled") throw new HttpError(409, "training_cancelled");
      // A claimed slot prefills the Leitung that counts for pay, so only the head coach may fill a past one.
      if (s.ended && !head) throw new HttpError(409, "too_late");
      if (await coachesAtThatTime(c, meId, id)) throw new HttpError(409, "already_coaching");
      // This UPDATE decides the race between concurrent claimers.
      const n = (await c.query("UPDATE coach_slot SET person_id = $2, origin = 'claimed', until_time = NULL WHERE id = $1 AND person_id IS NULL", [id, meId])).rowCount;
      if (!n) throw new HttpError(409, "slot_taken");
      // One's own claim is not logged, but one made while acting is.
      if (req.user!.actor) await audit(c, req.user!, "plan", "slot.assign", { slotId: id, personId: meId, ...(await slotOf(c, s.group_session_id)) });
      return slotById(c, id);
    });
  });

  api.post("/coach-slots/:id/release", { ...coach, schema: idParam }, async (req) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    const head = u.roles.includes("head_coach") || u.roles.includes("club_admin");
    return tx(db, async (c) => {
      const s = (await c.query(
        "SELECT s.person_id, s.origin, s.group_session_id, ($2::timestamptz > (x.date + x.start_time) AT TIME ZONE 'Europe/Zurich' - interval '48 hours') AS late FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE s.id = $1 FOR UPDATE OF s",
        [id, now().toISOString()],
      )).rows[0];
      if (!s) throw new HttpError(404, "not_found");
      if (!head && s.person_id !== u.id) throw new HttpError(403, "forbidden");
      if (!head && s.late) throw new HttpError(409, "too_late");
      await c.query("UPDATE coach_slot SET person_id = NULL, origin = NULL, until_time = NULL WHERE id = $1", [id]);
      if (s.origin === "regular") await markEdited(c, s.group_session_id); // Marked as edited, so a rebuild does not put the regular coach back.
      // A coach's own release is not logged, but a head coach emptying someone else's slot is, and any release while acting.
      if (s.person_id && (s.person_id !== u.id || u.actor)) await audit(c, u, "plan", "slot.unassign", { slotId: id, personId: s.person_id, ...(await slotOf(c, s.group_session_id)) });
      return slotById(c, id);
    });
  });

  api.put("/coach-slots/:id/assignee", {
    preValidation: auth(db, "head_coach"),
    schema: { ...idParam, body: { type: "object", additionalProperties: false, required: ["personId"], properties: { personId: { type: ["string", "null"], format: "uuid" } } } },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const { personId } = req.body as { personId: string | null };
    return tx(db, async (c) => {
      if (personId && !(await lockPerson(c, personId)).rowCount) throw new HttpError(404, "not_found");
      const s = (await c.query("SELECT group_session_id, person_id FROM coach_slot WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!s) throw new HttpError(404, "not_found");
      if (personId && !(await c.query("SELECT 1 FROM person WHERE id = $1 AND roles && $2", [personId, LEADER_ROLES])).rowCount) throw new HttpError(400, "validation");
      if (personId && (await coachesAtThatTime(c, personId, id))) throw new HttpError(409, "already_coaching");
      await c.query("UPDATE coach_slot SET person_id = $2, origin = $3, until_time = NULL WHERE id = $1", [id, personId, personId && "assigned"]);
      await markEdited(c, s.group_session_id);
      const at = await slotOf(c, s.group_session_id);
      if (personId) await audit(c, req.user!, "plan", "slot.assign", { slotId: id, personId, ...at });
      else if (s.person_id) await audit(c, req.user!, "plan", "slot.unassign", { slotId: id, personId: s.person_id, ...at });
      return slotById(c, id);
    });
  });

  api.put("/coach-slots/:id/until", {
    ...coach,
    schema: { ...idParam, body: { type: "object", additionalProperties: false, required: ["until"], properties: { until: { type: ["string", "null"], pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" } } } },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const { until } = req.body as { until: string | null };
    const u = req.user!;
    const head = u.roles.includes("head_coach") || u.roles.includes("club_admin");
    return tx(db, async (c) => {
      const s = (await c.query("SELECT s.person_id, s.group_session_id, x.start_time < $2::time AND x.end_time > $2::time AS inside FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE s.id = $1 FOR UPDATE OF s", [id, until])).rows[0];
      if (!s) throw new HttpError(404, "not_found");
      if (!head && s.person_id !== u.id) throw new HttpError(403, "forbidden");
      if (!s.person_id) throw new HttpError(409, "slot_open");
      if (until && !s.inside) throw new HttpError(400, "validation");
      await c.query("UPDATE coach_slot SET until_time = $2 WHERE id = $1", [id, until]);
      await markEdited(c, s.group_session_id);
      if (s.person_id !== u.id || u.actor) await audit(c, u, "plan", "slot.until", { slotId: id, personId: s.person_id, until, ...(await slotOf(c, s.group_session_id)) });
      return slotById(c, id);
    });
  });

  api.get("/head-coaches", coach, async () =>
    (await db.query("SELECT p.id, p.name, a.email FROM person p LEFT JOIN account a ON a.id = p.account_id WHERE 'head_coach' = ANY(p.roles) ORDER BY p.name")).rows);

  const MAX_DAYS = 366;
  const range = { type: "object", required: ["from", "to"], properties: { from: date, to: date, includePresent: { type: "string", enum: ["true", "false"] } } };
  const inRange = async (c: Q, from: string, to: string) => {
    const n = (await c.query("SELECT $2::date - $1::date AS n", [from, to])).rows[0].n as number;
    if (n < 0 || n >= MAX_DAYS) throw new HttpError(400, "validation");
  };
  api.get("/me/absences", { ...coach, schema: { querystring: range } }, async (req) => {
    const q = req.query as { from: string; to: string; includePresent?: string };
    await inRange(db, q.from, q.to);
    return (await db.query("SELECT date::text AS date, kind FROM absence WHERE person_id = $1 AND date BETWEEN $2 AND $3 AND ($4 OR kind <> 'P') ORDER BY date", [req.user!.id, q.from, q.to, q.includePresent === "true"])).rows;
  });

  api.put("/me/absences", { ...coach, schema: { body: { type: "object", additionalProperties: false, required: ["from", "to", "kind"], properties: { from: date, to: date, kind: { type: "string", enum: ["A", "E", "P"] } } } } }, async (req) => {
    const b = req.body as { from: string; to: string; kind: string };
    const me = req.user!.id;
    await inRange(db, b.from, b.to);
    return tx(db, async (c) => {
      const days = (await c.query("INSERT INTO absence (person_id, date, kind) SELECT $1, d::date, $4 FROM generate_series($2::date, $3::date, interval '1 day') d ON CONFLICT (person_id, date) DO UPDATE SET kind = EXCLUDED.kind", [me, b.from, b.to, b.kind])).rowCount!;
      const released = b.kind === "A"
        ? (await c.query(`${RELEASE} WHERE x.date BETWEEN $2 AND $3 AND x.date >= $4)`, [me, b.from, b.to, zurichToday()])).rowCount
        : 0;
      return { days, releasedSlots: released };
    });
  });

  const day = { params: { type: "object", properties: { date } } };
  api.put("/me/absences/:date", { ...coach, schema: { ...day, body: { type: "object", additionalProperties: false, required: ["kind"], properties: { kind: { type: "string", enum: ["A", "E", "P"] } } } } }, async (req) => {
    const d = (req.params as { date: string }).date;
    const kind = (req.body as { kind: string }).kind;
    const me = req.user!.id;
    return tx(db, async (c) => {
      await c.query("INSERT INTO absence (person_id, date, kind) VALUES ($1, $2, $3) ON CONFLICT (person_id, date) DO UPDATE SET kind = EXCLUDED.kind", [me, d, kind]);
      const released = kind === "A"
        ? (await c.query(`${RELEASE} WHERE x.date = $2 AND x.date >= $3)`, [me, d, zurichToday()])).rowCount
        : 0;
      return { date: d, kind, releasedSlots: released };
    });
  });

  api.delete("/me/absences/:date", { ...coach, schema: day }, async (req, reply) => {
    await db.query("DELETE FROM absence WHERE person_id = $1 AND date = $2", [req.user!.id, (req.params as { date: string }).date]);
    return reply.status(204).send();
  });
}
