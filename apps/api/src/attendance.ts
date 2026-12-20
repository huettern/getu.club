import { zurichToday } from "./clock.js";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { isV2 } from "./codes.js";
import { isV2Api } from "./edge.js";
import { HttpError } from "./errors.js";
import { LEADER_ROLES } from "./people.js";
import { getSeason } from "./season.js";

const uuid = { type: "string", format: "uuid" };
const date = { type: "string", format: "date" };
const ids = { type: "array", items: uuid };
const dayParams = { type: "object", properties: { date } };

/** Planned group sessions of a date, one row per group (its earliest session). */
const PLANNED = `SELECT DISTINCT ON (gs.group_id) gs.group_id, gs.id AS gsid, x.id AS session_id, x.start_time, x.end_time FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE x.date = $1 AND x.status = 'planned' AND gs.status = 'planned' ORDER BY gs.group_id, x.start_time`;

/** Durations (minutes) a day may carry, by kind: Training and Lagertag (camp day) none, Trainingstag (training day) required, Wettkampf (competition) optional from the BASPO (Federal Office of Sport) list. */
const DURATIONS: Record<string, number[]> = { Training: [], Lagertag: [], Trainingstag: [240, 300], Wettkampf: [60, 75, 90, 120, 150, 180, 210, 240, 270, 300] };
/** «nicht erfasst» (not recorded) as shown and exported: `skipped` is set and nobody is present. Names beat the flag, so a save from the previous release cannot leave a group both skipped and with names. `ag` is the alias of attendance_group. */
export const SKIPPED = (ag = "ag") => `(${ag}.skipped AND NOT EXISTS (SELECT 1 FROM attendance sk WHERE sk.date = ${ag}.date AND sk.group_id = ${ag}.group_id))`;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "de");

