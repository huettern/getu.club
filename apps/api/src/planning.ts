import { zurichToday } from "./clock.js";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { audit } from "./audit.js";
import type { Config } from "./app.js";
import { hasRecentDump, runBackup } from "./backup.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { hallResources } from "./schedule.js";
import { isV2, toV1 } from "./codes.js";
import { computeDiff, type Existing, type Mode, type Op, type Rules } from "./plan.js";

const T = (c: string) => `to_char(${c}, 'HH24:MI')`;

async function loadState(q: Q, from: string, to: string): Promise<{ rules: Rules; existing: Existing; today: string }> {
  const rows = async (sql: string, p: unknown[] = []) => (await q.query(sql, p)).rows;
  const today = zurichToday();
  const people = Object.fromEntries((await rows("SELECT id, name FROM person")).map((p) => [p.id, p.name]));
  const rules: Rules = {
    trainings: await rows("SELECT id, name, color, pos, archived, packet FROM training"),
    times: await rows(`SELECT t.id, t.training_id AS "trainingId", t.weekday, ${T("t.start_time")} AS start, ${T("t.end_time")} AS "end", json_build_object('id', h.id, 'name', h.name) AS hall FROM training_time t JOIN facility h ON h.id = t.facility_id`),
    groups: await rows(`SELECT g.id, g.training_id AS "trainingId", g.name, g.coaches_needed AS "coachesNeeded", COALESCE(p.rotation, '{}') AS rotation, COALESCE(p.per_session, 0) AS "perSession", g.pos, g.archived FROM training_group g LEFT JOIN packet_getu_group p ON p.club_id = g.club_id AND p.group_id = g.id`),
    regular: await rows(`SELECT group_id AS "groupId", training_time_id AS "timeId", person_id AS "personId", every_weeks AS "everyWeeks", starts_on::text AS "startsOn", ends_on::text AS "endsOn" FROM regular_coach`),
    calendar: await rows(`SELECT id, from_date::text AS "from", to_date::text AS "to", label, no_training AS "noTraining", training_id AS "trainingId", facility_id AS "hallId", ARRAY(SELECT group_id FROM calendar_entry_group g WHERE g.club_id = c.club_id AND g.entry_id = c.id ORDER BY group_id) AS "groupIds" FROM calendar_entry c WHERE NOT hidden AND from_date <= $2 AND to_date >= $1`, [from, to]),
    absencesA: await rows(`SELECT person_id AS "personId", date::text AS date FROM absence WHERE kind = 'A' AND date BETWEEN $1 AND $2`, [from, to]),
    resources: await hallResources(q),
    people,
  };
  const sessions = await rows(`SELECT x.id, x.training_id AS "trainingId", x.training_time_id AS "timeId", x.date::text AS date, ${T("x.start_time")} AS start, ${T("x.end_time")} AS "end", json_build_object('id', h.id, 'name', h.name) AS hall, x.status, x.edited FROM session x JOIN facility h ON h.id = x.facility_id WHERE x.date BETWEEN $1 AND $2`, [from, to]);
  const groups = await rows(`SELECT gs.id, gs.session_id, gs.group_id AS "groupId", gs.resources AS disciplines, gs.status, (gs.edited OR EXISTS (SELECT 1 FROM attendance_group r WHERE r.session_id = gs.session_id AND r.group_id = gs.group_id) OR EXISTS (SELECT 1 FROM attendance r WHERE r.session_id = gs.session_id AND r.group_id = gs.group_id) OR EXISTS (SELECT 1 FROM attendance_leader r WHERE r.session_id = gs.session_id AND r.group_id = gs.group_id)) AS edited FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE x.date BETWEEN $1 AND $2`, [from, to]);
  const slots = await rows(`SELECT s.id, s.group_session_id, s.person_id AS "personId", s.origin FROM coach_slot s JOIN group_session gs ON gs.id = s.group_session_id JOIN session x ON x.id = gs.session_id WHERE x.date BETWEEN $1 AND $2 ORDER BY s.seq`, [from, to]);
  const last = await rows(`SELECT DISTINCT ON (gs.group_id) gs.group_id, gs.resources AS disciplines FROM group_session gs JOIN session x ON x.id = gs.session_id
    WHERE x.date < $1 AND cardinality(gs.resources) > 0 AND gs.status = 'planned' AND x.status = 'planned' ORDER BY gs.group_id, x.date DESC, x.start_time DESC`, [from]);
  const existing: Existing = {
    sessions: sessions.map((s) => ({
      ...s,
      groups: groups.filter((g) => g.session_id === s.id).map((g) => ({ id: g.id, groupId: g.groupId, disciplines: g.disciplines, status: g.status, edited: g.edited, slots: slots.filter((x) => x.group_session_id === g.id) })),
    })),
    lastDisciplines: Object.fromEntries(last.map((r) => [r.group_id, r.disciplines])),
  };
  return { rules, existing, today };
}

