import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { audit, fields, slotOf } from "./audit.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { findClashes, type Resources } from "./plan.js";
import { isV2Api } from "./edge.js";
import type { PacketId } from "./packets.js";
import { LEADER_ROLES } from "./people.js";
import { fromV1, groupToWire, isV2, toV1, v1Disciplines } from "./codes.js";
import { ctCols, idTaken } from "./sealed.js";

export const SLOT_SQL = `SELECT s.id, s.group_session_id AS "groupSessionId", s.origin, to_char(s.until_time, 'HH24:MI') AS until,
  CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'name', p.name) END AS person
  FROM coach_slot s LEFT JOIN person p ON p.id = s.person_id`;

export async function slotById(q: Q, id: string) {
  const { rows } = await q.query(`${SLOT_SQL} WHERE s.id = $1`, [id]);
  return rows[0];
}

/** Sessions (without groups) matching `where` (SQL over x = session, t = training), in schedule order. */
export async function loadSessionBases(q: Q, where: string, params: unknown[]) {
  return (await q.query(
    `SELECT x.id, x.date::text AS date, to_char(x.start_time, 'HH24:MI') AS "startTime", to_char(x.end_time, 'HH24:MI') AS "endTime",
       json_build_object('id', h.id, 'name', h.name) AS hall, x.status, json_build_object('id', t.id, 'name', t.name${isV2() ? "" : ", 'color', t.color"}) AS training
     FROM session x JOIN training t ON t.id = x.training_id JOIN facility h ON h.id = x.facility_id
     WHERE ${where} ORDER BY x.date, x.start_time, t.pos, t.name`,
    params,
  )).rows;
}

/** Group sessions matching `where` (SQL over gs and g), by group position, each with its slots (people first). */
export async function loadGroupSessions(q: Q, where: string, params: unknown[]) {
  const { rows } = await q.query(
    `SELECT gs.id, gs.session_id AS "sessionId", gs.resources AS disciplines, gs.status,
       json_build_object('id', g.id, 'name', g.name, 'level', g.level${isV2() ? ", 'color', g.color" : ""}) AS "group"
     FROM group_session gs JOIN training_group g ON g.id = gs.group_id
     WHERE ${where} ORDER BY g.pos, g.name`,
    params,
  );
  const slots = (await q.query(`${SLOT_SQL} WHERE s.group_session_id = ANY($1) ORDER BY s.person_id IS NULL, s.seq`, [rows.map((r) => r.id)])).rows;
  return rows.map((r) => ({ ...r, disciplines: r.disciplines.map(toV1), slots: slots.filter((s) => s.groupSessionId === r.id) }));
}

const noSessionId = ({ sessionId, ...g }: { sessionId: string }) => g;

export async function loadSessions(q: Q, where: string, params: unknown[]) {
  const bases = await loadSessionBases(q, where, params);
  const groups = await loadGroupSessions(q, "gs.session_id = ANY($1)", [bases.map((s) => s.id)]);
  return bases.map((s) => ({ ...s, groups: groups.filter((g) => g.sessionId === s.id).map(noSessionId) }));
}

/** Apparatus count per hall and discipline, for the clash check. */
export const hallResources = async (q: Q): Promise<Resources> => Object.fromEntries((await q.query("SELECT id, resources FROM facility")).rows.map((h) => [h.id, h.resources]));

const trainingPackets = async (q: Q) => new Map<string, PacketId>((await q.query("SELECT id, packet FROM training")).rows.map((r) => [r.id, r.packet]));

/** Discipline clashes among already loaded sessions of one date; the sessions carry v1 codes, the packet checks the stored ones. */
const clashesOf = (sessions: any[], resources: Resources, packetOf: Map<string, PacketId>) =>
  findClashes(sessions.flatMap((x) => x.groups.map((g: any) => ({
    packet: packetOf.get(x.training.id), date: x.date, hall: x.hall, start: x.startTime, end: x.endTime, training: x.training.name, group: g.group.name, trainingId: x.training.id, groupId: g.group.id, disciplines: g.disciplines.map(fromV1),
    planned: x.status === "planned" && g.status === "planned",
  }))), resources).map((c) => ({ ...c, discipline: toV1(c.discipline) }));