async function loadDay(q: Q, d: string, meId: string) {
  const header = (await q.query('SELECT kind, duration_min AS "durationMin" FROM attendance_day WHERE date = $1', [d])).rows[0];
  const drivers = (await q.query("SELECT p.id, p.name FROM attendance_driver v JOIN person p ON p.id = v.person_id WHERE v.date = $1", [d])).rows.sort(byName);
  const groups = (await q.query(
    `WITH planned AS (${PLANNED}),
     mine AS (SELECT DISTINCT gs.group_id FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE s.person_id = $2 AND x.date = $1 AND x.status = 'planned' AND gs.status = 'planned')
     SELECT g.id, g.name, g.level, g.color, t.id AS tid, t.name AS tname,
       to_char(pl.start_time, 'HH24:MI') AS "startTime", to_char(pl.end_time, 'HH24:MI') AS "endTime",
       CASE WHEN EXISTS (SELECT 1 FROM mine) THEN g.id IN (SELECT group_id FROM mine) ELSE EXISTS (SELECT 1 FROM participation x JOIN person p ON p.id = x.person_id WHERE x.person_id = $2 AND x.group_id = g.id AND 'participant' = ANY(p.roles)) END AS mine,
       ag.recorded_at AS "recordedAt", COALESCE(ag.empty, false) AS empty, COALESCE(${SKIPPED()}, false) AS skipped, r.id AS rid, r.name AS rname, pl.gsid
     FROM training_group g JOIN training t ON t.id = g.training_id
     LEFT JOIN planned pl ON pl.group_id = g.id
     LEFT JOIN attendance_group ag ON ag.date = $1 AND ag.group_id = g.id LEFT JOIN person r ON r.id = ag.recorded_by
     WHERE NOT g.archived AND (pl.group_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM planned))
     ORDER BY mine DESC, pl.start_time NULLS LAST, t.pos, g.pos`,
    [d, meId],
  )).rows;
  // Leitung per group: the saved list, else the plan's filled coach slots; open slots are only counted.
  const saved = (await q.query("SELECT l.group_id AS gid, p.id, p.name, l.function FROM attendance_leader l JOIN person p ON p.id = l.person_id WHERE l.date = $1", [d])).rows;
  const slots = (await q.query(`SELECT s.group_session_id AS gsid, p.id, p.name, p.coach_function AS function, to_char(s.until_time, 'HH24:MI') AS until FROM coach_slot s LEFT JOIN person p ON p.id = s.person_id WHERE s.group_session_id = ANY($1)`, [groups.map((g) => g.gsid).filter(Boolean)])).rows;
  // A person is listed in their active home group, and (greyed) also where their row is when that differs from home or home is archived.
  const people = (await q.query(
    `SELECT p.id, p.name, x.group_id AS home, (x.group_id IS NOT NULL AND NOT p.participant_archived AND 'participant' = ANY(p.roles)) AS active, a.group_id AS at
     FROM person p LEFT JOIN participation x ON x.person_id = p.id LEFT JOIN attendance a ON a.person_id = p.id AND a.date = $1
     WHERE (x.group_id IS NOT NULL AND NOT p.participant_archived AND 'participant' = ANY(p.roles)) OR a.person_id IS NOT NULL`,
    [d],
  )).rows;
  const log = (await q.query(
    `SELECT l.at, p.id AS pid, p.name AS pname, g.id AS gid, g.name AS gname, l.text, l.detail FROM attendance_log l JOIN person p ON p.id = l.person_id LEFT JOIN training_group g ON g.id = l.group_id WHERE l.date = $1 ORDER BY l.at DESC, l.id`,
    [d],
  )).rows;
  const detailIds = [...new Set(log.flatMap((l) => [...(l.detail?.added ?? []), ...(l.detail?.removed ?? []), ...(l.detail?.drivers ?? [])] as string[]))];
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
      for (const p of people) {
        if (p.active && p.home === g.id) members.push({ id: p.id, name: p.name, present: p.at === g.id });
        else if (p.at === g.id) members.push({ id: p.id, name: p.name, present: true, moved: true });
      }
      const own = saved.filter((l) => l.gid === g.id);
      const plan = own.length ? [] : slots.filter((s) => s.gsid === g.gsid);
      const leaders = (own.length ? own : plan.filter((s) => s.id)).map((l) => ({ id: l.id, name: l.name, function: l.function, until: slots.find((s) => s.gsid === g.gsid && s.id === l.id)?.until ?? null })).sort(byName);
      return {
        group: { id: g.id, name: g.name, level: g.level, ...(isV2() && { color: g.color }), training: { id: g.tid, name: g.tname } },
        startTime: g.startTime, endTime: g.endTime, mine: g.mine,
        recordedBy: g.rid ? { id: g.rid, name: g.rname } : null, recordedAt: g.recordedAt, empty: g.empty, ...(isV2() && { skipped: g.skipped }),
        leaders, leadersPrefilled: !own.length && leaders.length > 0, openSlots: plan.filter((s) => !s.id).length,
        members: members.sort(byName),
      };
    }),
    log: log.map((l) => ({ at: l.at, by: { id: l.pid, name: l.pname }, group: l.gid ? { id: l.gid, name: l.gname } : null, text: l.text,
      entryKind: l.detail?.drivers ? "drivers" : "group", added: named(l.detail?.added), removed: named(l.detail?.removed), empty: !!l.detail?.empty, ...(isV2() && { skipped: !!l.detail?.skipped }),
      ...(l.detail?.leaders && { leaders: l.detail.leaders }), ...(l.detail?.drivers && { drivers: named(l.detail.drivers) }) })),
  };
}