const diffFor = async (q: Q, b: { from: string; to: string; mode?: Mode }) => {
  const { rules, existing, today } = await loadState(q, b.from, b.to);
  return computeDiff(rules, existing, b, today);
};

// shortcut: one statement per row (about three per group session), fine for a year of one club; upgrade to a batched unnest when a range takes seconds.
async function apply(c: Q, ops: Op[]) {
  const addSlots = async (gsId: string, slots: (string | null)[]) => {
    for (const p of slots) await c.query("INSERT INTO coach_slot (group_session_id, person_id, origin) VALUES ($1, $2, $3)", [gsId, p, p && "regular"]);
  };
  const addGroup = async (sessionId: string, g: { groupId: string; disciplines: string[]; slots: (string | null)[] }) => {
    const id = (await c.query("INSERT INTO group_session (session_id, group_id, resources) VALUES ($1, $2, $3) RETURNING id", [sessionId, g.groupId, g.disciplines])).rows[0].id;
    await addSlots(id, g.slots);
  };
  for (const o of ops) {
    if (o.op === "createSession") {
      const id = (await c.query("INSERT INTO session (training_id, training_time_id, date, start_time, end_time, facility_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [o.trainingId, o.timeId, o.date, o.start, o.end, o.hallId])).rows[0].id;
      for (const g of o.groups) await addGroup(id, g);
    } else if (o.op === "createGroupSession") await addGroup(o.sessionId, o);
    else if (o.op === "updateSession") await c.query("UPDATE session SET start_time = $2, end_time = $3, facility_id = $4 WHERE id = $1", [o.id, o.start, o.end, o.hallId]);
    else if (o.op === "updateGroupSession") {
      await c.query("UPDATE group_session SET resources = $2 WHERE id = $1", [o.id, o.disciplines]);
      if (o.slots) {
        await c.query("DELETE FROM coach_slot WHERE id = ANY($1)", [o.slots.deleteIds]);
        await addSlots(o.id, o.slots.add);
      }
    } else await c.query(`DELETE FROM ${o.op === "removeSession" ? "session" : "group_session"} WHERE id = $1`, [o.id]);
  }
}

export function planRoutes(api: FastifyInstance, db: Db, cfg: Config) {
  const head = { preValidation: auth(db, "head_coach") };
  const range = { from: { type: "string", format: "date" }, to: { type: "string", format: "date" }, mode: { type: "string", enum: ["fill", "rebuild"] } };
  const schema = (extra: object = {}, required: string[] = []) => ({ body: { type: "object", additionalProperties: false, required: ["from", "to", ...required], properties: { ...range, ...extra } } });

  api.post("/plan/preview", { ...head, schema: schema() }, async (req) => {
    const { token, summary, items, skipped, clashes } = await diffFor(db, req.body as any);
    const v1 = (d: string[]) => d.map(toV1);
    return {
      token, summary,
      items: items.map((i) => { const { color, ...noColor } = i; return { ...(isV2() ? noColor : i), groups: i.groups.map((g) => ({ ...g, before: g.before && { ...g.before, disciplines: v1(g.before.disciplines) }, disciplines: v1(g.disciplines) })) }; }),
      skipped,
      clashes: clashes.map((c) => ({ ...c, discipline: toV1(c.discipline) })),
    };
  });

  api.post("/plan/generate", { ...head, schema: schema({ token: { type: "string" }, allowClashes: { type: "boolean" } }, ["token"]) }, async (req) =>
    tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('getu-plan-generate'))"); // Only one generation runs at a time.
      const d = await diffFor(c, req.body as any);
      if (d.token !== (req.body as { token: string }).token) throw new HttpError(409, "preview_stale");
      if (d.clashes.length && !(req.body as { allowClashes?: boolean }).allowClashes) throw new HttpError(409, "discipline_clash");
      if (!(await hasRecentDump(db, cfg))) await runBackup(db, cfg, "before_generate"); // A failed backup fails the generation, so nothing changes without a way back.
      await apply(c, d.ops);
      const { from, to, mode } = req.body as { from: string; to: string; mode?: string };
      await audit(c, req.user!, "plan", "plan.generate", { from, to, mode: mode ?? "fill", summary: d.summary });
      return d.summary;
    }),
  );
}
