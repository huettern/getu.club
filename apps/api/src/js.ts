import { zurichToday } from "./clock.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit, dmy } from "./audit.js";
import { auth } from "./auth.js";
import { isV2Api } from "./edge.js";
import { SKIPPED, V1 } from "./attendance.js";
import { coveredBy, covers } from "./jsScope.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { buildAwk, buildSheet, formatAwk, formatSheet } from "./nds.js";
import { jsTaken } from "./people.js";
import { bidxProp, checkCt, ctCols, ctProp, fixed32, idTaken, sealedBody, sealedPerson } from "./sealed.js";
import { isV2, rolesToV1 } from "./codes.js";

// A J+S (Jugend+Sport) course covers weekly training times for a period (ADR 0015); its people, numbers and NDS export are the club's attendance restricted to the sessions in those times.


const uuid = { type: "string", format: "uuid" };
const date = { type: "string", format: "date" };
const MAX_DAYS = 366;

type Time = { trainingId: string; weekday: number; startTime: string };
type Course = { id: string; name: string; ndsNumber: string | null; from: string; to: string; archived: boolean; groupIds: string[]; place: string | null; times: Time[]; nameCt?: any; ndsNumberCt?: any; placeCt?: any };

const select = () => `SELECT c.id, c.name, c.nds_number AS "ndsNumber"${ctCols("c.name_ct", "c.nds_number_ct", "c.place_ct")}, to_char(c.date_from, 'YYYY-MM-DD') AS "from", to_char(c.date_to, 'YYYY-MM-DD') AS "to", c.archived,
  COALESCE((SELECT array_agg(g.id ORDER BY g.id) FROM training_group g WHERE NOT g.archived AND g.training_id IN (SELECT t.training_id FROM js_course_time t WHERE t.course_id = c.id)), '{}') AS "groupIds", c.place,
  COALESCE((SELECT json_agg(json_build_object('trainingId', t.training_id, 'weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI')) ORDER BY t.weekday, t.start_time, t.training_id) FROM js_course_time t WHERE t.course_id = c.id), '[]') AS times FROM js_course c`;
const loadCourse = async (q: Q, id: string): Promise<Course> => {
  const c = (await q.query(`${select()} WHERE c.id = $1`, [id])).rows[0];
  if (!c) throw new HttpError(404, "not_found");
  return c;
};

type Member = { personId: string; name: string; inCourseAs: string; courseFunction?: string; courseFunctionId: string | null; courseFunctionCt: string | null; groups: { id: string; name: string }[]; jsNumber: string | null };

