import type { FastifyInstance } from "fastify";
import { audit } from "./audit.js";
import { auth } from "./auth.js";
import { SKIPPED } from "./attendance.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { isV2Api } from "./edge.js";
import { coveredBy, covers } from "./jsScope.js";
import { jsTaken } from "./people.js";

// Exports recorded attendance as NDS (Nationale Datenbank Sport) and AWK (Anwesenheitskontrolle) files, following docs/nds/reference.md, and reads the NDS «Teilnehmende» file.
// Only `Training` is exported: there is no data model yet for Trainingstag (training day), Wettkampf (competition) or Lagertag (camp day).

const uuid = { type: "string", format: "uuid" };
const date = { type: "string", format: "date" };
const JS = /^\d{4,10}$/;
/** Durations in minutes of the BASPO (Federal Office of Sport) specification (`docs/nds/reference.md`); a session's length is rounded to the nearest value, and a tie goes down. */
const BASPO = [45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300];
export const HEADER = "PERSONENNUMMER;FUNKTION;DATUM;AKTIVITÄTSTYP;ZEIT;DAUER;ORT";
const MAX_DAYS = 366;

export const baspoMinutes = (m: number) => BASPO.reduce((best, d) => (Math.abs(d - m) < Math.abs(best - m) ? d : best));
/** `;`, quotes and line breaks would break the unquoted file. */
export const cleanText = (s: string) => s.replace(/[;"\r\n]/g, " ").trim();
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

type Line = { jsNumber: string; role: "Leiter/in" | "Teilnehmer/in"; date: string; start: string; minutes: number; hall: string };
/** UTF-8 with a byte order mark (BOM), CRLF (carriage return and line feed) after every line including the last, no quoting. */
export const formatAwk = (lines: Line[]) =>
  "﻿" + [HEADER, ...lines.map((l) => [l.jsNumber, l.role, dmy(l.date), "Training", l.start, baspoMinutes(l.minutes), cleanText(l.hall)].join(";"))].join("\r\n") + "\r\n";

type P = { id: string; name: string; js: string | null };
export type Warning = { personId: string; name: string; issue: "missing" | "invalid" };

/** Lines and warnings for recorded, non-empty, non-cancelled group sessions of kind Training between `from` and `to` (a group filter is optional). A course restricts them to its covered sessions; ORT (the NDS place column) is the course's place, else the facility name. */
export async function buildAwk(q: Q, from: string, to: string, group?: string, course?: { id: string; place: string | null }) {
  const acts = (await q.query(
    `SELECT to_char(ag.date, 'YYYY-MM-DD') AS date, ag.group_id AS gid, ag.session_id AS sid, to_char(x.start_time, 'HH24:MI') AS start,
       (extract(epoch FROM x.end_time - x.start_time) / 60)::int AS minutes, COALESCE($4::text, h.name) AS hall
     FROM attendance_group ag JOIN group_session gs ON gs.group_id = ag.group_id AND gs.session_id = ag.session_id JOIN session x ON x.id = gs.session_id JOIN facility h ON h.id = x.facility_id
     WHERE ag.date BETWEEN $1 AND $2 AND NOT ag.empty AND NOT ${SKIPPED()} AND x.status = 'planned' AND gs.status = 'planned'
       AND COALESCE((SELECT kind FROM attendance_day d WHERE d.date = ag.date), 'Training') = 'Training' AND ($3::uuid IS NULL OR ${coveredBy("x", "$3")})
     ORDER BY ag.date, x.start_time, ag.group_id`,
    [from, to, course?.id ?? null, course?.place ?? null],
  )).rows as { date: string; gid: string; sid: string; start: string; minutes: number; hall: string }[];
  const present = (await q.query(`SELECT to_char(a.date, 'YYYY-MM-DD') AS date, a.group_id AS gid, a.session_id AS sid, p.id, p.name, p.js_number AS js FROM attendance a JOIN person p ON p.id = a.person_id WHERE a.date BETWEEN $1 AND $2`, [from, to])).rows;
  const leaders = (await q.query(`SELECT to_char(l.date, 'YYYY-MM-DD') AS date, l.group_id AS gid, l.session_id AS sid, p.id, p.name, p.js_number AS js FROM attendance_leader l JOIN person p ON p.id = l.person_id WHERE l.date BETWEEN $1 AND $2`, [from, to])).rows;

  // One activity per date, start time and hall, whatever the number of groups in it. `groups` holds `session|group` of its recorded group sessions.
  const byKey = new Map<string, { date: string; start: string; minutes: number; hall: string; groups: Set<string> }>();
  for (const a of acts) {
    const k = `${a.date}|${a.start}|${a.hall}`;
    byKey.set(k, byKey.get(k) ?? { ...a, groups: new Set() });
    byKey.get(k)!.groups.add(`${a.sid}|${a.gid}`);
  }
  const byName = (a: P, b: P) => a.name.localeCompare(b.name, "de") || a.id.localeCompare(b.id);
  const used = new Map<string, P>();
  const out: { a: { date: string; start: string; minutes: number; hall: string }; role: Line["role"]; p: P }[] = [];
  const acts2 = [...byKey.keys()].sort().map((k) => byKey.get(k)!).map((a) => ({ a, guests: new Map<string, P>(present.filter((r) => r.date === a.date && a.groups.has(`${r.sid}|${r.gid}`)).map((r) => [r.id, r])) })).filter((x) => x.guests.size); // An activity with nobody there is dropped.
  for (const { a, guests } of acts2) {
    if (group && ![...a.groups].some((k) => k.endsWith(`|${group}`))) continue;
    const lead = new Map<string, P>(leaders.filter((r) => r.date === a.date && a.groups.has(`${r.sid}|${r.gid}`)).map((r) => [r.id, r]));
    for (const id of lead.keys()) guests.delete(id); // A coach gets one line, as Leiter:in (leader).
    for (const [role, m] of [["Leiter/in", lead], ["Teilnehmer/in", guests]] as const)
      for (const p of [...m.values()].map((r) => ({ id: r.id, name: r.name, js: r.js }) as P).sort(byName)) { out.push({ a, role, p }); used.set(p.id, p); }
  }
  const warnings: Warning[] = [...used.values()].flatMap((p): Warning[] =>
    !p.js ? [{ personId: p.id, name: p.name, issue: "missing" }] : !JS.test(p.js) ? [{ personId: p.id, name: p.name, issue: "invalid" }] : [],
  ).sort((x, y) => x.name.localeCompare(y.name, "de") || x.issue.localeCompare(y.issue));
  const lines: Line[] = out.filter((o) => o.p.js && JS.test(o.p.js)).map((o) => ({ jsNumber: o.p.js!, role: o.role, date: o.a.date, start: o.a.start, minutes: o.a.minutes, hall: o.a.hall }));
  return { lines, warnings };
}

// ---- Spreadsheet export (format=sheet)

export const SHEET_HEADER = "Datum;Wochentag;Beginn;Ende;Training;Gruppe;Halle;Rolle;Nachname;Vorname;Status";
const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
// A leading =, +, - or @ would run as a formula in Excel and Sheets.
export const field = (s: string) => { const v = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
/** UTF-8 with BOM, CRLF after every line including the last; a field is quoted only when it needs it. */
export const formatSheet = (rows: string[][]) => "﻿" + [SHEET_HEADER.split(";"), ...rows].map((r) => r.map(field).join(";")).join("\r\n") + "\r\n";

type SheetGroup = { date: string; gid: string; sid: string | null; empty: boolean; skipped: boolean; gname: string; tname: string; start: string | null; end: string | null; hall: string | null; gsid: string | null; cancelled: boolean };

/** One row per person per recorded group session (days with saved attendance), leaders first; see GET /attendance/export in the contract. A day row (no session) is listed only when its group has no planned session that date, and as «kein Training» when it has a cancelled one. */
export async function buildSheet(q: Q, from: string, to: string, group?: string, course?: { id: string }) {
  const groups = (await q.query(
    `SELECT DISTINCT ON (ag.date, ag.group_id, ag.session_id) to_char(ag.date, 'YYYY-MM-DD') AS date, ag.group_id AS gid, ag.session_id AS sid, ag.empty, ${SKIPPED()} AS skipped, g.name AS gname, t.name AS tname,
       to_char(x.start_time, 'HH24:MI') AS start, to_char(x.end_time, 'HH24:MI') AS "end", h.name AS hall, gs.id AS gsid, (gs.id IS NOT NULL AND NOT (x.status = 'planned' AND gs.status = 'planned')) AS cancelled
     FROM attendance_group ag JOIN training_group g ON g.id = ag.group_id JOIN training t ON t.id = g.training_id
     LEFT JOIN (group_session gs JOIN session x ON x.id = gs.session_id JOIN facility h ON h.id = x.facility_id) ON gs.group_id = ag.group_id AND x.date = ag.date AND (ag.session_id IS NULL OR gs.session_id = ag.session_id)
     WHERE ag.date BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR (ag.session_id IS NOT NULL AND ${coveredBy("x", "$3")}))
       AND (ag.session_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM group_session g2 JOIN session x2 ON x2.id = g2.session_id WHERE g2.group_id = ag.group_id AND x2.date = ag.date AND x2.status = 'planned' AND g2.status = 'planned'))
     ORDER BY ag.date, ag.group_id, ag.session_id, x.start_time`,
    [from, to, course?.id ?? null],
  )).rows as SheetGroup[];
  type Row = { date: string; gid: string; sid: string | null; id: string; first: string; last: string };
  const present = (await q.query("SELECT to_char(a.date, 'YYYY-MM-DD') AS date, a.group_id AS gid, a.session_id AS sid, p.id, p.first_name AS first, p.last_name AS last FROM attendance a JOIN person p ON p.id = a.person_id WHERE a.date BETWEEN $1 AND $2", [from, to])).rows as Row[];
  // shortcut: the roster is the active gymnasts of each group as they are now, with no history of moves or archiving, upgrade when the roster needs a history.
  const members = (await q.query("SELECT p.id, p.first_name AS first, p.last_name AS last, x.group_id AS gid FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived")).rows as { id: string; first: string; last: string; gid: string }[];
  const leaders = (await q.query("SELECT to_char(l.date, 'YYYY-MM-DD') AS date, l.group_id AS gid, l.session_id AS sid, p.id, p.first_name AS first, p.last_name AS last FROM attendance_leader l JOIN person p ON p.id = l.person_id WHERE l.date BETWEEN $1 AND $2", [from, to])).rows as Row[];

  type R = { gid: string; date: string; start: string; gname: string; role: number; last: string; first: string; id: string; cells: string[] };
  const out: R[] = [];
  const add = (g: SheetGroup | null, d: string, role: 0 | 1 | 2, label: string, n: { first: string; last: string }, status: string, id = "") => {
    const wd = WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()];
    out.push({ gid: g?.gid ?? "", date: d, start: g?.start ?? "", gname: g?.gname ?? "", role, last: n.last, first: n.first, id,
      cells: [d, wd, g?.start ?? "", g?.end ?? "", g?.tname ?? "", g?.gname ?? "", g?.hall ?? "", label, n.last, n.first, status] });
  };
  const none = { first: "", last: "" };
  for (const d of new Set(groups.map((g) => g.date))) {
    const day = groups.filter((g) => g.date === d);
    const real = day.filter((g) => !g.empty && !g.cancelled);
    // A person present in any group that date is not absent from their own group, because a session may be recorded in another group.
    const dayLeaders = leaders.filter((l) => l.date === d);
    const attended = new Set(present.filter((r) => r.date === d).map((r) => r.id));
    for (const g of day) {
      if (g.empty || g.cancelled) { add(g, d, 2, "", none, "kein Training"); continue; }
      if (g.skipped) { add(g, d, 2, "", none, "nicht erfasst"); continue; } // The saved Leitung rows below still appear.
      const here = new Map(present.filter((r) => r.date === d && r.gid === g.gid && r.sid === g.sid).map((r) => [r.id, r]));
      const absent = members.filter((m) => m.gid === g.gid && !attended.has(m.id));
      for (const [id, n] of here) if (!dayLeaders.some((l) => l.id === id)) add(g, d, 1, "Turner:in", n, "anwesend", id); // A leader gets one row, as Leiter:in (leader), not as Turner:in.
      for (const m of absent) if (!dayLeaders.some((l) => l.id === m.id)) add(g, d, 1, "Turner:in", m, "abwesend", m.id);
    }
    // A leader has a row in each recorded group session they lead (none for a cancelled or empty group).
    for (const g of real) for (const l of leaders.filter((x) => x.date === d && x.gid === g.gid && x.sid === g.sid)) add(g, d, 0, "Leiter:in", l, "anwesend", l.id);
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, "de");
  return out
    .filter((r) => !group || r.gid === group)
    .sort((a, b) => cmp(a.date, b.date) || cmp(a.start, b.start) || cmp(a.gname, b.gname) || a.role - b.role || cmp(a.last, b.last) || cmp(a.first, b.first) || cmp(a.id, b.id))
    .map((r) => r.cells);
}

/**
 * The inputs of `buildAwk` and `buildSheet` with ids instead of names (v2, ADR 0020 decision 6): the web builds both files from opened fields.
 * One entry per saved group entry, resolved as in the sheet (a day entry takes the group's session of the date); the AWK uses entries with a `sessionId`.
 */
export async function buildPeriod(q: Q, from: string, to: string) {
  const entries = (await q.query(
    `SELECT DISTINCT ON (ag.date, ag.group_id, ag.session_id) to_char(ag.date, 'YYYY-MM-DD') AS date, ag.group_id AS "groupId", ag.session_id AS "sessionId", g.training_id AS "trainingId",
       COALESCE((SELECT kind FROM attendance_day d WHERE d.date = ag.date), 'Training') AS "dayKind", ag.empty, ${SKIPPED()} AS skipped,
       gs.id AS "groupSessionId", x.facility_id AS "facilityId", to_char(x.start_time, 'HH24:MI') AS start, to_char(x.end_time, 'HH24:MI') AS "end",
       (extract(epoch FROM x.end_time - x.start_time) / 60)::int AS "plannedMinutes", (gs.id IS NOT NULL AND NOT (x.status = 'planned' AND gs.status = 'planned')) AS cancelled,
       COALESCE(ARRAY(SELECT c.id FROM js_course c WHERE x.id IS NOT NULL AND ${covers("x", "c")} ORDER BY c.id), '{}') AS "courseIds"
     FROM attendance_group ag JOIN training_group g ON g.id = ag.group_id
     LEFT JOIN (group_session gs JOIN session x ON x.id = gs.session_id) ON gs.group_id = ag.group_id AND x.date = ag.date AND (ag.session_id IS NULL OR gs.session_id = ag.session_id)
     WHERE ag.date BETWEEN $1 AND $2
       AND (ag.session_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM group_session g2 JOIN session x2 ON x2.id = g2.session_id WHERE g2.group_id = ag.group_id AND x2.date = ag.date AND x2.status = 'planned' AND g2.status = 'planned'))
     ORDER BY ag.date, ag.group_id, ag.session_id, x.start_time`,
    [from, to],
  )).rows as { date: string; groupId: string; sessionId: string | null }[];
  const key = (r: { date: string; gid: string; sid: string | null }) => `${r.date}|${r.gid}|${r.sid}`;
  const present = (await q.query("SELECT to_char(date, 'YYYY-MM-DD') AS date, group_id AS gid, session_id AS sid, person_id AS pid FROM attendance WHERE date BETWEEN $1 AND $2", [from, to])).rows;
  const leaders = (await q.query("SELECT to_char(date, 'YYYY-MM-DD') AS date, group_id AS gid, session_id AS sid, person_id AS \"personId\", id AS \"rowId\", function, b64u(function_ct) AS \"functionCt\" FROM attendance_leader WHERE date BETWEEN $1 AND $2", [from, to])).rows;
  const by = <T extends { date: string; gid: string; sid: string | null }>(rows: T[]) => rows.reduce((m, r) => m.set(key(r), [...(m.get(key(r)) ?? []), r]), new Map<string, T[]>());
  const pr = by(present), ld = by(leaders);
  // shortcut: the roster is the active participants of each group as they are now, with no history, as in buildSheet; upgrade together with it.
  const roster = (await q.query("SELECT x.group_id AS \"groupId\", p.id AS \"personId\" FROM person p JOIN participation x ON x.person_id = p.id WHERE 'participant' = ANY(p.roles) AND NOT p.participant_archived ORDER BY x.group_id, p.id")).rows;
  return {
    from, to, roster,
    entries: entries.map((e) => {
      const k = key({ date: e.date, gid: e.groupId, sid: e.sessionId });
      return { ...e, presentIds: (pr.get(k) ?? []).map((r) => r.pid).sort(), leaders: (ld.get(k) ?? []).map(({ date: _d, gid: _g, sid: _s, ...l }) => l) };
    }),
  };
}

// ---- NDS «Teilnehmende» file

const norm = (s: string) => s.replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Reads CSV with quotes: `"` quotes a field, `""` is a quote inside it, and line breaks inside quotes are kept. */
function parseCsv(text: string, sep: string) {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch !== '"') f += ch; else if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += ch;
  }
  if (f || row.length) rows.push([...row, f]);
  return rows;
}