export function attendanceRoutes(api: FastifyInstance, db: Db) {
  const coach = { preValidation: auth(db, "coach") };

  api.get("/attendance", { ...coach, schema: { querystring: { type: "object", required: ["date"], properties: { date } } } }, async (req) =>
    loadDay(db, (req.query as { date: string }).date, req.user!.id));

  api.get("/attendance/calendar", { ...coach, schema: { querystring: { type: "object", required: ["from", "to"], properties: { from: date, to: date } } } }, async (req) => {
    const { from, to } = req.query as { from: string; to: string };
    if ((await db.query("SELECT $2::date - $1::date AS n", [from, to])).rows[0].n > 61 || from > to) throw new HttpError(400, "validation");
    const rows = (await db.query(
      `WITH p AS (
         SELECT x.date, count(DISTINCT gs.group_id)::int AS planned,
           count(DISTINCT gs.group_id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = x.date AND ag.group_id = gs.group_id))::int AS open
         FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN training_group g ON g.id = gs.group_id
         WHERE x.date BETWEEN $1 AND $2 AND x.status = 'planned' AND gs.status = 'planned' AND NOT g.archived GROUP BY x.date),
       m AS (
         SELECT x.date, count(DISTINCT gs.group_id)::int AS open_mine
         FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN training_group g ON g.id = gs.group_id
         WHERE x.date BETWEEN $1 AND $2 AND x.status = 'planned' AND gs.status = 'planned' AND NOT g.archived
           AND NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = x.date AND ag.group_id = gs.group_id)
           AND (EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = gs.id AND s.person_id = $3)
             OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = x.date AND l.group_id = gs.group_id AND l.person_id = $3)) GROUP BY x.date),
       pm AS (
         SELECT x.date, count(DISTINCT gs.group_id)::int AS planned_mine
         FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN training_group g ON g.id = gs.group_id
         WHERE x.date BETWEEN $1 AND $2 AND x.status = 'planned' AND gs.status = 'planned' AND NOT g.archived
           AND (EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = gs.id AND s.person_id = $3)
             OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = x.date AND l.group_id = gs.group_id AND l.person_id = $3)) GROUP BY x.date),
       r AS (
         SELECT ag.date, count(*)::int AS recorded FROM attendance_group ag JOIN training_group g ON g.id = ag.group_id
         WHERE ag.date BETWEEN $1 AND $2 AND NOT g.archived GROUP BY ag.date)
       SELECT to_char(COALESCE(p.date, r.date), 'YYYY-MM-DD') AS date, COALESCE(p.planned, 0) AS planned, COALESCE(p.open, 0) AS open, COALESCE(r.recorded, 0) AS recorded, COALESCE(m.open_mine, 0) AS "openMine", COALESCE(pm.planned_mine, 0) AS "plannedMine"
       FROM p FULL JOIN r ON r.date = p.date LEFT JOIN m ON m.date = COALESCE(p.date, r.date) LEFT JOIN pm ON pm.date = COALESCE(p.date, r.date) ORDER BY 1`, [from, to, req.user!.id])).rows;
    return { days: rows };
  });

  api.put("/attendance/:date", {
    ...coach,
    schema: { params: dayParams, body: { type: "object", additionalProperties: false, required: ["kind", "durationMin", "drivers", "groups"], properties: {
      kind: { type: "string", enum: ["Training", "Wettkampf", "Trainingstag", "Lagertag"] }, durationMin: { type: ["integer", "null"] }, drivers: ids,
      groups: { type: "array", items: { type: "object", additionalProperties: false, required: ["groupId", "added", "removed"], properties: { groupId: uuid, added: ids, removed: ids, leaders: ids, empty: { type: "boolean" }, ...(isV2Api(api) && { skipped: { type: "boolean" } }) } } },
    } } },
  }, async (req) => {
    const d = (req.params as { date: string }).date;
    const b = req.body as { kind: string; durationMin: number | null; drivers: string[]; groups: { groupId: string; added: string[]; removed: string[]; leaders?: string[]; empty?: boolean; skipped?: boolean }[] };
    const me = req.user!;
    return tx(db, async (c) => {
      if (d > zurichToday()) throw new HttpError(400, "validation");
      if (b.durationMin === null ? b.kind === "Trainingstag" : !DURATIONS[b.kind].includes(b.durationMin)) throw new HttpError(400, "validation");
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`attendance:${d}`]); // Concurrent saves of one date run one after the other, so their deltas merge.
      const uniq = (a: string[]) => [...new Set(a)];
      const drivers = uniq(b.drivers);
      if (drivers.length && b.kind !== "Wettkampf") throw new HttpError(400, "validation");
      const leaderIds = uniq(b.groups.flatMap((g) => g.leaders ?? []));
      const groupIds = uniq(b.groups.map((g) => g.groupId));
      const adds = uniq(b.groups.flatMap((g) => g.added));
      const everyone = uniq([...adds, ...b.groups.flatMap((g) => g.removed)]);
      const count = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].n as number;
      if (await count("SELECT count(*)::int AS n FROM training_group WHERE id = ANY($1)", [groupIds]) !== groupIds.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(*)::int AS n FROM person WHERE id = ANY($1)", [everyone]) !== everyone.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(DISTINCT p.id)::int AS n FROM person p JOIN participation x ON x.person_id = p.id WHERE p.id = ANY($1) AND 'participant' = ANY(p.roles) AND NOT p.participant_archived", [adds]) !== adds.length) throw new HttpError(400, "validation");
      if (await count("SELECT count(*)::int AS n FROM person WHERE id = ANY($1) AND roles && $2", [leaderIds, LEADER_ROLES]) !== leaderIds.length) throw new HttpError(400, "validation");

      const names = new Map((await c.query("SELECT id, name FROM person WHERE id = ANY($1)", [uniq([...everyone, ...leaderIds, ...drivers])])).rows.map((r) => [r.id, r.name as string]));
      const gnames = new Map((await c.query("SELECT id, name FROM training_group")).rows.map((r) => [r.id, r.name as string]));
      const plus = new Map<string, string[]>(), minus = new Map<string, string[]>();
      const note = (m: Map<string, string[]>, g: string, p: string, label: string) => m.set(g, [...(m.get(g) ?? []), `${names.get(p)}${label}`].sort((a, b) => a.localeCompare(b, "de")));
      const detail = new Map<string, { added: string[]; removed: string[] }>();
      const track = (g: string, k: "added" | "removed", p: string) => { const e = detail.get(g) ?? { added: [], removed: [] }; e[k].push(p); detail.set(g, e); };

      // Removes come first, so a move (a remove and an add) logs both sides plainly.
      for (const g of b.groups) for (const p of uniq(g.removed))
        if ((await c.query("DELETE FROM attendance WHERE date = $1 AND person_id = $2 AND group_id = $3", [d, p, g.groupId])).rowCount) { note(minus, g.groupId, p, ""); track(g.groupId, "removed", p); }
      for (const g of b.groups) for (const p of uniq(g.added)) {
        const old = (await c.query("SELECT group_id FROM attendance WHERE date = $1 AND person_id = $2", [d, p])).rows[0]?.group_id as string | undefined;
        if (old === g.groupId) continue;
        await c.query("INSERT INTO attendance (date, person_id, group_id) VALUES ($1, $2, $3) ON CONFLICT (date, person_id) DO UPDATE SET group_id = EXCLUDED.group_id", [d, p, g.groupId]);
        note(plus, g.groupId, p, old ? ` von ${gnames.get(old)}` : "");
        track(g.groupId, "added", p);
        if (old) { note(minus, old, p, ` nach ${gnames.get(g.groupId)}`); track(old, "removed", p); }
      }
      // «Kein Training / niemand da» (no training, nobody there): nobody may be present in the group afterwards.
      const wasEmpty = new Set((await c.query("SELECT group_id FROM attendance_group WHERE date = $1 AND empty", [d])).rows.map((r) => r.group_id as string));
      const nowEmpty = new Set(b.groups.filter((g) => g.empty).map((g) => g.groupId));
      if (await count("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND group_id = ANY($2)", [d, [...nowEmpty]])) throw new HttpError(400, "validation");
      for (const g of nowEmpty) if (!wasEmpty.has(g) && !detail.has(g)) detail.set(g, { added: [], removed: [] });

      // «Nicht erfasst» (not recorded): the flag as stored, and what this save makes of it. Adding names, or sending `empty: true` or `skipped: false`, clears it. Emptying the group makes it open again. Anything else leaves it, and groups outside the save are not touched.
      const wasSkipped = new Set((await c.query("SELECT group_id FROM attendance_group WHERE date = $1 AND skipped", [d])).rows.map((r) => r.group_id as string));
      if (b.groups.some((g) => g.skipped && g.empty)) throw new HttpError(400, "validation");
      const nowSkipped = new Set(b.groups.filter((g) => g.skipped ?? (!g.empty && !detail.get(g.groupId)?.added.length && !detail.get(g.groupId)?.removed.length && wasSkipped.has(g.groupId))).map((g) => g.groupId));
      if (await count("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND group_id = ANY($2)", [d, b.groups.filter((g) => g.skipped).map((g) => g.groupId)])) throw new HttpError(400, "validation");
      for (const g of new Set(b.groups.filter((g) => g.skipped !== undefined).map((g) => g.groupId))) if (wasSkipped.has(g) !== nowSkipped.has(g) && !detail.has(g)) detail.set(g, { added: [], removed: [] });

      // Leitung per group: a sent list replaces the group's saved one; a person already saved keeps their stored function, the snapshot of the day they were saved.
      const leaderLog = new Map<string, string[]>();
      for (const g of b.groups) {
        if (!g.leaders) continue;
        const want = uniq(g.leaders);
        const have = (await c.query("SELECT person_id FROM attendance_leader WHERE date = $1 AND group_id = $2", [d, g.groupId])).rows.map((r) => r.person_id as string);
        const gone = have.filter((p) => !want.includes(p)), fresh = want.filter((p) => !have.includes(p));
        if (!gone.length && !fresh.length) continue;
        await c.query("DELETE FROM attendance_leader WHERE date = $1 AND group_id = $2 AND person_id = ANY($3)", [d, g.groupId, gone]);
        await c.query("INSERT INTO attendance_leader (date, group_id, person_id, function) SELECT $1, $2, id, coach_function FROM person WHERE id = ANY($3)", [d, g.groupId, fresh]);
        leaderLog.set(g.groupId, want.map((p) => names.get(p)!).sort((x, y) => x.localeCompare(y, "de")));
      }
      for (const g of new Set([...detail.keys(), ...leaderLog.keys()])) {
        const lead = leaderLog.get(g);
        const parts = [plus.get(g) && `+${plus.get(g)!.length} (${plus.get(g)!.join(", ")})`, minus.get(g) && `−${minus.get(g)!.length} (${minus.get(g)!.join(", ")})`, nowEmpty.has(g) && "Kein Training / niemand da", nowSkipped.has(g) && "nicht erfasst", lead && (lead.length ? `Leitung ${lead.join(", ")}` : "Leitung entfernt")].filter(Boolean);
        if (!parts.length) parts.push("nicht erfasst aufgehoben"); // skipped: false on a skipped group, with nothing else changed.
        // A group left with nobody and not marked «Kein Training» or «nicht erfasst» is not recorded. A Leitung lives in attendance_leader, so it stays.
        if (detail.has(g) && !nowEmpty.has(g) && !nowSkipped.has(g) && !(await count("SELECT count(*)::int AS n FROM attendance WHERE date = $1 AND group_id = $2", [d, g]))) await c.query("DELETE FROM attendance_group WHERE date = $1 AND group_id = $2", [d, g]);
        else if (detail.has(g)) await c.query("INSERT INTO attendance_group (date, group_id, recorded_by, recorded_at, empty, skipped) VALUES ($1, $2, $3, now(), $4, $5) ON CONFLICT (date, group_id) DO UPDATE SET recorded_by = EXCLUDED.recorded_by, recorded_at = EXCLUDED.recorded_at, empty = EXCLUDED.empty, skipped = EXCLUDED.skipped", [d, g, me.id, nowEmpty.has(g), nowSkipped.has(g)]);
        await c.query("INSERT INTO attendance_log (date, person_id, group_id, text, detail) VALUES ($1, $2, $3, $4, $5)", [d, me.id, g, `${me.name} · ${gnames.get(g)}: ${parts.join(", ")}`, { ...(detail.get(g) ?? { added: [], removed: [] }), empty: nowEmpty.has(g), skipped: nowSkipped.has(g), ...(lead && { leaders: lead }) }]);
      }

      // Fahrt (a trip with a driver): only people who lead a group that day; written as a whole, so the last write wins.
      // Leaders are the saved ones plus the plan's filled slots of groups with no saved Leitung, as the day shows them prefilled.
      const lead = new Set((await c.query(
        `SELECT person_id FROM attendance_leader WHERE date = $1
         UNION SELECT s.person_id FROM coach_slot s JOIN (${PLANNED}) pl ON pl.gsid = s.group_session_id
           WHERE s.person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = $1 AND l.group_id = pl.group_id)`, [d])).rows.map((r) => r.person_id as string));
      if (drivers.some((p) => !lead.has(p))) throw new HttpError(400, "validation");
      const drove = (await c.query("SELECT person_id FROM attendance_driver WHERE date = $1", [d])).rows.map((r) => r.person_id as string);
      const driversChanged = drove.length !== drivers.length || drove.some((p) => !drivers.includes(p));
      if (driversChanged) {
        await c.query("DELETE FROM attendance_driver WHERE date = $1", [d]);
        await c.query("INSERT INTO attendance_driver (date, person_id) SELECT $1, unnest($2::uuid[])", [d, drivers]);
        await c.query("INSERT INTO attendance_log (date, person_id, text, detail) VALUES ($1, $2, $3, $4)", [d, me.id, `${me.name} · Fahrt: ${drivers.length ? drivers.map((p) => names.get(p)).sort((x, y) => x!.localeCompare(y!, "de")).join(", ") : "niemand"}`, { drivers }]);
      }

      // Kind and duration: last write wins; written only when they differ from what the day shows now, or when something else changed.
      const cur = (await c.query('SELECT kind, duration_min AS "durationMin" FROM attendance_day WHERE date = $1', [d])).rows[0] ?? { kind: "Training", durationMin: null };
      if (detail.size || leaderLog.size || driversChanged || cur.kind !== b.kind || cur.durationMin !== b.durationMin)
        await c.query("INSERT INTO attendance_day (date, kind, duration_min, saved_by, saved_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (club_id, date) DO UPDATE SET kind = EXCLUDED.kind, duration_min = EXCLUDED.duration_min, saved_by = EXCLUDED.saved_by, saved_at = EXCLUDED.saved_at", [d, b.kind, b.durationMin, me.id]);
      return loadDay(c, d, me.id);
    });
  });
}