/** Who turns in or leads in the course in the period: the active participants of the groups of the covered trainings, the regular coaches of those groups at a covered time, and everyone recorded present or as Leitung in a covered session. A person who is both is a leader, with their function in the course, else their own. */
export async function courseMembers(q: Q, c: Pick<Course, "id">, from: string, to: string): Promise<Member[]> {
  const rows = (await q.query(
    `WITH g AS (SELECT id, name FROM training_group WHERE NOT archived AND training_id IN (SELECT training_id FROM js_course_time WHERE course_id = $1)),
     s AS (SELECT x.id FROM session x WHERE x.date BETWEEN $2 AND $3 AND ${coveredBy("x", "$1")}),
     fn AS (SELECT person_id, function, id, b64u(function_ct) AS ct FROM js_course_function WHERE course_id = $1)
     SELECT p.id, p.name, p.js_number AS js, COALESCE(fn.function, p.coach_function) AS fn, g.id AS gid, g.name AS gname, false AS lead, fn.function AS cf, fn.id AS cfid, fn.ct AS cfct
       FROM person p JOIN participation x ON x.person_id = p.id JOIN g ON g.id = x.group_id LEFT JOIN fn ON fn.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived
     UNION SELECT p.id, p.name, p.js_number, COALESCE(fn.function, p.coach_function), g.id, g.name, false, fn.function, fn.id, fn.ct FROM attendance a JOIN person p ON p.id = a.person_id JOIN training_group g ON g.id = a.group_id LEFT JOIN fn ON fn.person_id = p.id WHERE a.session_id IN (SELECT id FROM s)
     UNION SELECT p.id, p.name, p.js_number, COALESCE(fn.function, p.coach_function), g.id, g.name, true, fn.function, fn.id, fn.ct FROM regular_coach r JOIN training_time tt ON tt.id = r.training_time_id JOIN person p ON p.id = r.person_id JOIN g ON g.id = r.group_id LEFT JOIN fn ON fn.person_id = p.id
       WHERE EXISTS (SELECT 1 FROM js_course_time ct WHERE ct.course_id = $1 AND ct.training_id = tt.training_id AND ct.weekday = tt.weekday AND ct.start_time = tt.start_time)
     UNION SELECT p.id, p.name, p.js_number, COALESCE(fn.function, p.coach_function), g.id, g.name, true, fn.function, fn.id, fn.ct FROM attendance_leader l JOIN person p ON p.id = l.person_id JOIN training_group g ON g.id = l.group_id LEFT JOIN fn ON fn.person_id = p.id WHERE l.session_id IN (SELECT id FROM s)`,
    [c.id, from, to],
  )).rows as { id: string; name: string; js: string | null; fn: "leiter" | "hilfsleiter"; gid: string; gname: string; lead: boolean; cf: "leiter" | "hilfsleiter" | null; cfid: string | null; cfct: string | null }[];
  const by = new Map<string, Member & { lead: boolean }>();
  for (const r of rows) {
    const m = by.get(r.id) ?? { personId: r.id, name: r.name, inCourseAs: rolesToV1(["participant"])[0], ...(r.cf && { courseFunction: r.cf }), courseFunctionId: r.cfid, courseFunctionCt: r.cfct, groups: [], jsNumber: r.js, lead: false };
    by.set(r.id, m);
    if (r.lead && !m.lead) { m.lead = true; m.inCourseAs = r.fn; m.groups = []; } // A leader is listed with the groups they lead.
    if (r.lead === m.lead && !m.groups.some((x) => x.id === r.gid)) m.groups.push({ id: r.gid, name: r.gname });
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, "de");
  return [...by.values()].map(({ lead: _l, ...m }) => ({ ...m, groups: m.groups.sort((a, b) => cmp(a.name, b.name)) })).sort((a, b) => cmp(a.name, b.name) || cmp(a.personId, b.personId));
}

/** Period of a request: both optional (course start, and the end, or today for an export), inside the course; an export has `to` not in the future and spans at most 366 days. */
async function period(q: Q, c: Course, query: { from?: string; to?: string }, past: boolean) {
  const t = zurichToday();
  const to = query.to ?? (past && c.to > t ? t : c.to);
  const from = query.from ?? c.from;
  if (from > to || from < c.from || to > c.to || (past && (to > t || (Date.parse(to) - Date.parse(from)) / 864e5 >= MAX_DAYS))) throw new HttpError(400, "validation");
  return { from, to };
}

