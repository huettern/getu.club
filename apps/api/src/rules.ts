import { now, zurichToday } from "./clock.js";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { audit, fields } from "./audit.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { courseClash } from "./jsScope.js";
import { patchRow } from "./schedule.js";
import { lockFeedOfEntry } from "./calendarFeeds.js";
import { isV2Api } from "./edge.js";
import type { Recurrence } from "./plan.js";
import { fromV1, groupToWire, isV2, mapKeys, RESOURCES, toV1 } from "./codes.js";
import { ctCols, ctProp, idTaken, sealedBody } from "./sealed.js";

const date = { type: "string", format: "date" };
const time = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
const uuid = { type: "string", format: "uuid" };
const rotation = { type: "array", items: { type: "string", enum: ["Ba", "Re", "Bo", "SSB", "SR", "Sp"] } };
const str = { type: "string", minLength: 1 };
const groupColor = { type: ["string", "null"], pattern: "^(violet|olive|stone|wood|#[0-9a-f]{6})$" }; // The same pattern as the CHECK constraint of migration 041.
const color = { type: "string", enum: ["petrol", "slate", "plum"] };
const resources = { type: "object", additionalProperties: false, properties: Object.fromEntries(["Ba", "Re", "Bo", "SSB", "SR", "Sp"].map((c) => [c, { type: "integer", minimum: 0 }])) };
const resourcesV2 = { type: "object", additionalProperties: false, properties: Object.fromEntries(RESOURCES.map((r) => [r.code, { type: "integer", minimum: 0 }])) };
const body = (properties: object, required: string[] = []) => ({ body: { type: "object", additionalProperties: false, required, properties } });

/** Groups matching `where` (SQL over g), by position, each with its regular coaches. */
async function loadGroups(q: Q, where: string, params: unknown[]) {
  const groups = (await q.query(
    `SELECT g.id, g.training_id AS "trainingId", g.name, g.level${ctCols("g.name_ct", "g.level_ct")}, g.coaches_needed AS "coachesNeeded", g.color, COALESCE(p.rotation, '{}') AS rotation, COALESCE(p.per_session, 0) AS "perSession", g.pos, g.archived, (SELECT count(*)::int FROM participation x JOIN person y ON y.id = x.person_id WHERE x.group_id = g.id AND NOT y.participant_archived AND 'participant' = ANY(y.roles)) AS "gymnastCount"
     FROM training_group g LEFT JOIN packet_getu_group p ON p.club_id = g.club_id AND p.group_id = g.id WHERE ${where} ORDER BY g.pos, g.name`,
    params,
  )).rows;
  const regular = (await q.query(
    `SELECT r.group_id, r.training_time_id AS "timeId", json_build_object('id', p.id, 'name', p.name) AS person${isV2() ? `, r.every_weeks AS "everyWeeks", r.starts_on::text AS "startsOn", r.ends_on::text AS "endsOn"` : ""}
     FROM regular_coach r JOIN person p ON p.id = r.person_id WHERE r.group_id = ANY($1) ORDER BY p.name`,
    [groups.map((g) => g.id)],
  )).rows;
  return groups.map((g) => ({ ...groupToWire(g), regularCoaches: regular.filter((r) => r.group_id === g.id).map(({ group_id, ...r }) => r) }));
}

const groupById = async (q: Q, id: string) => {
  const g = (await loadGroups(q, "g.id = $1", [id]))[0];
  if (!g) throw new HttpError(404, "not_found");
  return g;
};

const TIME_SQL = `SELECT t.id, t.training_id AS "trainingId", t.weekday, to_char(t.start_time, 'HH24:MI') AS "startTime", to_char(t.end_time, 'HH24:MI') AS "endTime",
  json_build_object('id', h.id, 'name', h.name) AS hall FROM training_time t JOIN facility h ON h.id = t.facility_id`;

