import { zurichToday } from "./clock.js";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { isV2 } from "./codes.js";
import { isV2Api } from "./edge.js";
import { HttpError } from "./errors.js";
import { covers } from "./jsScope.js";
import { LEADER_ROLES } from "./people.js";
import { getSeason } from "./season.js";
import { checkCt, ctProp, idTaken, sealedBody } from "./sealed.js";

const uuid = { type: "string", format: "uuid" };
const date = { type: "string", format: "date" };
const ids = { type: "array", items: uuid };
const dayParams = { type: "object", properties: { date } };

/** Any attendance row of group `g` in session `x` (SQL expressions; `x` null: the rows of the day) on date `d`. */
const ROWS = (d: string, g: string, x: string) => ["attendance_group", "attendance", "attendance_leader"].map((t) => `EXISTS (SELECT 1 FROM ${t} r WHERE r.date = ${d} AND r.group_id = ${g} AND r.session_id IS NOT DISTINCT FROM ${x})`).join(" OR ");
/** v1 session per group and date in `lo`..`hi` (SQL expressions): the earliest planned group session with any attendance row, else the earliest planned one (ADR 0015 decision 6). With `perSession`: every planned group session. */
export const V1 = (lo: string, hi: string, perSession = false) => `SELECT ${perSession ? "" : "DISTINCT ON (x.date, gs.group_id)"} x.date, gs.group_id, gs.id AS gsid, x.id AS session_id, x.start_time, x.end_time
  FROM group_session gs JOIN session x ON x.id = gs.session_id
  WHERE x.date BETWEEN ${lo} AND ${hi} AND x.status = 'planned' AND gs.status = 'planned'
  ${perSession ? "" : `ORDER BY x.date, gs.group_id, (${ROWS("x.date", "gs.group_id", "x.id")}) DESC, x.start_time`}`;
const PLANNED = V1("$1", "$1");

/** Durations (minutes) a day may carry, by kind: Training and Lagertag (camp day) none, Trainingstag (training day) required, Wettkampf (competition) optional from the BASPO (Federal Office of Sport) list. */
const DURATIONS: Record<string, number[]> = { Training: [], Lagertag: [], Trainingstag: [240, 300], Wettkampf: [60, 75, 90, 120, 150, 180, 210, 240, 270, 300] };
/** «nicht erfasst» (not recorded) as shown and exported: `skipped` is set and nobody is present. Names beat the flag, so a save from the previous release cannot leave a group both skipped and with names. `ag` is the alias of attendance_group. */
export const SKIPPED = (ag = "ag") => `(${ag}.skipped AND NOT EXISTS (SELECT 1 FROM attendance sk WHERE sk.date = ${ag}.date AND sk.group_id = ${ag}.group_id AND sk.session_id IS NOT DISTINCT FROM ${ag}.session_id))`;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "de");