/** What the export of the course for the period contains and what is doubtful about it. */
async function preview(q: Q, c: Course, from: string, to: string, v2: boolean) {
  const { lines, warnings } = await buildAwk(q, from, to, undefined, { id: c.id, place: c.place });
  const rec = (await q.query(
    `SELECT to_char(ag.date, 'YYYY-MM-DD') AS date, ag.group_id AS gid, g.name AS gname, COALESCE(d.kind, 'Training') AS kind,
       EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = ag.date AND l.group_id = ag.group_id AND l.session_id IS NOT DISTINCT FROM ag.session_id) AS led
     FROM attendance_group ag JOIN training_group g ON g.id = ag.group_id LEFT JOIN attendance_day d ON d.date = ag.date
     JOIN group_session gs ON gs.session_id = ag.session_id AND gs.group_id = ag.group_id JOIN session sx ON sx.id = gs.session_id AND sx.status = 'planned' AND gs.status = 'planned'
     WHERE ag.date BETWEEN $1 AND $2 AND ${coveredBy("sx", "$3")} AND NOT ag.empty AND NOT ${SKIPPED()} ORDER BY ag.date, g.name`,
    [from, to, c.id],
  )).rows as { date: string; gid: string; gname: string; kind: string; led: boolean }[];
  const leaders = (await q.query(`SELECT count(DISTINCT person_id)::int AS n FROM attendance_leader x WHERE date BETWEEN $1 AND $2 AND EXISTS (SELECT 1 FROM group_session gs JOIN session sx ON sx.id = gs.session_id WHERE gs.session_id = x.session_id AND gs.group_id = x.group_id AND sx.status = 'planned' AND gs.status = 'planned' AND ${coveredBy("sx", "$3")}) AND COALESCE((SELECT kind FROM attendance_day d WHERE d.date = x.date), 'Training') = 'Training'`, [from, to, c.id])).rows[0].n as number;
  const gymnasts = (await q.query(
    `SELECT count(DISTINCT person_id)::int AS n FROM attendance a WHERE a.date BETWEEN $1 AND $2 AND EXISTS (SELECT 1 FROM group_session gs JOIN session sx ON sx.id = gs.session_id WHERE gs.session_id = a.session_id AND gs.group_id = a.group_id AND sx.status = 'planned' AND gs.status = 'planned' AND ${coveredBy("sx", "$3")}) AND COALESCE((SELECT kind FROM attendance_day d WHERE d.date = a.date), 'Training') = 'Training' AND NOT EXISTS (SELECT 1 FROM attendance_leader l JOIN session lx ON lx.id = l.session_id WHERE l.person_id = a.person_id AND l.date BETWEEN $1 AND $2 AND ${coveredBy("lx", "$3")})`,
    [from, to, c.id],
  )).rows[0].n as number;
  // A planned session is missed when the group's v1 session of that date (attendance.ts) has no record.
  const missed = (await q.query(
    `WITH v AS (${V1("$1", "LEAST($2::date, $4::date - 1)")})
     SELECT to_char(v.date, 'YYYY-MM-DD') AS date, g.id AS gid, g.name AS gname FROM v JOIN training_group g ON g.id = v.group_id
     WHERE EXISTS (SELECT 1 FROM session sx WHERE sx.id = v.session_id AND ${coveredBy("sx", "$3")})
       AND NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = v.date AND ag.group_id = v.group_id AND ag.session_id = v.session_id AND NOT ${SKIPPED()}) ORDER BY g.name, v.date`,
    [from, to, c.id, zurichToday()],
  )).rows as { date: string; gid: string; gname: string }[];
  // Planned sessions no active course covers, of trainings some course (archived ones too) covers or ever covered.
  const uncovered = (await q.query(
    `SELECT count(*)::int AS n FROM session x WHERE x.date BETWEEN $1 AND $2 AND x.status = 'planned' AND x.training_id IN (SELECT training_id FROM js_course_time)
       AND NOT EXISTS (SELECT 1 FROM js_course u WHERE NOT u.archived AND ${covers("x", "u")})`, [from, to])).rows[0].n as number;
  const days = (kind?: string) => new Set(rec.filter((r) => kind ? r.kind === kind : r.kind === "Training").map((r) => r.date)).size;
  const grouped = (rows: { date: string; gid: string; gname: string }[]) => {
    const m = new Map<string, { groupId: string; groupName: string; dates: string[] }>();
    for (const r of rows) { m.set(r.gid, m.get(r.gid) ?? { groupId: r.gid, groupName: r.gname, dates: [] }); if (!m.get(r.gid)!.dates.includes(r.date)) m.get(r.gid)!.dates.push(r.date); }
    return [...m.values()].sort((a, b) => a.groupName.localeCompare(b.groupName, "de"));
  };
  return {
    from, to, rows: lines.length, ...(v2 && { uncoveredSessions: uncovered }),
    counts: { days: days(), groups: new Set(rec.filter((r) => r.kind === "Training").map((r) => r.gid)).size, gymnasts, leaders, trainings: days("Training"), competitions: days("Wettkampf"), trainingDays: days("Trainingstag"), camps: days("Lagertag") },
    warnings: [
      ...(warnings.length ? [{ kind: "no_number", dates: [], groupId: null, groupName: null, people: warnings.map((w) => ({ id: w.personId, name: w.name })) }] : []),
      ...grouped(rec.filter((r) => !r.led)).map((w) => ({ kind: "no_leader", ...w, people: [] })),
      ...grouped(missed).map((w) => ({ kind: "not_recorded", ...w, people: [] })),
    ],
  };
}