async function loadTrainings(q: Q, where: string, params: unknown[]) {
  const trainings = (await q.query(`SELECT id, name${ctCols("name_ct")}, ${isV2() ? "" : "color, "}pos, archived FROM training WHERE ${where} ORDER BY pos, name`, params)).rows;
  const ids = trainings.map((t) => t.id);
  const times = (await q.query(`${TIME_SQL} WHERE t.training_id = ANY($1) ORDER BY t.weekday, t.start_time`, [ids])).rows;
  const groups = await loadGroups(q, "g.training_id = ANY($1)", [ids]);
  return trainings.map((t) => ({ ...t, times: times.filter((x) => x.trainingId === t.id), groups: groups.filter((g) => g.trainingId === t.id) }));
}

const trainingById = async (q: Q, id: string) => {
  const t = (await loadTrainings(q, "id = $1", [id]))[0];
  if (!t) throw new HttpError(404, "not_found");
  return t;
};

const timeById = async (q: Q, id: string) => {
  const t = (await q.query(`${TIME_SQL} WHERE t.id = $1`, [id])).rows[0];
  if (!t) throw new HttpError(404, "not_found");
  return t;
};

const full = (r: object) => ({ Ba: 0, Re: 0, Bo: 0, SSB: 0, SR: 0, Sp: 0, ...r }); // A missing discipline counts as 0.
const hallSql = () => `SELECT id, name${ctCols("name_ct")}, resources, archived FROM facility`;
const storedKeys = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [fromV1(k), v]));
const hallV1 = (h: { resources: Record<string, number> }) => ({ ...h, resources: mapKeys(h.resources, toV1) });
const hallById = async (q: Q, id: string) => {
  const h = (await q.query(`${hallSql()} WHERE id = $1`, [id])).rows[0];
  if (!h) throw new HttpError(404, "not_found");
  return hallV1(h);
};

const calSql = () => `SELECT id, from_date::text AS "from", to_date::text AS "to", label${ctCols("label_ct")}, no_training AS "noTraining", training_id AS "trainingId", facility_id AS "hallId", kind${isV2() ? `, feed_id AS "feedId", feed_label AS "feedLabel", feed_from::text AS "feedFrom", feed_to::text AS "feedTo", feed_gone AS "feedGone", hidden` : ""}${isV2() ? `, ARRAY(SELECT g.group_id FROM calendar_entry_group g WHERE g.club_id = calendar_entry.club_id AND g.entry_id = calendar_entry.id ORDER BY g.group_id) AS "groupIds"` : ""} FROM calendar_entry`;