/** The day: per group by its v1 session, or with `per` one entry per planned group session (and a group's rows of the day, or a cancelled session's rows). */
async function loadDay(q: Q, d: string, meId: string, per: boolean) {
  const header = (await q.query('SELECT kind, duration_min AS "durationMin" FROM attendance_day WHERE date = $1', [d])).rows[0];
  const drivers = (await q.query("SELECT p.id, p.name FROM attendance_driver v JOIN person p ON p.id = v.person_id WHERE v.date = $1", [d])).rows.sort(byName);
  const partOf = "EXISTS (SELECT 1 FROM participation x JOIN person p ON p.id = x.person_id WHERE x.person_id = $2 AND x.group_id = g.id AND 'participant' = ANY(p.roles))";
  const cols = `g.id, g.name, g.level, g.color, t.id AS tid, t.name AS tname, pl.session_id AS sid, to_char(pl.start_time, 'HH24:MI') AS "startTime", to_char(pl.end_time, 'HH24:MI') AS "endTime",`;
  const tail = `ag.recorded_at AS "recordedAt", ${isV2() ? `ag.id AS "rowId", b64u(ag.present_ct) AS "presentCt", COALESCE(ag.present_count, 0) AS "presentCount", ` : ""}COALESCE(ag.empty, false) AS empty, COALESCE(${SKIPPED()}, false) AS skipped, r.id AS rid, r.name AS rname, pl.gsid`;
  const join = `LEFT JOIN LATERAL (SELECT * FROM attendance_group x WHERE x.date = $1 AND x.group_id = g.id AND (:match) ORDER BY x.recorded_at DESC NULLS LAST LIMIT 1) ag ON true LEFT JOIN person r ON r.id = ag.recorded_by`;
  const groups = (await q.query(per
    // One entry per planned group session; a cancelled one only with rows, and a group's day entry when nothing is planned that date or the group has day rows. `ro`: a save may not name it.
    ? `WITH planned AS (${V1("$1", "$1", true)}),
       mine AS (SELECT s.group_session_id AS gsid FROM coach_slot s JOIN planned pl ON pl.gsid = s.group_session_id WHERE s.person_id = $2),
       e AS (
         SELECT pl.group_id, pl.session_id, pl.gsid, pl.start_time, pl.end_time, false AS ro FROM planned pl
         UNION ALL SELECT gs.group_id, x.id, gs.id, x.start_time, x.end_time, true FROM group_session gs JOIN session x ON x.id = gs.session_id
           WHERE x.date = $1 AND (x.status <> 'planned' OR gs.status <> 'planned') AND (${ROWS("x.date", "gs.group_id", "x.id")})
         UNION ALL SELECT g.id, NULL, NULL, NULL, NULL, EXISTS (SELECT 1 FROM planned pl WHERE pl.group_id = g.id) FROM training_group g
           WHERE NOT EXISTS (SELECT 1 FROM planned) OR (${ROWS("$1", "g.id", "NULL")}))
       SELECT ${cols}
         CASE WHEN pl.gsid IS NOT NULL AND EXISTS (SELECT 1 FROM mine) THEN pl.gsid IN (SELECT gsid FROM mine) ELSE ${partOf} END AS mine,
         ${tail}, pl.ro
       FROM training_group g JOIN training t ON t.id = g.training_id JOIN e pl ON pl.group_id = g.id ${join.replace(":match", "x.session_id IS NOT DISTINCT FROM pl.session_id")}
       WHERE NOT g.archived
       ORDER BY mine DESC, pl.start_time NULLS LAST, t.pos, g.pos`
    : `WITH planned AS (${PLANNED}),
       mine AS (SELECT DISTINCT pl.group_id FROM coach_slot s JOIN planned pl ON pl.gsid = s.group_session_id WHERE s.person_id = $2)
       SELECT ${cols}
         CASE WHEN EXISTS (SELECT 1 FROM mine) THEN g.id IN (SELECT group_id FROM mine) ELSE ${partOf} END AS mine,
         ${tail}, false AS ro
       FROM training_group g JOIN training t ON t.id = g.training_id
       LEFT JOIN planned pl ON pl.group_id = g.id ${join.replace(":match", "pl.session_id IS NULL OR x.session_id = pl.session_id")}
       WHERE NOT g.archived AND (pl.group_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM planned))
       ORDER BY mine DESC, pl.start_time NULLS LAST, t.pos, g.pos`,
    [d, meId],
  )).rows;
  // Leitung per group: the saved list, else the plan's filled coach slots; open slots are only counted.
  const saved = (await q.query("SELECT l.group_id AS gid, l.session_id AS sid, p.id, p.name, l.function, l.id AS rid, b64u(l.function_ct) AS fct FROM attendance_leader l JOIN person p ON p.id = l.person_id WHERE l.date = $1", [d])).rows;
  const slots = (await q.query(`SELECT s.group_session_id AS gsid, p.id, p.name, p.coach_function AS function, to_char(s.until_time, 'HH24:MI') AS until FROM coach_slot s LEFT JOIN person p ON p.id = s.person_id WHERE s.group_session_id = ANY($1)`, [groups.map((g) => g.gsid).filter(Boolean)])).rows;
  // Each entry's J+S course functions, the source a save copies a leader's function from; the first course by id wins per person.
  const cfRows = isV2() ? (await q.query(
    `SELECT jx.id AS sid, f.person_id AS pid, f.id AS rid, f.function, b64u(f.function_ct) AS fct FROM session jx JOIN js_course jc ON NOT jc.archived AND ${covers("jx", "jc")} JOIN js_course_function f ON f.course_id = jc.id WHERE jx.id = ANY($1) ORDER BY jc.id`,
    [groups.map((g) => g.sid).filter(Boolean)],
  )).rows : [];
  const courseFns = (sid: string | null) => cfRows.filter((r, i) => r.sid === sid && cfRows.findIndex((o) => o.sid === sid && o.pid === r.pid) === i);
  // A person is listed in their active home group, and (greyed) also where their row is when that differs from home or home is archived.
  const people = (await q.query(
    `SELECT p.id, p.name, x.group_id AS home FROM person p JOIN participation x ON x.person_id = p.id WHERE NOT p.participant_archived AND 'participant' = ANY(p.roles)`,
  )).rows;
  // Planned absences (ADR 0029) are shown beside a member and never counted or saved.
  const planned = isV2() ? new Map((await q.query("SELECT person_id, kind FROM participant_absence WHERE date = $1", [d])).rows.map((r) => [r.person_id as string, r.kind as string])) : new Map<string, string>();
  const rows = (await q.query("SELECT a.person_id AS id, p.name, a.group_id AS gid, a.session_id AS sid FROM attendance a JOIN person p ON p.id = a.person_id WHERE a.date = $1", [d])).rows;
  const log = (await q.query(
    `SELECT l.at, p.id AS pid, p.name AS pname, g.id AS gid, g.name AS gname, l.detail FROM attendance_log l JOIN person p ON p.id = l.person_id LEFT JOIN training_group g ON g.id = l.group_id WHERE l.date = $1 ORDER BY l.at DESC, l.id`,
    [d],
  )).rows;
  const detailIds = [...new Set(log.flatMap((l) => [...(l.detail?.leaders ?? []), ...(l.detail?.drivers ?? []), ...(l.detail?.actingPersonId ? [l.detail.actingPersonId] : [])] as string[]))];
  const detailNames = new Map((await q.query("SELECT id, name FROM person WHERE id = ANY($1)", [detailIds])).rows.map((r) => [r.id, r.name as string]));
  const named = (ids: string[] | undefined) => (ids ?? []).flatMap((i) => detailNames.get(i) ?? []).sort((a, b) => a.localeCompare(b, "de"));
  return {
    date: d,
    kind: header?.kind ?? "Training",
    durationMin: header?.durationMin ?? null,
    recorded: groups.some((g) => g.recordedAt),
    drivers,
    groups: groups.map((g) => {
      const members: { id: string; name: string; present: boolean; moved?: boolean }[] = [];
      // v1 shows the rows of the group's v1 session (all rows of the group when it has no planned session); per session, those of the entry.
      const ofEntry = (sid: string | null) => (per ? sid === g.sid : !g.sid || sid === g.sid);
      const here = new Set(rows.filter((r) => r.gid === g.id && ofEntry(r.sid)).map((r) => r.id as string));
      for (const p of people) if (p.home === g.id) members.push({ id: p.id, name: p.name, present: here.has(p.id) });
      for (const r of rows) if (here.has(r.id) && r.gid === g.id && !members.some((m) => m.id === r.id)) members.push({ id: r.id, name: r.name, present: true, moved: true });
      const own = saved.filter((l) => l.gid === g.id && ofEntry(l.sid));
      const plan = own.length || g.ro ? [] : slots.filter((s) => s.gsid === g.gsid);
      const cf = courseFns(g.sid ?? null);
      const leaders = (own.length ? own : plan.filter((s) => s.id)).map((l) => ({ id: l.id, name: l.name, function: (!own.length && cf.find((r) => r.pid === l.id)?.function) || l.function, until: slots.find((s) => s.gsid === g.gsid && s.id === l.id)?.until ?? null, ...(isV2() && { rowId: l.rid ?? null, functionCt: l.fct ?? null }) })).sort(byName);
      return {
        group: { id: g.id, name: g.name, level: g.level, ...(isV2() && { color: g.color }), training: { id: g.tid, name: g.tname } },
        ...(isV2() && { sessionId: g.sid ?? null, readOnly: g.ro }), startTime: g.startTime, endTime: g.endTime, mine: g.mine,
        recordedBy: g.rid ? { id: g.rid, name: g.rname } : null, recordedAt: g.recordedAt, ...(isV2() && { rowId: g.rowId ?? null, presentCt: g.presentCt ?? null, presentCount: g.presentCount }), empty: g.empty, ...(isV2() && { skipped: g.skipped }),
        leaders, ...(isV2() && { courseFunctions: cf.map((r) => ({ personId: r.pid, rowId: r.rid, function: r.function, functionCt: r.fct })) }), leadersPrefilled: !own.length && leaders.length > 0, openSlots: plan.filter((s) => !s.id).length,
        members: members.sort(byName).map((m) => (planned.has(m.id) ? { ...m, absence: planned.get(m.id) } : m)),
      };
    }),
    log: log.map((l) => {
      const e = l.detail;
      const leaders = e.leaders && named(e.leaders), drove = e.drivers && named(e.drivers);
      // shortcut: the German line only serves apps that do not know `present` yet, drop it with the contract release.
      const who = e.actingPersonId ? `${l.pname} als ${detailNames.get(e.actingPersonId) ?? "?"}` : l.pname;
      const what = drove ? `Fahrt: ${drove.join(", ") || "niemand"}` : `${l.gname}: ${[
        e.present > 0 && `${e.present} anwesend`, e.empty && "Kein Training / niemand da", e.skipped && "nicht erfasst", e.present === 0 && !e.empty && !e.skipped && "Erfassung aufgehoben",
        leaders && (leaders.length ? `Leitung ${leaders.join(", ")}` : "Leitung entfernt"),
      ].filter(Boolean).join(", ")}`;
      return {
        at: l.at, by: { id: l.pid, name: l.pname }, group: l.gid ? { id: l.gid, name: l.gname } : null, text: `${who} · ${what}`,
        entryKind: drove ? "drivers" : "group", added: [], removed: [], empty: !!e.empty, ...(isV2() && { skipped: !!e.skipped }),
        ...(leaders && { leaders }), ...(drove && { drivers: drove }),
        ...(isV2() && { ...(e.actingPersonId && { actingPersonId: e.actingPersonId }), ...(e.present !== undefined && { present: e.present }), ...(e.leaders && { leaderIds: e.leaders }), ...(e.drivers && { driverIds: e.drivers }) }),
      };
    }),
  };
}