const slug = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "kurs";

export function jsRoutes(api: FastifyInstance, db: Db) {
  const v2 = isV2Api(api);
  const js = { preValidation: auth(db, "js_coach") };
  const time = { type: "object", additionalProperties: false, required: ["trainingId", "weekday", "startTime"], properties: { trainingId: uuid, weekday: { type: "integer", minimum: 1, maximum: 7 }, startTime: { type: "string", pattern: "^\\d{2}:\\d{2}$" } } };
  const props = { name: { type: "string", minLength: 1, maxLength: 100 }, ndsNumber: { type: ["string", "null"], maxLength: 50 }, from: date, to: date, ...(v2 && { nameCt: ctProp, ndsNumberCt: ctProp, placeCt: ctProp }), 
    ...(v2 ? { place: { type: ["string", "null"], maxLength: 100 }, times: { type: "array", items: time } } : { groupIds: { type: "array", items: uuid, uniqueItems: true } }) };

  /** Counts for the list: everybody in the course for its whole period, and how many of them have no number. v1 shows `groupIds`, v2 the times and the place. */
  const out = async (q: Q, c: Course) => {
    const m = await courseMembers(q, c, c.from, c.to);
    const { groupIds, place, times, ...rest } = c;
    const n = { people: m.length, missingNumbers: m.filter((x) => !x.jsNumber).length };
    return v2 ? { ...rest, ...(place && { place }), times, ...n } : { ...rest, groupIds, ...n };
  };

  /** 400 when the period is reversed, or when another active course covers one of the course's times in an overlapping period (times are written first, so a 400 rolls them back). */
  const check = async (q: Q, c: Course) => {
    if (c.to < c.from) throw new HttpError(400, "validation");
    if (!c.archived &&
      (await q.query(
        `SELECT 1 FROM js_course o JOIN js_course_time ot ON ot.course_id = o.id JOIN js_course_time t ON t.course_id = $1 AND t.training_id = ot.training_id AND t.weekday = ot.weekday AND t.start_time = ot.start_time
         WHERE NOT o.archived AND o.id <> $1 AND o.date_from <= $3 AND o.date_to >= $2 LIMIT 1`,
        [c.id, c.from, c.to],
      )).rowCount) throw new HttpError(400, "validation");
  };
  /** `set` is the v2 list of times, or true for a changed v1 `groupIds`: the course then covers every current training time of the groups' trainings (a training that is not archived). */
  const write = async (q: Q, c: Course, set: Time[] | boolean) => {
    await q.query("UPDATE js_course SET name = $2, nds_number = $3, date_from = $4, date_to = $5, archived = $6, place = $7, name_ct = COALESCE($8, name_ct), nds_number_ct = COALESCE($9, nds_number_ct), place_ct = COALESCE($10, place_ct) WHERE id = $1", [c.id, c.name, c.ndsNumber, c.from, c.to, c.archived, c.place, c.nameCt ?? null, c.ndsNumberCt ?? null, c.placeCt ?? null]);
    if (Array.isArray(set)) {
      await q.query("DELETE FROM js_course_time WHERE course_id = $1", [c.id]);
      for (const t of set) await q.query("INSERT INTO js_course_time (course_id, training_id, weekday, start_time) VALUES ($1, $2, $3, $4)", [c.id, t.trainingId, t.weekday, t.startTime]);
    } else if (set) {
      if ((await q.query("SELECT count(*)::int AS n FROM training_group WHERE id = ANY($1)", [c.groupIds])).rows[0].n !== c.groupIds.length) throw new HttpError(400, "validation");
      await q.query("DELETE FROM js_course_time WHERE course_id = $1", [c.id]);
      await q.query(
        `INSERT INTO js_course_time (course_id, training_id, weekday, start_time)
         SELECT DISTINCT $1::uuid, tt.training_id, tt.weekday, tt.start_time FROM training_time tt JOIN training t ON t.id = tt.training_id AND NOT t.archived
         WHERE tt.training_id IN (SELECT training_id FROM training_group WHERE id = ANY($2))`, [c.id, c.groupIds]);
    }
    await check(q, c);
  };
  const clean = (s: string | null | undefined) => s?.trim() || null;
  /** The `Ct` of a course write, checked against the values as the server stores them (trimmed, empty as none); returns their bytes. */
  const sealedCourse = async (q: Q, b: { name?: string; ndsNumber?: string | null; place?: string | null; nameCt?: string; ndsNumberCt?: string; placeCt?: string }) => {
    const o: Record<string, any> = { name: b.name?.trim(), ndsNumber: b.ndsNumber === undefined ? undefined : clean(b.ndsNumber), place: b.place === undefined ? undefined : clean(b.place), nameCt: b.nameCt, ndsNumberCt: b.ndsNumberCt, placeCt: b.placeCt };
    await sealedBody(q, o, [["name", "nameCt", "js_course.name"], ["ndsNumber", "ndsNumberCt", "js_course.nds_number"], ["place", "placeCt", "js_course.place"]]);
    return { nameCt: o.nameCt as Buffer | undefined, ndsNumberCt: o.ndsNumberCt as Buffer | undefined, placeCt: o.placeCt as Buffer | undefined };
  };
  const key = (t: Time) => `${t.trainingId}|${t.weekday}|${t.startTime}`;
  /** 400 when a time the course does not have yet is not a current training time (a time of a training that is not archived). */
  const checkAdded = async (q: Q, times: Time[], have: Time[]) => {
    for (const t of times) if (!have.some((h) => key(h) === key(t)) &&
      !(await q.query("SELECT 1 FROM training_time tt JOIN training x ON x.id = tt.training_id AND NOT x.archived WHERE tt.training_id = $1 AND tt.weekday = $2 AND tt.start_time = $3", [t.trainingId, t.weekday, t.startTime])).rowCount) throw new HttpError(400, "validation");
  };

  api.get("/js/courses", { ...js, schema: { querystring: { type: "object", properties: { archived: { type: "string", enum: ["true", "false"] } } } } }, async (req) => { // Query values stay strings: no type coercion.
    const archived = (req.query as { archived?: string }).archived === "true";
    const rows = (await db.query(`${select()} WHERE c.archived = $1 ORDER BY c.date_from DESC, c.name`, [archived])).rows as Course[];
    return Promise.all(rows.map((c) => out(db, c)));
  });

  api.post("/js/courses", { ...js, schema: { body: { type: "object", additionalProperties: false, required: ["name", "from", "to", v2 ? "times" : "groupIds"], properties: { ...props, ...(v2 && { id: uuid }) } } } }, async (req, reply) => {
    const b = req.body as { id?: string; name: string; ndsNumber?: string | null; place?: string | null; nameCt?: string; ndsNumberCt?: string; placeCt?: string; from: string; to: string; groupIds: string[]; times: Time[] };
    const times = v2 ? [...new Map(b.times.map((t) => [key(t), t])).values()] : [];
    const c = await tx(db, async (q) => {
      const ct = await sealedCourse(q, b);
      if ((ct.nameCt || ct.ndsNumberCt || ct.placeCt) && !b.id) throw new HttpError(400, "validation");
      await checkAdded(q, times, []);
      const id = (await idTaken(() => q.query("INSERT INTO js_course (id, name, date_from, date_to) VALUES (COALESCE($4::uuid, gen_random_uuid()), $1, $2, $3) RETURNING id", [b.name.trim(), b.from, b.to, b.id ?? null]))).rows[0].id as string;
      await write(q, { id, name: b.name.trim(), ndsNumber: clean(b.ndsNumber), place: clean(b.place), from: b.from, to: b.to, archived: false, groupIds: b.groupIds, times: [], ...ct }, v2 ? times : true);
      await audit(q, req.user!, "people", "js.course.create", `J+S-Kurs «${b.name.trim()}» angelegt`, { courseId: id });
      return out(q, await loadCourse(q, id));
    });
    reply.status(201);
    return c;
  });

  api.patch("/js/courses/:id", { ...js, schema: { body: { type: "object", additionalProperties: false, properties: { ...props, archived: { type: "boolean" } } } } }, async (req) => {
    const b = req.body as Partial<Course>;
    return tx(db, async (q) => {
      const ct = await sealedCourse(q, b);
      const cur = (await q.query(`${select()} WHERE c.id = $1 FOR UPDATE OF c`, [(req.params as { id: string }).id])).rows[0] as Course | undefined;
      if (!cur) throw new HttpError(404, "not_found");
      const next: Course = { ...cur, ...b, name: b.name?.trim() ?? cur.name, ndsNumber: b.ndsNumber === undefined ? cur.ndsNumber : clean(b.ndsNumber), place: b.place === undefined ? cur.place : clean(b.place), ...ct };
      // v2: `times` replaces the times, and only added ones must be current; archiving checks none. v1: a `groupIds` equal to the derived list leaves the times as they are, so a rename from an old app keeps a selection made in version 2.
      const times = v2 && b.times ? [...new Map(b.times.map((t) => [key(t), t])).values()] : null;
      if (times && b.archived !== true) await checkAdded(q, times, cur.times);
      await write(q, next, v2 ? times ?? false : b.groupIds !== undefined && [...b.groupIds].sort().join() !== cur.groupIds.join());
      if (b.archived !== undefined && b.archived !== cur.archived) await audit(q, req.user!, "people", "js.course.archive", `J+S-Kurs «${cur.name}» ${b.archived ? "archiviert" : "wiederhergestellt"}`, { courseId: cur.id });
      else await audit(q, req.user!, "people", "js.course.update", `J+S-Kurs «${cur.name}» geändert`, { courseId: cur.id });
      return out(q, await loadCourse(q, cur.id));
    });
  });

  /** Sets (or, with null, removes) the function of a person in a course; an entry equal to the person's own function is no entry. Audited only when something changed. */
  const setFunction = async (req: FastifyRequest, fn: string | null, seal?: { id?: string; functionCt?: string }) => {
    const { id, personId } = req.params as { id: string; personId: string };
    await tx(db, async (q) => {
      const c = await loadCourse(q, id);
      const p = (await q.query("SELECT name, coach_function AS fn FROM person WHERE id = $1", [personId])).rows[0];
      if (!p) throw new HttpError(404, "not_found");
      const row = (await q.query("SELECT id, function FROM js_course_function WHERE course_id = $1 AND person_id = $2 FOR UPDATE", [id, personId])).rows[0];
      const had = row?.function ?? null;
      const want = fn === p.fn ? null : fn;
      const o: Record<string, any> = { function: want ?? undefined, functionCt: want ? seal?.functionCt : undefined, id: seal?.id };
      if (seal?.functionCt && !want) throw new HttpError(400, "validation"); // A `Ct` for a function that is not stored (it equals the person's own).
      await sealedBody(q, o, [["function", "functionCt", "js_course_function.function"]]);
      // A stored row keeps its id: a different `id` is another row's (409 `list_stale`); a client id for no row is inserted as given.
      if (o.id && row && o.id !== row.id) throw new HttpError(409, "list_stale");
      if (o.functionCt && !o.id) throw new HttpError(400, "validation");
      if (want === had && !o.functionCt) return;
      // An upsert, so two first writes cannot fail on the key; on a conflict a `Ct` stays only if its id is the stored row's, else the stored one is cleared.
      if (want) await idTaken(() => q.query("INSERT INTO js_course_function (id, course_id, person_id, function, function_ct) VALUES (COALESCE($4::uuid, gen_random_uuid()), $1, $2, $3, $5) ON CONFLICT (club_id, course_id, person_id) DO UPDATE SET function = EXCLUDED.function, function_ct = CASE WHEN EXCLUDED.function_ct IS NULL THEN js_course_function.function_ct WHEN js_course_function.id = EXCLUDED.id THEN EXCLUDED.function_ct END", [id, personId, want, o.id ?? null, o.functionCt ?? null]));
      else await q.query("DELETE FROM js_course_function WHERE course_id = $1 AND person_id = $2", [id, personId]);
      await audit(q, req.user!, "people", "js.course.function", `J+S-Kurs «${c.name}»: Funktion von «${p.name}» ${want ? `auf ${want === "leiter" ? "Leiter/in" : "Hilfsleiter/in"} gesetzt` : "zurückgesetzt"}`, { courseId: id, personId });
    });
  };
  if (v2) {
    const params = { type: "object", properties: { id: uuid, personId: uuid } };
    api.put("/js/courses/:id/functions/:personId", { ...js, schema: { params, body: { type: "object", additionalProperties: false, required: ["function"], properties: { function: { type: "string", enum: ["leiter", "hilfsleiter"] }, id: uuid, functionCt: ctProp } } } }, async (req, reply) => {
      const { function: fn, ...seal } = req.body as { function: string; id?: string; functionCt?: string };
      await setFunction(req, fn, seal);
      return reply.status(204).send();
    });
    api.delete("/js/courses/:id/functions/:personId", { ...js, schema: { params } }, async (req, reply) => {
      await setFunction(req, null);
      return reply.status(204).send();
    });

    // The web resolves names from its opened lists, so this answers with ids only: everybody a course lists for its whole period.
    api.get("/js/course-people", { ...js, schema: { querystring: { type: "object", properties: { archived: { type: "string", enum: ["true", "false"] } } } } }, async (req) => {
      const rows = (await db.query(`${select()} WHERE c.archived = $1 ORDER BY c.date_from DESC, c.name`, [(req.query as { archived?: string }).archived === "true"])).rows as Course[];
      return Promise.all(rows.map(async (c) => {
        const m = await courseMembers(db, c, c.from, c.to);
        const ids = m.map((x) => x.personId);
        const missing = (await db.query("SELECT id FROM person WHERE id = ANY($1) AND js_number IS NULL AND js_number_ct IS NULL", [ids])).rows.map((r) => r.id as string);
        return { courseId: c.id, personIds: ids, groupIds: [...new Set(m.flatMap((x) => x.groups.map((g) => g.id)))].sort(), missingPersonIds: missing };
      }));
    });

    // Fills gaps only, like the import from the NDS (Nationale Datenbank Sport); both forms are stored until the contract release (ADR 0020), and the unique index of either one decides a clash and fails the whole import.
    api.post("/js/people/numbers", { ...js, schema: { body: { type: "object", additionalProperties: false, required: ["rows"], properties: { rows: { type: "array", maxItems: 2000, items: { type: "object", additionalProperties: false, required: ["personId", "jsNumber", "jsNumberCt", "jsNumberBidx"], properties: { personId: uuid, jsNumber: { type: "string", pattern: "^\\d{4,10}$" }, jsNumberCt: ctProp, jsNumberBidx: bidxProp } } } } } } }, async (req) => {
      const rows = (req.body as { rows: { personId: string; jsNumber: string; jsNumberCt: string; jsNumberBidx: string }[] }).rows;
      return tx(db, async (c) => {
        let set = 0;
        for (const r of rows) {
          const ct = await checkCt(c, "person.js_number", r.jsNumberCt);
          const n = await c.query("UPDATE person SET js_number = $4, js_number_ct = $2, js_number_bidx = $3 WHERE id = $1 AND js_number IS NULL AND js_number_ct IS NULL", [r.personId, ct, fixed32(r.jsNumberBidx), r.jsNumber])
            .catch((e) => { const t = jsTaken(e); throw t instanceof HttpError ? new HttpError(t.status, t.code, undefined, { personId: r.personId }) : e; });
          set += n.rowCount ?? 0;
        }
        if (set) await audit(c, req.user!, "people", "person.js_import", `J+S-Nummern eingelesen: ${set} gesetzt`, { count: set });
        return { set, skipped: rows.length - set };
      });
    });
  }

  const range = { type: "object", properties: { from: date, to: date } };

  api.get("/js/courses/:id/people", { ...js, schema: { querystring: range } }, async (req) => {
    const c = await loadCourse(db, (req.params as { id: string }).id);
    const p = await period(db, c, req.query as { from?: string; to?: string }, false);
    const members = await courseMembers(db, c, p.from, p.to);
    return v2 ? members : members.map(({ courseFunction: _f, courseFunctionId: _i, courseFunctionCt: _c, ...m }) => m);
  });

  api.get("/js/courses/:id/export", { ...js, schema: { querystring: range } }, async (req) => {
    const c = await loadCourse(db, (req.params as { id: string }).id);
    const p = await period(db, c, req.query as { from?: string; to?: string }, true);
    return preview(db, c, p.from, p.to, v2);
  });

  api.get("/js/courses/:id/export.csv", { ...js, schema: { querystring: { type: "object", properties: { format: { type: "string", enum: ["nds", "sheet"] }, from: date, to: date } } } }, async (req, reply) => {
    const q = req.query as { format?: string; from?: string; to?: string };
    const sheet = q.format === "sheet";
    const body = await tx(db, async (c) => {
      const course = await loadCourse(c, (req.params as { id: string }).id);
      const p = await period(c, course, q, true);
      if (v2 && !sheet && !course.place) throw new HttpError(409, "js_place_missing");
      const file = sheet ? formatSheet(await buildSheet(c, p.from, p.to, undefined, course)) : formatAwk((await buildAwk(c, p.from, p.to, undefined, { id: course.id, place: course.place })).lines);
      await audit(c, req.user!, "people", "js.export", `J+S-Kurs «${course.name}» exportiert (${sheet ? "Tabelle" : "NDS"}, ${dmy(p.from)} bis ${dmy(p.to)})`, { courseId: course.id, format: sheet ? "sheet" : "nds", from: p.from, to: p.to, lines: file.split("\r\n").length - 2 });
      reply.header("Content-Disposition", `attachment; filename="${sheet ? "anwesenheit" : "nds-awk"}-${slug(course.name)}-${p.from}-${p.to}.csv"`).type("text/csv; charset=utf-8");
      return file;
    });
    return body;
  });

  // Everybody in an active course without a J+S number, for the hint «J+S-Nr. fehlt» in Personen.
  // v1 only: v2 clients use `GET /js/course-people`.
  if (!v2) api.get("/js/missing-numbers", js, async () => {
    const courses = (await db.query(`${select()} WHERE NOT c.archived`)).rows as Course[];
    const ids = new Set<string>();
    for (const c of courses) for (const m of await courseMembers(db, c, c.from, c.to)) if (!m.jsNumber) ids.add(m.personId);
    return { personIds: [...ids] };
  });

  // A J+S coach without an admin role sets numbers inline in the course table.
  api.put("/js/people/:id/number", { ...js, schema: { body: { type: "object", additionalProperties: false, required: ["jsNumber"], properties: { jsNumber: { type: ["string", "null"], pattern: "^\\d{4,10}$" }, ...(v2 && { jsNumberCt: ctProp, jsNumberBidx: bidxProp }) } } } }, async (req) => {
    const id = (req.params as { id: string }).id;
    const b = req.body as { jsNumber: string | null; jsNumberCt?: Buffer; jsNumberBidx?: Buffer };
    const jsNumber = b.jsNumber;
    return tx(db, async (c) => {
      await sealedPerson(c, b);
      const cur = (await c.query("SELECT js_number AS js FROM person WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!cur) throw new HttpError(404, "not_found");
      await c.query("UPDATE person SET js_number = $2, js_number_ct = COALESCE($3, js_number_ct), js_number_bidx = COALESCE($4, js_number_bidx) WHERE id = $1", [id, jsNumber, b.jsNumberCt ?? null, b.jsNumberBidx ?? null]).catch((e) => { throw jsTaken(e); });
      if (cur.js !== jsNumber) await audit(c, req.user!, "people", "person.update", `Person geändert: J+S-Nummer`, { personId: id });
      return { personId: id, jsNumber, ...(v2 && { jsNumberCt: (await c.query("SELECT b64u(js_number_ct) AS ct FROM person WHERE id = $1", [id])).rows[0].ct }) };
    });
  });
}