const clashesOn = async (q: Q, date: string) => clashesOf(await loadSessions(q, "x.date = $1", [date]), await hallResources(q), await trainingPackets(q));

export async function sessionById(q: Q, id: string) {
  const s = (await loadSessions(q, "x.id = $1", [id]))[0];
  if (!s) throw new HttpError(404, "not_found");
  return s;
}

export async function groupSessionById(q: Q, id: string) {
  const g = (await loadGroupSessions(q, "gs.id = $1", [id]))[0];
  if (!g) throw new HttpError(404, "not_found");
  return noSessionId(g);
}

/** UPDATE of the body's fields (`col` maps body key to column) plus `extra` SQL; 404 when the row is missing. An empty body only checks existence. */
export async function patchRow(q: Q, table: string, id: string, body: object, col: Record<string, string>, extra = "") {
  const entries = Object.entries(body);
  const set = entries.map(([k], i) => `${col[k]} = $${i + 2}`).join(", ");
  // A CHECK constraint violation (end before start) surfaces as 400 validation in the error handler.
  const sql = entries.length ? `UPDATE ${table} SET ${set}${extra} WHERE id = $1` : `SELECT 1 FROM ${table} WHERE id = $1`;
  if (!(await q.query(sql, [id, ...entries.map(([, v]) => v)])).rowCount) throw new HttpError(404, "not_found");
}

export const markEdited = (q: Q, groupSessionId: string) => q.query("UPDATE group_session SET edited = true WHERE id = $1", [groupSessionId]);

const date = { type: "string", format: "date" };
const time = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
const disciplines = { type: "array", uniqueItems: true, items: { type: "string", enum: ["Ba", "Re", "Bo", "SSB", "SR", "Sp"] } };
const status = { type: "string", enum: ["planned", "cancelled"] };

/** A session as a log entry holds it: by ids and date, because a plan rebuild can delete the row itself. */
const sessionOf = async (c: Q, id: string) => (await c.query(`SELECT id AS "sessionId", training_id AS "trainingId", date::text AS date FROM session WHERE id = $1`, [id])).rows[0];