export function attendanceRoutes(api: FastifyInstance, db: Db) {
  const coach = { preValidation: auth(db, "coach") };
  // v2 only: attendance per session instead of per group (ADR 0015 decision 6). A string enum, as `catchUp`: query values stay strings.
  const perQuery = isV2Api(api) ? { perSession: { type: "string", enum: ["true", "false"] } } : {};
  const perOf = (req: { query: unknown }) => isV2Api(api) && (req.query as { perSession?: string }).perSession === "true";

  api.get("/attendance", { ...coach, schema: { querystring: { type: "object", required: ["date"], properties: { date, ...perQuery } } } }, async (req) =>
    loadDay(db, (req.query as { date: string }).date, req.user!.id, perOf(req)));

  api.get("/attendance/calendar", { ...coach, schema: { querystring: { type: "object", required: ["from", "to"], properties: { from: date, to: date, ...perQuery } } } }, async (req) => {
    const { from, to } = req.query as { from: string; to: string };
    const per = perOf(req);
    if ((await db.query("SELECT $2::date - $1::date AS n", [from, to])).rows[0].n > 61 || from > to) throw new HttpError(400, "validation");
    const rows = (await db.query(
      `WITH v AS (${V1("$1", "$2", per)}),
       p AS (
         SELECT v.date, count(*)::int AS planned,
           count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = v.date AND ag.group_id = v.group_id AND ag.session_id = v.session_id))::int AS open
         FROM v JOIN training_group g ON g.id = v.group_id
         WHERE NOT g.archived GROUP BY v.date),
       m AS (
         SELECT v.date, count(*)::int AS open_mine
         FROM v JOIN training_group g ON g.id = v.group_id
         WHERE NOT g.archived
           AND NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = v.date AND ag.group_id = v.group_id AND ag.session_id = v.session_id)
           AND (EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = v.gsid AND s.person_id = $3)
             OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = v.date AND l.group_id = v.group_id AND l.session_id = v.session_id AND l.person_id = $3)) GROUP BY v.date),
       pm AS (
         SELECT v.date, count(*)::int AS planned_mine
         FROM v JOIN training_group g ON g.id = v.group_id
         WHERE NOT g.archived
           AND (EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = v.gsid AND s.person_id = $3)
             OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = v.date AND l.group_id = v.group_id AND l.session_id = v.session_id AND l.person_id = $3)) GROUP BY v.date),
       r AS (
         SELECT ag.date, ${per ? "count(*)" : "count(DISTINCT ag.group_id)"}::int AS recorded FROM attendance_group ag JOIN training_group g ON g.id = ag.group_id ${per ? "" : "LEFT JOIN v ON v.date = ag.date AND v.group_id = ag.group_id"}
         WHERE ag.date BETWEEN $1 AND $2 AND NOT g.archived ${per ? "" : "AND (v.session_id IS NULL OR v.session_id = ag.session_id)"} GROUP BY ag.date)
       SELECT to_char(COALESCE(p.date, r.date), 'YYYY-MM-DD') AS date, COALESCE(p.planned, 0) AS planned, COALESCE(p.open, 0) AS open, COALESCE(r.recorded, 0) AS recorded, COALESCE(m.open_mine, 0) AS "openMine", COALESCE(pm.planned_mine, 0) AS "plannedMine"
       FROM p FULL JOIN r ON r.date = p.date LEFT JOIN m ON m.date = COALESCE(p.date, r.date) LEFT JOIN pm ON pm.date = COALESCE(p.date, r.date) ORDER BY 1`, [from, to, req.user!.id])).rows;
    return { days: rows };
  });

  api.put("/attendance/:date", {
    ...coach,
    schema: { params: dayParams, ...(isV2Api(api) && { querystring: { type: "object", properties: perQuery } }), body: { type: "object", additionalProperties: false, required: isV2Api(api) ? ["groups"] : ["kind", "durationMin", "drivers", "groups"], properties: {
      kind: { type: "string", enum: ["Training", "Wettkampf", "Trainingstag", "Lagertag"] }, durationMin: { type: ["integer", "null"] }, drivers: ids,
      groups: { type: "array", items: { type: "object", additionalProperties: false, required: ["groupId", "added", "removed"], properties: { groupId: uuid, added: ids, removed: ids, leaders: ids, empty: { type: "boolean" }, ...(isV2Api(api) && { skipped: { type: "boolean" }, sessionId: { type: ["string", "null"], format: "uuid" }, rowId: uuid, presentCt: ctProp, presentCount: { type: "integer", minimum: 0 }, recordedAt: { type: ["string", "null"], format: "date-time" }, leaderFunctions: { type: "array", items: { type: "object", additionalProperties: false, required: ["personId", "rowId", "functionCt"], properties: { personId: uuid, rowId: uuid, functionCt: ctProp } } } }) } } },
    } } },
  }, async (req) => {
    const d = (req.params as { date: string }).date;
    const b = req.body as { kind?: string; durationMin?: number | null; drivers?: string[]; groups: { groupId: string; sessionId?: string | null; added: string[]; removed: string[]; leaders?: string[]; empty?: boolean; skipped?: boolean; rowId?: string; presentCt?: any; presentCount?: number; recordedAt?: string | null; leaderFunctions?: { personId: string; rowId: string; functionCt: any }[] }[] };
    const me = req.user!;
    const by = me.actor?.id ?? me.id; // The actor records the day; while acting, `me` is the person acted for (ADR 0025).
    const acting = me.actor && { actingPersonId: me.id };
    const per = perOf(req);
    return tx(db, async (c) => {
      if (d > zurichToday()) throw new HttpError(400, "validation");
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`attendance:${d}`]); // Concurrent saves of one date run one after the other, so their deltas merge.
      const uniq = (a: string[]) => [...new Set(a)];
      // A field the body leaves out keeps the day's saved value, so a stale screen cannot undo another coach's (v2; v1 sends all three).
      const cur = (await c.query('SELECT kind, duration_min AS "durationMin" FROM attendance_day WHERE date = $1', [d])).rows[0] ?? { kind: "Training", durationMin: null };
      const drove = (await c.query("SELECT person_id FROM attendance_driver WHERE date = $1", [d])).rows.map((r) => r.person_id as string);
      const kind: string = b.kind ?? cur.kind;
      // With `kind`, an absent `durationMin` means none: installed v2 apps omit the key instead of sending null.
      const durationMin: number | null = b.durationMin !== undefined ? b.durationMin : b.kind === undefined ? cur.durationMin : null;
      if ((b.kind !== undefined || b.durationMin !== undefined) && (durationMin === null ? kind === "Trainingstag" : !DURATIONS[kind].includes(durationMin))) throw new HttpError(400, "validation");
      const drivers = b.drivers && uniq(b.drivers);
      // Saved drivers block a change away from Wettkampf until the client clears them with `drivers: []`.
      // Trips without a `kind` come from a screen that showed «Wettkampf»; if the day is something else now, somebody else moved it.
      if (drivers?.length && b.kind === undefined && kind !== "Wettkampf") throw new HttpError(409, "list_stale");
      if ((drivers ?? (b.kind === undefined ? [] : drove)).length && kind !== "Wettkampf") throw new HttpError(400, "validation");
      const leaderIds = uniq(b.groups.flatMap((g) => g.leaders ?? []));
      const groupIds = uniq(b.groups.map((g) => g.groupId));
      const adds = uniq(b.groups.flatMap((g) => g.added));
      const everyone = uniq([...adds, ...b.groups.flatMap((g) => g.removed)]);
      const count = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].n as number;
      if (await count("SELECT count(*)::int AS n FROM training_group WHERE id = ANY($1)", [groupIds]) !== groupIds.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(*)::int AS n FROM person WHERE id = ANY($1)", [everyone]) !== everyone.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(DISTINCT p.id)::int AS n FROM person p JOIN participation x ON x.person_id = p.id WHERE p.id = ANY($1) AND 'participant' = ANY(p.roles) AND NOT p.participant_archived", [adds]) !== adds.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(*)::int AS n FROM person WHERE id = ANY($1) AND roles && $2", [leaderIds, LEADER_ROLES]) !== leaderIds.length) throw new HttpError(400, "validation");

      // Sealed lists: the envelope check, and the entry's stored row as the client read it (`rowId`, `recordedAt`), before anything is written.
      // `presentCount: 0` without a list says the entry is not recorded any more; `stored` are those with a row to drop.
      const clears = (g: (typeof b.groups)[number]) => g.presentCt === undefined && g.presentCount === 0;
      const stored = new Set<(typeof b.groups)[number]>();
      for (const g of b.groups) {
        const listed = g.presentCt !== undefined || clears(g);
        if (listed !== (g.presentCount !== undefined) || (listed && !g.rowId) || (clears(g) && (g.empty || g.skipped)) || (g.leaderFunctions && !g.leaders)) throw new HttpError(400, "validation");
        if (g.leaderFunctions && (new Set(g.leaderFunctions.map((f) => f.personId)).size !== g.leaderFunctions.length || g.leaderFunctions.some((f) => !g.leaders!.includes(f.personId)))) throw new HttpError(400, "validation");
        if (!listed) continue;
        if (g.presentCt !== undefined) g.presentCt = await checkCt(c, "attendance_group.present", g.presentCt);
        const sid0 = per ? g.sessionId ?? null : null;
        const row = (await c.query(per ? "SELECT id, recorded_at FROM attendance_group WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE" : "SELECT id, recorded_at FROM attendance_group WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM (SELECT session_id FROM (" + PLANNED + ") v WHERE v.group_id = $2) FOR UPDATE", per ? [d, g.groupId, sid0] : [d, g.groupId])).rows[0];
        const at = g.recordedAt ? new Date(g.recordedAt).getTime() : null;
        if (row ? row.id !== g.rowId || row.recorded_at?.getTime() !== at : at !== null) throw new HttpError(409, "list_stale");
        if (row && clears(g)) stored.add(g);
      }
      // A v1 save writes to the group's v1 session, or to the day rows (null) when it has none; per session, an entry names its session, or the day rows of a group with no planned session.
      const v1 = new Map((await c.query(`SELECT group_id, session_id FROM (${PLANNED}) v`, [d])).rows.map((r) => [r.group_id as string, r.session_id as string]));
      if (per) {
        const planned = new Set((await c.query(`SELECT group_id, session_id FROM (${V1("$1", "$1", true)}) v`, [d])).rows.map((r) => `${r.group_id}|${r.session_id}`));
        const seen = new Set<string>();
        for (const g of b.groups) {
          const k = `${g.groupId}|${g.sessionId ?? ""}`;
          if (seen.has(k) || (g.sessionId ? !planned.has(k) : v1.has(g.groupId))) throw new HttpError(400, "validation");
          seen.add(k);
        }
      } else if (b.groups.some((g) => g.sessionId != null)) throw new HttpError(400, "validation"); // An absent `sessionId` reads as null.
      const sid = (g: { groupId: string; sessionId?: string | null }) => (per ? g.sessionId ?? null : v1.get(g.groupId) ?? null);
      // `K` names a recorded row (group and session) and remembers its parts for the loop below.
      const tgt = new Map<string, { gid: string; sid: string | null }>();
      const K = (g: string, s: string | null) => { const k = `${g}|${s ?? ""}`; tgt.set(k, { gid: g, sid: s }); return k; };
      // Entries whose attendance this save changes, and those among them that gained or lost a person.
      const changed = new Set<string>(), moved = new Set<string>();
      const track = (k: string) => { changed.add(k); moved.add(k); };
      const here = (g: { groupId: string; sessionId?: string | null }) => count("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid", [d, g.groupId, sid(g)]);

      // Removes come first, so a move (a remove and an add) logs both sides plainly.
      for (const g of b.groups) for (const p of uniq(g.removed))
        if ((await c.query("DELETE FROM attendance WHERE date = $1 AND person_id = $2 AND group_id = $3 AND session_id IS NOT DISTINCT FROM $4::uuid", [d, p, g.groupId, sid(g)])).rowCount) track(K(g.groupId, sid(g)));
      for (const g of b.groups) for (const p of uniq(g.added)) {
        const s = sid(g);
        if ((await c.query("SELECT 1 FROM attendance WHERE date = $1 AND person_id = $2 AND group_id = $3 AND session_id IS NOT DISTINCT FROM $4::uuid", [d, p, g.groupId, s])).rowCount) continue;
        // Move rule: rows of the date that overlap this session in time lose the person; touching sessions and cancelled ones stay.
        // Adding a day row removes the person from every planned session of the date; adding to a session removes their day rows.
        const old = (await c.query(
          `SELECT a.group_id AS gid, a.session_id AS sid FROM attendance a
           LEFT JOIN session x ON x.id = a.session_id LEFT JOIN group_session gs ON gs.session_id = a.session_id AND gs.group_id = a.group_id LEFT JOIN session t ON t.id = $4::uuid
           WHERE a.date = $1 AND a.person_id = $2 AND NOT (a.group_id = $3 AND a.session_id IS NOT DISTINCT FROM $4::uuid)
             AND (a.session_id IS NULL OR a.session_id = $4::uuid OR (x.status = 'planned' AND gs.status = 'planned' AND ($4::uuid IS NULL OR (x.start_time < t.end_time AND x.end_time > t.start_time))))`,
          [d, p, g.groupId, s],
        )).rows as { gid: string; sid: string | null }[];
        for (const o of old) {
          await c.query("DELETE FROM attendance WHERE date = $1 AND person_id = $2 AND group_id = $3 AND session_id IS NOT DISTINCT FROM $4::uuid", [d, p, o.gid, o.sid]);
          track(K(o.gid, o.sid));
        }
        await c.query("INSERT INTO attendance (date, session_id, person_id, group_id) VALUES ($1, $2, $3, $4)", [d, s, p, g.groupId]);
        track(K(g.groupId, sid(g)));
      }
      // «Kein Training / niemand da» (no training, nobody there): nobody may be present in the group afterwards.
      const flagged = async (flag: "empty" | "skipped") => new Set((await c.query(`SELECT group_id, session_id FROM attendance_group WHERE date = $1 AND ${flag}`, [d])).rows.map((r) => K(r.group_id, r.session_id)));
      const wasEmpty = await flagged("empty");
      const nowEmpty = new Set(b.groups.filter((g) => g.empty).map((g) => K(g.groupId, sid(g))));
      for (const g of b.groups) if (g.empty && await here(g)) throw new HttpError(400, "validation");
      for (const k of nowEmpty) if (!wasEmpty.has(k)) changed.add(k);

      for (const g of b.groups) if (clears(g) && await here(g)) throw new HttpError(400, "validation");
      for (const g of stored) changed.add(K(g.groupId, sid(g)));

      // «Nicht erfasst» (not recorded): the flag as stored, and what this save makes of it. Adding names, or sending `empty: true` or `skipped: false`, clears it. Emptying the group makes it open again. Anything else leaves it, and groups outside the save are not touched.
      const wasSkipped = await flagged("skipped");
      if (b.groups.some((g) => g.skipped && g.empty)) throw new HttpError(400, "validation");
      const nowSkipped = new Set(b.groups.filter((g) => g.skipped ?? (!g.empty && !clears(g) && !moved.has(K(g.groupId, sid(g))) && wasSkipped.has(K(g.groupId, sid(g))))).map((g) => K(g.groupId, sid(g))));
      for (const g of b.groups) if (g.skipped && await here(g)) throw new HttpError(400, "validation");
      for (const g of b.groups) if (g.skipped !== undefined && wasSkipped.has(K(g.groupId, sid(g))) !== nowSkipped.has(K(g.groupId, sid(g)))) changed.add(K(g.groupId, sid(g)));

      // Leitung per group: a sent list replaces the group's saved one; a person already saved keeps their stored function, the snapshot of the day they were saved. A new one gets their function in the active course covering the session, else their own.
      const leaderLog = new Map<string, string[]>();
      for (const g of b.groups) {
        if (!g.leaders) continue;
        const want = uniq(g.leaders), s = sid(g);
        const haveRows = (await c.query("SELECT person_id, id FROM attendance_leader WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid", [d, g.groupId, s])).rows;
        const have = haveRows.map((r) => r.person_id as string);
        const gone = have.filter((p) => !want.includes(p)), fresh = want.filter((p) => !have.includes(p));
        // `leaderFunctions`: a kept row is named by its stored id (else 409 `list_stale`), a new one gets the client's id; the sealed function goes next to the function the row has.
        const fns = new Map<string, { rowId: string; functionCt: Buffer }>();
        for (const f of g.leaderFunctions ?? []) {
          const kept = haveRows.find((r) => r.person_id === f.personId);
          if (kept && kept.id !== f.rowId) throw new HttpError(409, "list_stale");
          fns.set(f.personId, { rowId: f.rowId, functionCt: await checkCt(c, "attendance_leader.function", f.functionCt) });
        }
        if (!gone.length && !fresh.length && !fns.size) continue;
        await c.query("DELETE FROM attendance_leader WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $4::uuid AND person_id = ANY($3)", [d, g.groupId, gone, s]);
        const ids = Object.fromEntries(fresh.flatMap((p) => (fns.has(p) ? [[p, fns.get(p)!.rowId]] : [])));
        if (fresh.length) await idTaken(() => c.query(
          `INSERT INTO attendance_leader (id, date, session_id, group_id, person_id, function) SELECT COALESCE(($5::jsonb ->> p.id::text)::uuid, gen_random_uuid()), $1, $2, $3, p.id, COALESCE(
             (SELECT f.function FROM js_course_function f JOIN js_course jc ON jc.id = f.course_id JOIN session jx ON jx.id = $2 WHERE f.person_id = p.id AND NOT jc.archived AND ${covers("jx", "jc")} ORDER BY jc.id LIMIT 1), p.coach_function)
           FROM person p WHERE p.id = ANY($4)`, [d, s, g.groupId, fresh, ids]));
        for (const [p, f] of fns) if (!(await c.query("UPDATE attendance_leader SET function_ct = $5 WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid AND person_id = $4 AND id = $6 AND function IS NOT NULL", [d, g.groupId, s, p, f.functionCt, f.rowId])).rowCount) throw new HttpError(400, "validation"); // A function sealed for a row without one.
        if (!gone.length && !fresh.length) continue;
        leaderLog.set(K(g.groupId, sid(g)), want);
      }
      // Sealed lists: the count the client sent is the rows' count after this save; an entry whose rows did not change only gets its list stored (the row must exist, 400 otherwise).
      const entryOf = new Map(b.groups.map((g) => [K(g.groupId, sid(g)), g]));
      for (const [k, g] of entryOf) {
        if (g.presentCt === undefined) continue;
        if (g.presentCount !== await here(g)) throw new HttpError(400, "validation");
        if (!changed.has(k) && !(await c.query("UPDATE attendance_group SET present_ct = $4 WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid", [d, g.groupId, sid(g), g.presentCt])).rowCount) throw new HttpError(400, "validation");
      }
      for (const k of new Set([...changed, ...leaderLog.keys()])) {
        const { gid: g, sid: s } = tgt.get(k)!;
        const lead = leaderLog.get(k);
        // A group left with nobody and not marked «Kein Training» or «nicht erfasst» is not recorded. A Leitung lives in attendance_leader, so it stays.
        const present = changed.has(k) ? await count("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid", [d, g, s]) : undefined;
        if (present === 0 && !nowEmpty.has(k) && !nowSkipped.has(k)) {
          if (entryOf.get(k)?.presentCt) throw new HttpError(400, "validation"); // A list for a group that ends up not recorded.
          await c.query("DELETE FROM attendance_group WHERE date = $1 AND group_id = $2 AND session_id IS NOT DISTINCT FROM $3::uuid", [d, g, s]);
        }
        else if (changed.has(k)) {
          // `present_count` is set by the INSERT trigger and follows the rows (the AFTER trigger on `attendance` clears `present_ct` when they change); a sent `presentCt` is stored after them.
          const ct = entryOf.get(k)?.presentCt ?? null;
          await idTaken(() => c.query("INSERT INTO attendance_group (id, date, session_id, group_id, recorded_by, recorded_at, empty, skipped, present_ct) VALUES (COALESCE($7::uuid, gen_random_uuid()), $1, $2, $3, $4, now(), $5, $6, $8) ON CONFLICT (club_id, date, session_id, group_id) DO UPDATE SET recorded_by = EXCLUDED.recorded_by, recorded_at = EXCLUDED.recorded_at, empty = EXCLUDED.empty, skipped = EXCLUDED.skipped, present_ct = COALESCE(EXCLUDED.present_ct, attendance_group.present_ct), present_count = EXCLUDED.present_count", [d, s, g, by, nowEmpty.has(k), nowSkipped.has(k), entryOf.get(k)?.rowId ?? null, ct]));
        }
        await c.query("INSERT INTO attendance_log (date, person_id, group_id, detail) VALUES ($1, $2, $3, $4)", [d, by, g, { ...acting, ...(present !== undefined && { present }), empty: nowEmpty.has(k), skipped: nowSkipped.has(k), ...(lead && { leaders: lead }) }]);
      }

      // Fahrt (a trip with a driver): only people who lead a group that day; a sent list is written as a whole, so the last write wins.
      // Leaders are the saved ones plus the plan's filled slots of groups with no saved Leitung, as the day shows them prefilled.
      const lead = new Set((await c.query(
        `SELECT person_id FROM attendance_leader WHERE date = $1
         UNION SELECT s.person_id FROM coach_slot s JOIN (${V1("$1", "$1", per)}) pl ON pl.gsid = s.group_session_id
           WHERE s.person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = $1 AND l.group_id = pl.group_id AND l.session_id = pl.session_id)`, [d])).rows.map((r) => r.person_id as string));
      // Only a new driver must lead: a saved one stays, though the Leitung changed since.
      if (drivers?.some((p) => !drove.includes(p) && !lead.has(p))) throw new HttpError(400, "validation");
      const driversChanged = !!drivers && (drove.length !== drivers.length || drove.some((p) => !drivers.includes(p)));
      if (driversChanged) {
        await c.query("DELETE FROM attendance_driver WHERE date = $1", [d]);
        await c.query("INSERT INTO attendance_driver (date, person_id) SELECT $1, unnest($2::uuid[])", [d, drivers]);
        await c.query("INSERT INTO attendance_log (date, person_id, detail) VALUES ($1, $2, $3)", [d, by, { ...acting, drivers }]);
      }

      // Kind and duration: a sent value wins; written only when they differ from what the day shows now, or when something else changed.
      if (changed.size || leaderLog.size || driversChanged || cur.kind !== kind || cur.durationMin !== durationMin)
        await c.query("INSERT INTO attendance_day (date, kind, duration_min, saved_by, saved_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (club_id, date) DO UPDATE SET kind = EXCLUDED.kind, duration_min = EXCLUDED.duration_min, saved_by = EXCLUDED.saved_by, saved_at = EXCLUDED.saved_at", [d, kind, durationMin, by]);
      return loadDay(c, d, me.id, per);
    });
  });
}