/** Days back that count as a gap, 14 by default. A club setting is not worth a screen yet. */
export const GAP_DAYS = 14;

/** Open attendance gaps: planned (not cancelled) sessions of unarchived groups from `from` (default GAP_DAYS days back) to now, already ended at `now`, with no attendance_group row (neither names nor «Kein Training» nor «nicht erfasst»). Newest first. Shared by Tasks and the reminders. */
export async function gaps(q: Q, now: Date, meId: string | null = null, from: string | null = null) {
  return (await q.query(
    `WITH z AS (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Zurich') AS t)
     SELECT to_char(x.date, 'YYYY-MM-DD') AS date, g.id AS gid, g.name AS gname, t.id AS tid, t.name AS tname,
       (bool_or(COALESCE(EXISTS (SELECT 1 FROM coach_slot s WHERE s.group_session_id = gs.id AND s.person_id = $3::uuid), false)) OR EXISTS (SELECT 1 FROM attendance_leader l WHERE l.date = x.date AND l.group_id = g.id AND l.person_id = $3::uuid)) AS mine
     FROM group_session gs JOIN session x ON x.id = gs.session_id JOIN training_group g ON g.id = gs.group_id JOIN training t ON t.id = g.training_id, z
     WHERE x.status = 'planned' AND gs.status = 'planned' AND NOT g.archived
       AND x.date >= COALESCE($2::date, z.t::date - $4::int) AND x.date + x.end_time <= z.t
       AND NOT EXISTS (SELECT 1 FROM attendance_group ag WHERE ag.date = x.date AND ag.group_id = g.id)
     GROUP BY x.date, g.id, t.id ORDER BY x.date DESC, t.pos, g.pos`,
    [now.toISOString(), from, meId, GAP_DAYS],
  )).rows.map((r) => ({ date: r.date as string, group: { id: r.gid as string, name: r.gname as string }, training: { id: r.tid as string, name: r.tname as string }, mine: r.mine as boolean }));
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