/** Only PERSONENNUMMER (person number), NAME (surname) and VORNAME (first name) are read; everything else in the file is dropped here. 400 when a column is missing. */
export function parseTeilnehmende(buf: Buffer) {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } // Also strips a byte order mark (BOM).
  catch { text = new TextDecoder("windows-1252").decode(buf); } // Excel re-saves the file as Windows-1252.
  const tables = [";", "\t", ","].map((s) => parseCsv(text, s));
  const rows = tables.reduce((best, t) => ((t[0]?.length ?? 0) > (best[0]?.length ?? 0) ? t : best));
  const head = (rows[0] ?? []).map((h) => h.trim().toUpperCase());
  const [iNr, iName, iFirst] = ["PERSONENNUMMER", "NAME", "VORNAME"].map((c) => head.indexOf(c));
  if (iNr < 0 || iName < 0 || iFirst < 0) throw new HttpError(400, "validation");
  const seen = new Set<string>();
  const out: { first: string; last: string; jsNumber: string }[] = [];
  for (const r of rows.slice(1)) {
    const [nr, last, first] = [r[iNr], r[iName], r[iFirst]].map((v) => (v ?? "").trim());
    if ((!last && !first) || !JS.test(nr) || seen.has(nr)) continue;
    seen.add(nr);
    out.push({ first, last, jsNumber: nr });
  }
  return out;
}