export function scheduleRoutes(api: FastifyInstance, db: Db) {
  const coach = { preValidation: auth(db, "coach") };
  const head = auth(db, "head_coach");

  api.get("/groups", coach, async () =>
    (await db.query(`SELECT g.id, g.training_id AS "trainingId", g.name, g.level${ctCols("g.name_ct", "g.level_ct")}, g.coaches_needed AS "coachesNeeded", g.color, COALESCE(p.rotation, '{}') AS rotation, COALESCE(p.per_session, 0) AS "perSession", g.pos, g.archived, (SELECT count(*)::int FROM participation x JOIN person y ON y.id = x.person_id WHERE x.group_id = g.id AND NOT y.participant_archived AND 'participant' = ANY(y.roles)) AS "gymnastCount"
      FROM training_group g JOIN training t ON t.id = g.training_id LEFT JOIN packet_getu_group p ON p.club_id = g.club_id AND p.group_id = g.id ORDER BY t.pos, t.name, g.pos, g.name`)).rows.map(groupToWire));
  if (!isV2Api(api)) api.get("/disciplines", coach, async () => v1Disciplines());

  api.get("/plan", { preValidation: auth(db), schema: { querystring: { type: "object", required: ["from", "to"], properties: { from: date, to: date } } } }, async (req) => {
    const { from, to } = req.query as { from: string; to: string };
    const span = (Date.parse(to) - Date.parse(from)) / 86400_000;
    if (span < 0 || span > 62) throw new HttpError(400, "validation");
    const sessions = await loadSessions(db, "x.date BETWEEN $1 AND $2", [from, to]);
    const calendar = (await db.query(
      `SELECT d::date::text AS date, c.id, c.label, c.no_training AS "noTraining", c.training_id AS "trainingId", c.facility_id AS "hallId",
         (SELECT COALESCE(json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.pos, g.name), '[]') FROM calendar_entry_group cg JOIN training_group g ON g.id = cg.group_id WHERE cg.entry_id = c.id) AS groups
       FROM calendar_entry c, generate_series(greatest(c.from_date, $1::date), least(c.to_date, $2::date), interval '1 day') d
       WHERE NOT c.hidden AND c.from_date <= $2 AND c.to_date >= $1 ORDER BY d, c.from_date, c.label`,
      [from, to],
    )).rows;
    const absences = (await db.query(`SELECT a.date::text AS date, a.kind, json_build_object('id', p.id, 'name', p.name) AS person FROM absence a JOIN person p ON p.id = a.person_id WHERE a.date BETWEEN $1 AND $2 AND a.kind <> 'P' ORDER BY p.name`, [from, to])).rows;
    // Participants' planned absences are for those who record attendance.
    const hints = isV2Api(api) && req.user!.roles.some((r) => LEADER_ROLES.includes(r))
      ? (await db.query(
          `SELECT a.date::text AS date, a.kind, x.group_id AS "groupId", json_build_object('id', p.id, 'name', p.name) AS person
           FROM participant_absence a JOIN person p ON p.id = a.person_id JOIN participation x ON x.person_id = p.id
           WHERE a.date BETWEEN $1 AND $2 AND 'participant' = ANY(p.roles) AND NOT p.participant_archived ORDER BY p.name`, [from, to])).rows
      : null;
    const resources = await hallResources(db);
    const packetOf = await trainingPackets(db);
    const dates = [...new Set([...sessions, ...calendar, ...absences, ...(hints ?? [])].map((x) => x.date))].sort();
    return dates.map((d) => ({
      date: d,
      // v1 cannot name groups, so it shows an entry limited to groups as a note, not as a closed day.
      calendar: calendar.filter((c) => c.date === d).map((c) => ({ ...(isV2Api(api) && { id: c.id, groups: c.groups }), label: c.label, noTraining: c.noTraining && (isV2Api(api) || !c.groups.length), trainingId: c.trainingId, hallId: c.hallId })),
      absences: absences.filter((a) => a.date === d).map((a) => ({ person: a.person, kind: a.kind })),
      ...(hints && { participantAbsences: hints.filter((h) => h.date === d).map(({ person, groupId, kind }) => ({ person, groupId, kind })) }),
      sessions: sessions.filter((s) => s.date === d),
      clashes: clashesOf(sessions.filter((s) => s.date === d), resources, packetOf),
    }));
  });

  api.post("/sessions", {
    preValidation: head,
    schema: { body: { type: "object", additionalProperties: false, required: ["trainingId", "date", "startTime", "endTime", "hallId"], properties: { trainingId: { type: "string", format: "uuid" }, date, startTime: time, endTime: time, hallId: { type: "string", format: "uuid" } } } },
  }, async (req, reply) => {
    const b = req.body as { trainingId: string; date: string; startTime: string; endTime: string; hallId: string };
    const id = await tx(db, async (c) => {
      if (!(await c.query("SELECT 1 FROM training WHERE id = $1", [b.trainingId])).rowCount) throw new HttpError(404, "not_found");
      const sid = (await c.query("INSERT INTO session (training_id, date, start_time, end_time, facility_id, edited) VALUES ($1, $2, $3, $4, $5, true) RETURNING id", [b.trainingId, b.date, b.startTime, b.endTime, b.hallId])).rows[0].id;
      await c.query("INSERT INTO group_session (session_id, group_id) SELECT $1, id FROM training_group WHERE training_id = $2 AND NOT archived", [sid, b.trainingId]);
      await c.query("INSERT INTO coach_slot (group_session_id) SELECT gs.id FROM group_session gs JOIN training_group g ON g.id = gs.group_id, generate_series(1, g.coaches_needed) WHERE gs.session_id = $1", [sid]);
      await audit(c, req.user!, "plan", "session.create", await sessionOf(c, sid));
      return sid as string;
    });
    reply.status(201);
    const session = await sessionById(db, id);
    return { ...session, clashes: await clashesOn(db, session.date) };
  });

  api.patch("/sessions/:id", {
    preValidation: head,
    schema: { body: { type: "object", additionalProperties: false, properties: { startTime: time, endTime: time, hallId: { type: "string", format: "uuid" }, status } } },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as object;
    await tx(db, async (c) => {
      await patchRow(c, "session", id, body, { startTime: "start_time", endTime: "end_time", hallId: "facility_id", status: "status" }, Object.keys(body).length ? ", edited = true" : "");
      if (Object.keys(body).length) await audit(c, req.user!, "plan", "session.update", { ...(await sessionOf(c, id)), fields: fields(body) });
    });
    const session = await sessionById(db, id);
    return { ...session, clashes: await clashesOn(db, session.date) };
  });

  api.patch("/group-sessions/:id", { preValidation: head, schema: { body: { type: "object", additionalProperties: false, properties: { disciplines, status } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as { disciplines?: string[] };
    await tx(db, async (c) => {
      await patchRow(c, "group_session", id, body.disciplines ? { ...body, disciplines: body.disciplines.map(fromV1) } : body, { disciplines: "resources", status: "status" }, Object.keys(body).length ? ", edited = true" : "");
      if (Object.keys(body).length) await audit(c, req.user!, "plan", "group_session.update", { groupSessionId: id, ...(await slotOf(c, id)), fields: fields(body) });
    });
    const date = (await db.query("SELECT x.date::text AS date FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE gs.id = $1", [id])).rows[0].date;
    return { ...(await groupSessionById(db, id)), clashes: await clashesOn(db, date) };
  });

  // v1 takes no body; a v2 client may send the id of the new slot, or no body at all.
  const slotSchema = isV2Api(api) ? { schema: { body: { type: ["object", "null"], additionalProperties: false, properties: { id: { type: "string", format: "uuid" } } } } } : {};
  api.post("/group-sessions/:id/slots", { preValidation: head, ...slotSchema }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const slot = isV2Api(api) ? (req.body as { id?: string } | null)?.id : undefined;
    await tx(db, async (c) => {
      // The lock makes a retry that overlaps its first request wait and then find the slot.
      if (!(await c.query("SELECT 1 FROM group_session WHERE id = $1 FOR UPDATE", [id])).rowCount) throw new HttpError(404, "not_found");
      if (slot && (await c.query("SELECT 1 FROM coach_slot WHERE id = $1 AND group_session_id = $2", [slot, id])).rowCount) return;
      await idTaken(() => c.query("INSERT INTO coach_slot (id, group_session_id) VALUES (COALESCE($2::uuid, gen_random_uuid()), $1)", [id, slot ?? null]));
      await markEdited(c, id);
      await audit(c, req.user!, "plan", "slot.add", { groupSessionId: id, ...(await slotOf(c, id)) });
    });
    reply.status(201);
    return groupSessionById(db, id);
  });

  api.delete("/coach-slots/:id", { preValidation: head }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await tx(db, async (c) => {
      const gone = (await c.query("DELETE FROM coach_slot WHERE id = $1 AND person_id IS NULL RETURNING group_session_id", [id])).rows[0];
      if (!gone) throw await slotById(c, id) ? new HttpError(409, "slot_taken") : new HttpError(404, "not_found");
      await markEdited(c, gone.group_session_id);
      await audit(c, req.user!, "plan", "slot.remove", { groupSessionId: gone.group_session_id, ...(await slotOf(c, gone.group_session_id)) });
    });
    return reply.status(204).send();
  });
}