/** Days back that count as a gap, 14 by default. A club setting is not worth a screen yet. */
export const GAP_DAYS = 14;

/** Open attendance gaps: the v1 session of each unarchived group and date (planned, not cancelled), or with `perSession` every planned group session, from `from` (default GAP_DAYS days back) to now, already ended at `now`, with no attendance_group row for it (neither names nor «Kein Training» nor «nicht erfasst»). Newest first. Shared by Tasks and the reminders. */
export async function gaps(q: Q, now: Date, meId: string | null = null, from: string | null = null, opt: { v2?: boolean; perSession?: boolean } = {}) {
  return (await q.query(
    `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich') AS t),
     v AS (${V1("COALESCE($2::date, (SELECT t::date FROM z) - $4::int)", "(SELECT t::date FROM z)", opt.perSession)})
     SELECT to_char(v.date, 'YYYY-MM-DD') AS date, v.session_id AS sid, to_char(v.start_time, 'HH24:MI') AS "startTime", g.id AS gid, g.name AS gname, t.id AS tid, t.name AS tname,
       (COALESCE(EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = v.gsid AND s.person_id = $3::uuid), false) OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = v.date AND l.group_id = g.id AND l.session_id = v.session_id AND l.person_id = $3::uuid)) AS mine
     FROM v JOIN training_group g ON g.id = v.group_id JOIN training t ON t.id = g.training_id, z
     WHERE NOT g.archived AND v.date + v.end_time <= z.t
       AND NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = v.date AND ag.group_id = g.id AND ag.session_id = v.session_id)
     ORDER BY v.date DESC, ${opt.v2 ? "v.start_time, " : ""}t.pos, g.pos`,
    [now.toISOString(), from, meId, GAP_DAYS],
  )).rows.map((r) => ({ date: r.date as string, ...(opt.v2 && { sessionId: r.sid as string, startTime: r.startTime as string }), group: { id: r.gid as string, name: r.gname as string }, training: { id: r.tid as string, name: r.tname as string }, mine: r.mine as boolean }));
}

/** Days before today that the catch-up list never goes past, so a mistyped course date cannot make the query unbounded. */
export const CATCH_UP_MAX_DAYS = 400;

/** Start of the catch-up list: the earliest start of the non-archived J+S (Jugend+Sport) courses whose period contains today, else the start of the current season; never earlier than CATCH_UP_MAX_DAYS before today (Europe/Zurich). */
export async function catchUpStart(q: Q, now: Date) {
  const { startMonth, startDay } = await getSeason(q);
  return (await q.query(
    `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich')::date AS t),
     s AS (SELECT make_date(extract(year FROM z.t)::int, $2::int, $3::int) AS d FROM z)
     SELECT to_char(GREATEST(COALESCE(
       (SELECT min(c.date_from) FROM js_course c WHERE NOT c.archived AND c.date_from <= z.t AND c.date_to >= z.t),
       (SELECT CASE WHEN s.d > z.t THEN (s.d - interval '1 year')::date ELSE s.d END FROM s)), z.t - $4::int), 'YYYY-MM-DD') AS d FROM z`,
    [now.toISOString(), startMonth, startDay, CATCH_UP_MAX_DAYS],
  )).rows[0].d as string;
}