type Result = "set" | "same" | "conflict" | "taken" | "unmatched" | "ambiguous";

export function ndsRoutes(api: FastifyInstance, db: Db) {
  const head = { preValidation: auth(db, "js_coach") };
  const querystring = { type: "object", required: ["format", "from", "to"], properties: { format: { type: "string", enum: ["nds", "sheet"] }, from: date, to: date, group: uuid } };
  const range = (req: { query: unknown }) => {
    const { from, to, group } = req.query as { from: string; to: string; group?: string };
    if (from > to || (Date.parse(to) - Date.parse(from)) / 864e5 >= MAX_DAYS) throw new HttpError(400, "validation");
    return { from, to, group };
  };

  api.get("/attendance/export/check", { ...head, schema: { querystring } }, async (req) => {
    const r = range(req);
    if ((req.query as { format: string }).format === "sheet") return { rows: (await buildSheet(db, r.from, r.to, r.group)).length, warnings: [] };
    const { lines, warnings } = await buildAwk(db, r.from, r.to, r.group);
    return { rows: lines.length, warnings };
  });

  api.get("/attendance/export", { ...head, schema: { querystring } }, async (req, reply) => {
    const r = range(req);
    const sheet = (req.query as { format: string }).format === "sheet";
    reply.header("Content-Disposition", `attachment; filename="${sheet ? "anwesenheit" : "awk"}-${r.from}-${r.to}.csv"`).type("text/csv; charset=utf-8");
    if (sheet) return formatSheet(await buildSheet(db, r.from, r.to, r.group));
    return formatAwk((await buildAwk(db, r.from, r.to, r.group)).lines);
  });

  if (isV2Api(api)) api.get("/attendance/period", { ...head, schema: { querystring: { type: "object", required: ["from", "to"], properties: { from: date, to: date, courseId: uuid } } } }, async (req) => {
    const { from, to } = range(req);
    const courseId = (req.query as { courseId?: string }).courseId;
    return tx(db, async (c) => {
      const course = courseId ? (await c.query("SELECT name FROM js_course WHERE id = $1", [courseId])).rows[0] : null;
      if (courseId && !course) throw new HttpError(404, "not_found");
      const period = await buildPeriod(c, from, to);
      // The export of a course is audited like the file of `GET /js/courses/{id}/export.csv`; the client builds the file, so there is no format.
      if (course) await audit(c, req.user!, "people", "js.export", `J+S-Kurs «${course.name}» exportiert (${dmy(from)} bis ${dmy(to)})`, { courseId, from, to, lines: period.entries.length });
      return period;
    });
  });

  // The file travels as base64 in JSON, so the server alone decides its encoding.
  api.post("/people/js-numbers/import", { ...head, schema: { body: { type: "object", additionalProperties: false, required: ["file", "dryRun"], properties: { file: { type: "string", minLength: 1 }, dryRun: { type: "boolean" } } } } }, async (req) => {
    const b = req.body as { file: string; dryRun: boolean };
    const people = parseTeilnehmende(Buffer.from(b.file, "base64"));
    return tx(db, async (c) => {
      const club = (await c.query("SELECT id, name, first_name, last_name, js_number AS js FROM person")).rows as { id: string; name: string; first_name: string; last_name: string; js: string | null }[];
      const byName = new Map<string, typeof club>();
      for (const p of club) { const k = norm(`${p.first_name} ${p.last_name}`); byName.set(k, [...(byName.get(k) ?? []), p]); }
      const holder = new Map(club.filter((p) => p.js).map((p) => [p.js!, p.id]));
      const taken = new Set<string>();
      const entries = people.map((e) => {
        const hits = new Map([...(byName.get(norm(`${e.first} ${e.last}`)) ?? []), ...(byName.get(norm(`${e.last} ${e.first}`)) ?? [])].map((p) => [p.id, p]));
        const p = hits.size === 1 ? [...hits.values()][0] : undefined;
        const result: Result = !hits.size ? "unmatched" : !p ? "ambiguous" : p.js === e.jsNumber ? "same" : p.js || taken.has(p.id) ? "conflict" : holder.has(e.jsNumber) ? "taken" : "set";
        if (result === "set") taken.add(p!.id);
        return { name: `${e.first} ${e.last}`.trim(), jsNumber: e.jsNumber, personId: p?.id ?? null, personName: p?.name ?? null, current: p?.js ?? null, result };
      });
      const set = entries.filter((e) => e.result === "set");
      if (!b.dryRun && set.length) {
        // The unique index decides a race with another save: the whole import then fails.
        try { for (const e of set) await c.query("UPDATE person SET js_number = $2 WHERE id = $1 AND js_number IS NULL", [e.personId, e.jsNumber]); }
        catch (e) { throw jsTaken(e); }
        await audit(c, req.user!, "people", "person.js_import", `J+S-Nummern aus der NDS eingelesen: ${set.length} gesetzt`, { count: set.length });
      }
      return { applied: !b.dryRun, entries };
    });
  });
}