const exists = async (q: Q, table: string, id: string) => {
  if (!(await q.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount) throw new HttpError(404, "not_found");
};

/** A training has one session per date and start time, so a second time with the same weekday and start would make plan generation fail. `old` is the time before a change: an unchanged one stays editable. */
const refuseSameStart = async (q: Q, timeId: string, old?: { weekday: number; start_time: string }) => {
  if ((await q.query(
    `SELECT 1 FROM training_time a JOIN training_time b ON b.training_id = a.training_id AND b.weekday = a.weekday AND b.start_time = a.start_time AND b.id <> a.id
     WHERE a.id = $1 AND (a.weekday, a.start_time) IS DISTINCT FROM ($2::int, $3::time)`, [timeId, old?.weekday ?? null, old?.start_time ?? null])).rowCount)
    throw new HttpError(409, "time_exists");
};
/** Serialises the writes of one training's times, so two at once cannot both pass `refuseSameStart`. */
const lockTraining = (q: Q, id: string) => q.query("SELECT 1 FROM training WHERE id = $1 FOR NO KEY UPDATE", [id]);

export function rulesRoutes(api: FastifyInstance, db: Db) {
  const head = { preValidation: auth(db, "head_coach") };
  const coach = { preValidation: auth(db, "coach") }; // Reads only: coaches resolve the names of the plan from these lists (ADR 0020).
  const v2 = isV2Api(api);
  const HALLS = v2 ? "/facilities" : "/halls";
  const nextPos = "(SELECT COALESCE(max(pos), 0) + 1 FROM %)";

  api.get(HALLS, { preValidation: auth(db) }, async () => (await db.query(`${hallSql()} ORDER BY name`)).rows.map(hallV1));

  api.post(HALLS, { ...head, schema: body({ name: str, resources: v2 ? resourcesV2 : resources, ...(v2 && { id: uuid, nameCt: ctProp }) }, ["name"]) }, async (req, reply) => {
    const b = req.body as { id?: string; name: string; nameCt?: Buffer; resources?: object };
    // A duplicate name breaks a unique constraint, which surfaces as 400 validation.
    const id = await tx(db, async (c) => {
      await sealedBody(c, b, [["name", "nameCt", "facility.name"]], true);
      const id = (await idTaken(() => c.query("INSERT INTO facility (id, name, name_ct, resources) VALUES (COALESCE($3::uuid, gen_random_uuid()), $1, $4, $2) RETURNING id", [b.name, v2 ? b.resources ?? Object.fromEntries(RESOURCES.map((r) => [r.code, r.default])) : storedKeys(full(b.resources ?? { Ba: 1, Re: 1, Bo: 1, SSB: 0, SR: 1, Sp: 1 })), b.id ?? null, b.nameCt ?? null]))).rows[0].id;
      // The audit action names stay v1: stored history and v1 are frozen.
      await audit(c, req.user!, "plan", "hall.create", { hallId: id });
      return id;
    });
    reply.status(201);
    return hallById(db, id);
  });

  api.patch(`${HALLS}/:id`, { ...head, schema: body({ name: str, resources: v2 ? resourcesV2 : resources, archived: { type: "boolean" }, ...(v2 && { nameCt: ctProp }) }) }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { resources?: object };
    await tx(db, async (c) => {
      await sealedBody(c, b, [["name", "nameCt", "facility.name"]]);
      // Older clients, such as the Android app in apps/android, do not send SSB (Schulstufenbarren): keep the stored count instead of zeroing it.
      const old = b.resources && !v2 ? (await c.query("SELECT resources FROM facility WHERE id = $1", [id])).rows[0]?.resources : null;
      await patchRow(c, "facility", id, b.resources && !v2 ? { ...b, resources: storedKeys({ ...full({}), SSB: old?.SSB ?? 0, ...b.resources }) } : b, { name: "name", nameCt: "name_ct", resources: "resources", archived: "archived" });
      await audit(c, req.user!, "plan", "hall.update", { hallId: id, fields: fields(b) });
    });
    return hallById(db, id);
  });

  api.get("/trainings", coach, async () => loadTrainings(db, "true", []));

  api.post("/trainings", { ...head, schema: body({ name: str, pos: { type: "integer" }, ...(v2 ? { id: uuid, nameCt: ctProp } : { color }) }, ["name"]) }, async (req, reply) => {
    const b = req.body as { id?: string; name: string; nameCt?: Buffer; pos?: number; color?: string };
    const id = await tx(db, async (c) => {
      await sealedBody(c, b, [["name", "nameCt", "training.name"]], true);
      const id = (await idTaken(() => c.query(`INSERT INTO training (id, name, name_ct, pos, color) VALUES (COALESCE($4::uuid, gen_random_uuid()), $1, $5, COALESCE($2, ${nextPos.replace("%", "training")}), COALESCE($3, 'petrol')) RETURNING id`, [b.name, b.pos ?? null, b.color ?? null, b.id ?? null, b.nameCt ?? null]))).rows[0].id;
      await audit(c, req.user!, "plan", "training.create", { trainingId: id });
      return id;
    });
    reply.status(201);
    return trainingById(db, id);
  });

  api.patch("/trainings/:id", { ...head, schema: body({ name: str, pos: { type: "integer" }, archived: { type: "boolean" }, ...(v2 ? { nameCt: ctProp } : { color }) }) }, async (req) => {
    const { id } = req.params as { id: string };
    await tx(db, async (c) => {
      await sealedBody(c, req.body as object, [["name", "nameCt", "training.name"]]);
      await patchRow(c, "training", id, req.body as object, { name: "name", nameCt: "name_ct", pos: "pos", archived: "archived", color: "color" });
      await audit(c, req.user!, "plan", "training.update", { trainingId: id, fields: fields(req.body as object) });
    });
    return trainingById(db, id);
  });

  const timeProps = { weekday: { type: "integer", minimum: 1, maximum: 7 }, startTime: time, endTime: time, hallId: uuid };
  const timeCols = { weekday: "weekday", startTime: "start_time", endTime: "end_time", hallId: "facility_id" };

  api.post("/trainings/:id/times", { ...head, schema: body(timeProps, ["weekday", "startTime", "endTime", "hallId"]) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { weekday: number; startTime: string; endTime: string; hallId: string };
    const tid = await tx(db, async (c) => {
      await exists(c, "training", id);
      await lockTraining(c, id);
      const tid = (await c.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, $5) RETURNING id", [id, b.weekday, b.startTime, b.endTime, b.hallId])).rows[0].id;
      await refuseSameStart(c, tid);
      await audit(c, req.user!, "plan", "training_time.create", { trainingId: id, weekday: b.weekday, startTime: b.startTime, endTime: b.endTime });
      return tid;
    });
    reply.status(201);
    return timeById(db, tid);
  });

  api.patch("/training-times/:id", { ...head, schema: body(timeProps) }, async (req) => {
    const { id } = req.params as { id: string };
    await tx(db, async (c) => {
      const old = (await c.query("SELECT training_id, weekday, start_time FROM training_time WHERE id = $1", [id])).rows[0];
      if (old) await lockTraining(c, old.training_id);
      await patchRow(c, "training_time", id, req.body as object, timeCols);
      await refuseSameStart(c, id, old);
      // A J+S course holds the time as values: it follows a change of weekday or start, unless another time of the training still has the old values.
      const moved = old && await c.query(
        `WITH moved AS (DELETE FROM js_course_time ct WHERE ct.training_id = $1 AND ct.weekday = $2 AND ct.start_time = $3
           AND NOT EXISTS (SELECT 1 FROM training_time t WHERE t.training_id = $1 AND t.weekday = $2 AND t.start_time = $3) RETURNING ct.club_id, ct.course_id)
         INSERT INTO js_course_time (club_id, course_id, training_id, weekday, start_time) SELECT m.club_id, m.course_id, $1, t.weekday, t.start_time FROM moved m, training_time t WHERE t.id = $4 ON CONFLICT DO NOTHING RETURNING weekday, start_time`,
        [old.training_id, old.weekday, old.start_time, id]);
      // Only moved rows can clash, and only at their new values: a patch of the hall or end time stays possible on a training with an older clash.
      for (const r of moved?.rows ?? []) if (await courseClash(c, old.training_id, r.weekday, r.start_time)) throw new HttpError(400, "validation");
      await audit(c, req.user!, "plan", "training_time.update", { timeId: id, trainingId: old.training_id, fields: fields(req.body as object) });
    });
    return timeById(db, id);
  });

  api.delete("/training-times/:id", head, async (req, reply) => {
    const { id } = req.params as { id: string };
    // Past and touched sessions stay (the foreign key sets their training_time_id to NULL); the regular coaches of the time go with it.
    await tx(db, async (c) => {
      // Future sessions of this time that nobody touched go with it: without the time no rebuild would ever remove them.
      // "Touched" is what a rebuild keeps (apps/api/src/plan.ts), plus a cancellation.
      await c.query(
        `DELETE FROM session x WHERE x.training_time_id = $1 AND (x.date + x.start_time) AT TIME ZONE 'Europe/Zurich' > $2::timestamptz AND NOT x.edited AND x.status = 'planned'
         AND NOT EXISTS (SELECT 1 FROM group_session gs WHERE gs.session_id = x.id AND (gs.edited OR gs.status <> 'planned'
           OR EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = gs.id AND s.origin IN ('claimed', 'assigned'))
           OR EXISTS (SELECT 1 FROM attendance_group r WHERE r.session_id = x.id AND r.group_id = gs.group_id)
           OR EXISTS (SELECT 1 FROM attendance r WHERE r.session_id = x.id AND r.group_id = gs.group_id)
           OR EXISTS (SELECT 1 FROM attendance_leader r WHERE r.session_id = x.id AND r.group_id = gs.group_id)))`,
        [id, now().toISOString()]);
      const gone = (await c.query("DELETE FROM training_time WHERE id = $1 RETURNING training_id", [id])).rows[0];
      if (!gone) throw new HttpError(404, "not_found");
      await audit(c, req.user!, "plan", "training_time.delete", { timeId: id, trainingId: gone.training_id });
    });
    return reply.status(204).send();
  });

  const groupProps = { name: str, level: { type: "string" }, ...(v2 && { nameCt: ctProp, levelCt: ctProp }), coachesNeeded: { type: "integer", minimum: 0 }, ...(v2 ? { color: groupColor } : { rotation, perSession: { type: "integer", minimum: 0 } }), pos: { type: "integer" } };
  const groupCols = { name: "name", nameCt: "name_ct", level: "level", levelCt: "level_ct", coachesNeeded: "coaches_needed", pos: "pos", archived: "archived", trainingId: "training_id", color: "color" };

  api.post("/trainings/:id/groups", { ...head, schema: body({ ...groupProps, ...(v2 && { id: uuid }) }, ["name", "level", "coachesNeeded"]) }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { id?: string; nameCt?: Buffer; levelCt?: Buffer; name: string; level: string; coachesNeeded: number; rotation?: string[]; perSession?: number; pos?: number; color?: string | null };
    // A perSession count above the rotation length breaks a CHECK constraint, which surfaces as 400 validation.
    const gid = await tx(db, async (c) => {
      await exists(c, "training", id);
      await sealedBody(c, b, [["name", "nameCt", "training_group.name"], ["level", "levelCt", "training_group.level"]], true);
      const gid = (await idTaken(() => c.query(
      `INSERT INTO training_group (id, training_id, name, name_ct, level, level_ct, coaches_needed, pos, color)
       VALUES (COALESCE($7::uuid, gen_random_uuid()), $1, $2, $8, $3, $9, $4, COALESCE($5, ${nextPos.replace("%", "training_group")}), $6) RETURNING id`,
      [id, b.name, b.level, b.coachesNeeded, b.pos ?? null, b.color ?? null, b.id ?? null, b.nameCt ?? null, b.levelCt ?? null],
      ))).rows[0].id;
      await c.query("INSERT INTO packet_getu_group (group_id, rotation, per_session) VALUES ($1, $2, $3)", [gid, (b.rotation ?? []).map(fromV1), b.perSession ?? 0]);
      await audit(c, req.user!, "plan", "group.create", { groupId: gid, trainingId: id });
      return gid;
    });
    reply.status(201);
    return groupById(db, gid);
  });

  api.patch("/groups/:id", { ...head, schema: body({ ...groupProps, archived: { type: "boolean" }, trainingId: uuid }) }, async (req) => {
    const { id } = req.params as { id: string };
    const { rotation, perSession, ...b } = req.body as { trainingId?: string; rotation?: string[]; perSession?: number };
    await tx(db, async (c) => {
      await sealedBody(c, b, [["name", "nameCt", "training_group.name"], ["level", "levelCt", "training_group.level"]]);
      // Regular coaches point at times of the old training.
      if (b.trainingId) await c.query("DELETE FROM regular_coach r USING training_group g WHERE g.id = $1 AND r.group_id = g.id AND g.training_id <> $2", [id, b.trainingId]);
      await patchRow(c, "training_group", id, b, groupCols);
      // Rotation and perSession live in the GeTu packet's table; a CHECK constraint violation (perSession above the rotation) surfaces as 400 validation.
      if (rotation || perSession !== undefined) {
        await c.query(
          // The proposed row carries the stored values for the fields not sent, because its CHECK runs before the conflict is resolved.
          `INSERT INTO packet_getu_group (club_id, group_id, rotation, per_session)
           SELECT g.club_id, g.id, COALESCE($2::text[], e.rotation, '{}'), COALESCE($3::int, e.per_session, 0)
           FROM training_group g LEFT JOIN packet_getu_group e ON e.club_id = g.club_id AND e.group_id = g.id WHERE g.id = $1
           ON CONFLICT (club_id, group_id) DO UPDATE SET rotation = EXCLUDED.rotation, per_session = EXCLUDED.per_session`,
          [id, rotation?.map(fromV1) ?? null, perSession ?? null],
        );
      }
      await audit(c, req.user!, "plan", "group.update", { groupId: id, fields: fields(req.body as object) });
    });
    return groupById(db, id);
  });

  api.put("/groups/:id/regular-coaches", {
    ...head,
    schema: { body: { type: "array", items: { type: "object", additionalProperties: false, required: ["timeId", "personId"], properties: { timeId: uuid, personId: uuid, ...(v2 && { everyWeeks: { type: "integer", minimum: 1, maximum: 52 }, startsOn: { type: ["string", "null"], format: "date" }, endsOn: { type: ["string", "null"], format: "date" } }) } } } },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const list = req.body as ({ timeId: string; personId: string } & Recurrence)[];
    // A rule that starts or ends needs its `everyWeeks`, else the dates would be silently replaced by the stored ones.
    if (list.some((x) => x.everyWeeks === undefined && (x.startsOn !== undefined || x.endsOn !== undefined))) throw new HttpError(400, "validation");
    await tx(db, async (c) => {
      const g = (await c.query("SELECT training_id FROM training_group WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!g) throw new HttpError(404, "not_found");
      const timeIds = [...new Set(list.map((x) => x.timeId))];
      const personIds = [...new Set(list.map((x) => x.personId))];
      const okTimes = (await c.query("SELECT count(*)::int AS n FROM training_time WHERE id = ANY($1) AND training_id = $2", [timeIds, g.training_id])).rows[0].n;
      const okPeople = (await c.query("SELECT count(*)::int AS n FROM person WHERE id = ANY($1) AND 'coach' = ANY(roles)", [personIds])).rows[0].n;
      if (okTimes !== timeIds.length || okPeople !== personIds.length) throw new HttpError(400, "validation");
      const old = (await c.query(`DELETE FROM regular_coach WHERE group_id = $1 RETURNING training_time_id AS "timeId", person_id AS "personId", every_weeks AS "everyWeeks", starts_on::text AS "startsOn", ends_on::text AS "endsOn"`, [id])).rows;
      // An item without `everyWeeks` comes from a client that does not know the recurrence, so it keeps what was stored.
      const rows: typeof list = list.map((x) => (x.everyWeeks !== undefined ? x : { ...x, ...old.find((o) => o.timeId === x.timeId && o.personId === x.personId) }));
      // `everyWeeks` above 1 without `startsOn`, or `endsOn` before `startsOn`, breaks a CHECK constraint, which answers 400 validation.
      await c.query(
        "INSERT INTO regular_coach (group_id, training_time_id, person_id, every_weeks, starts_on, ends_on) SELECT $1, t, p, w, s, e FROM unnest($2::uuid[], $3::uuid[], $4::int[], $5::date[], $6::date[]) AS x(t, p, w, s, e)",
        [id, rows.map((x) => x.timeId), rows.map((x) => x.personId), rows.map((x) => x.everyWeeks ?? 1), rows.map((x) => x.startsOn ?? null), rows.map((x) => x.endsOn ?? null)]);
      await audit(c, req.user!, "plan", "group.regular_coaches", { groupId: id, count: list.length });
    });
    return groupById(db, id);
  });

  const calProps = { from: date, to: date, label: str, ...(v2 && { labelCt: ctProp }), noTraining: { type: "boolean" }, trainingId: { type: ["string", "null"], format: "uuid" }, hallId: { type: ["string", "null"], format: "uuid" }, kind: { type: "string", enum: ["school_holidays", "public_holiday", "hall_closed", "competition", "event"] }, ...(v2 && { groupIds: { type: "array", uniqueItems: true, items: uuid } }) };
  const calCols = { from: "from_date", to: "to_date", label: "label", labelCt: "label_ct", noTraining: "no_training", trainingId: "training_id", hallId: "facility_id", kind: "kind", hidden: "hidden" };
  const calById = async (id: string) => (await db.query(`${calSql()} WHERE id = $1`, [id])).rows[0];

  // A string enum, not a boolean, for the same reason as `catchUp` in apps/api/src/reminders.ts.
  api.get("/calendar", { ...coach, schema: { querystring: { type: "object", required: ["from", "to"], properties: { from: date, to: date, ...(v2 && { hidden: { type: "string", enum: ["true", "false"] } }) } } } }, async (req) => {
    const q = req.query as { from: string; to: string; hidden?: string };
    // Hidden entries of a subscribed calendar show to those who manage it only (ADR 0032); v1 never shows them.
    const hidden = v2 && q.hidden === "true";
    if (hidden && !req.user!.roles.some((r) => r === "head_coach" || r === "club_admin")) throw new HttpError(403, "forbidden");
    return (await db.query(`${calSql()} WHERE from_date <= $2 AND to_date >= $1${hidden ? "" : " AND NOT hidden"} ORDER BY from_date, label`, [q.from, q.to])).rows;
  });

  /** Replaces the groups an entry is limited to; refuses an unknown group and a second kind of scope. */
  const setGroups = async (c: Q, id: string, groupIds: string[]) => {
    await c.query("DELETE FROM calendar_entry_group WHERE entry_id = $1", [id]);
    if (!groupIds.length) return;
    const e = (await c.query("SELECT training_id, facility_id FROM calendar_entry WHERE id = $1", [id])).rows[0];
    if (e.training_id || e.facility_id) throw new HttpError(400, "validation");
    const n = (await c.query("INSERT INTO calendar_entry_group (entry_id, group_id) SELECT $1, id FROM training_group WHERE id = ANY($2)", [id, groupIds])).rowCount;
    if (n !== groupIds.length) throw new HttpError(400, "validation");
  };

  api.get("/calendar/affected", head, async () =>
    (await db.query(
      // An entry limited to groups affects a session only through a planned, unedited group session of those groups.
      `SELECT x.date::text AS date, json_build_object('id', t.id, 'name', t.name) AS training, json_build_object('id', c.id, 'label', c.label) AS entry${isV2() ? `, COALESCE(a.groups, '[]') AS groups` : ""}
       FROM session x JOIN training t ON t.id = x.training_id
       JOIN calendar_entry c ON c.no_training AND NOT c.hidden AND x.date BETWEEN c.from_date AND c.to_date
       LEFT JOIN LATERAL (SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.pos, g.name) AS groups FROM group_session gs
         JOIN calendar_entry_group cg ON cg.group_id = gs.group_id AND cg.entry_id = c.id JOIN training_group g ON g.id = gs.group_id
         WHERE gs.session_id = x.id AND gs.status = 'planned' AND NOT gs.edited) a ON true
       WHERE x.status = 'planned' AND NOT x.edited AND x.date >= $1::date
         AND CASE WHEN EXISTS (SELECT 1 FROM calendar_entry_group cg WHERE cg.entry_id = c.id) THEN a.groups IS NOT NULL
           ELSE c.training_id = x.training_id OR c.facility_id = x.facility_id OR (c.training_id IS NULL AND c.facility_id IS NULL) END
       ORDER BY x.date, x.start_time, t.pos, c.label`,
      [zurichToday()],
    )).rows);

  api.post("/calendar", { ...head, schema: body({ ...calProps, ...(v2 && { id: uuid }) }, ["from", "to", "label"]) }, async (req, reply) => {
    const b = req.body as { id?: string; labelCt?: Buffer; from: string; to: string; label: string; noTraining?: boolean; trainingId?: string | null; hallId?: string | null; kind?: string; groupIds?: string[] };
    const id = await tx(db, async (c) => {
      await sealedBody(c, b, [["label", "labelCt", "calendar_entry.label"]], true);
      const id = (await idTaken(() => c.query("INSERT INTO calendar_entry (id, from_date, to_date, label, label_ct, no_training, training_id, facility_id, kind) VALUES (COALESCE($8::uuid, gen_random_uuid()), $1, $2, $3, $9, $4, $5, $6, COALESCE($7, 'event')) RETURNING id", [b.from, b.to, b.label, b.noTraining ?? false, b.trainingId ?? null, b.hallId ?? null, b.kind ?? null, b.id ?? null, b.labelCt ?? null]))).rows[0].id;
      if (b.groupIds) await setGroups(c, id, b.groupIds);
      await audit(c, req.user!, "calendar", "calendar.create", { entryId: id, from: b.from, to: b.to });
      return id;
    });
    reply.status(201);
    return calById(id);
  });

  api.patch("/calendar/:id", { ...head, schema: body({ ...calProps, ...(v2 && { hidden: { type: "boolean" } }) }, ["trainingId", "hallId"]) }, async (req) => {
    const { id } = req.params as { id: string };
    await tx(db, async (c) => {
      await sealedBody(c, req.body as object, [["label", "labelCt", "calendar_entry.label"]]);
      const { groupIds, ...b } = req.body as { groupIds?: string[]; trainingId?: string | null; hallId?: string | null; hidden?: boolean };
      await lockFeedOfEntry(c, id);
      // Only an entry of a subscribed calendar can be hidden: one made by hand is deleted instead.
      if (b.hidden !== undefined && (await c.query("SELECT 1 FROM calendar_entry WHERE id = $1 AND feed_id IS NULL", [id])).rowCount) throw new HttpError(400, "validation");
      await patchRow(c, "calendar_entry", id, b, calCols);
      // Without `groupIds` the groups stay, unless the entry gets another scope.
      if (groupIds || b.trainingId || b.hallId) await setGroups(c, id, groupIds ?? []);
      const after = (await c.query('SELECT from_date::text AS "from", to_date::text AS "to" FROM calendar_entry WHERE id = $1', [id])).rows[0];
      await audit(c, req.user!, "calendar", "calendar.update", { entryId: id, ...after, fields: fields(req.body as object) });
    });
    return calById(id);
  });

  api.delete("/calendar/:id", head, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    await tx(db, async (c) => {
      await lockFeedOfEntry(c, id);
      const row = (await c.query('DELETE FROM calendar_entry WHERE id = $1 RETURNING from_date::text AS "from", to_date::text AS "to", feed_id, feed_key', [id])).rows[0];
      if (!row) throw new HttpError(404, "not_found");
      const { feed_id, feed_key, ...gone } = row;
      // Remembered, so that no sync brings it back.
      if (feed_id) await c.query("INSERT INTO calendar_feed_skip (feed_id, feed_key) VALUES ($1, $2) ON CONFLICT DO NOTHING", [feed_id, feed_key]);
      await audit(c, req.user!, "calendar", "calendar.delete", { entryId: id, ...gone });
    });
    return reply.status(204).send();
  });
}
