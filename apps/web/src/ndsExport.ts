// Texts for the NDS (Nationale Datenbank Sport) import.
import { UNREADABLE } from './names'

export type ImportResult = 'set' | 'same' | 'conflict' | 'taken' | 'unmatched' | 'ambiguous'
export type ImportEntry = { name: string; jsNumber: string; personId: string | null; personName: string | null; current: string | null; result: ImportResult }
export type JsImport = { applied: boolean; entries: ImportEntry[] }

/** One line describing what importing the NDS file would do. */
export function importSummary(entries: ImportEntry[]) {
  const n = (r: ImportResult) => entries.filter((e) => e.result === r).length
  const parts = [
    n('set') && (n('set') === 1 ? '1 Nummer wird gesetzt' : `${n('set')} Nummern werden gesetzt`),
    n('same') && `${n('same')} schon eingetragen`,
    n('conflict') && `${n('conflict')} mit anderer Nummer (bleiben unverändert)`,
    n('taken') && `${n('taken')} Nummer${n('taken') === 1 ? '' : 'n'} schon bei anderen Personen (bleiben unverändert)`,
    n('unmatched') && `${n('unmatched')} nicht gefunden`,
    n('ambiguous') && `${n('ambiguous')} nicht eindeutig`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Die Datei enthält keine Personen mit Nummer.'
}

// The J+S number import computed in the web (ADR 0020 decision 6); the rules and cases of apps/api/src/nds.ts (`parseTeilnehmende`, the import route).
const JS = /^\d{4,10}$/
const norm = (s: string) => s.replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Reads CSV with quotes: `"` quotes a field, `""` is a quote inside it, and line breaks inside quotes are kept. */
function parseCsv(text: string, sep: string) {
  const rows: string[][] = []
  let row: string[] = [], f = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch !== '"') f += ch; else if (text[i + 1] === '"') { f += '"'; i++ } else q = false }
    else if (ch === '"') q = true
    else if (ch === sep) { row.push(f); f = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = '' }
    else f += ch
  }
  if (f || row.length) rows.push([...row, f])
  return rows
}

/** Only PERSONENNUMMER, NAME and VORNAME are read; everything else in the file is dropped. Throws `validation` when a column is missing. */
export function parseTeilnehmende(bytes: Uint8Array) {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } // Also strips a byte order mark.
  catch { text = new TextDecoder('windows-1252').decode(bytes) } // Excel re-saves the file as Windows-1252.
  const rows = [';', '\t', ','].map((s) => parseCsv(text, s)).reduce((best, t) => ((t[0]?.length ?? 0) > (best[0]?.length ?? 0) ? t : best))
  const head = (rows[0] ?? []).map((h) => h.trim().toUpperCase())
  const [iNr, iName, iFirst] = ['PERSONENNUMMER', 'NAME', 'VORNAME'].map((c) => head.indexOf(c))
  if (iNr < 0 || iName < 0 || iFirst < 0) throw new Error('validation')
  const seen = new Set<string>()
  const out: { first: string; last: string; jsNumber: string }[] = []
  for (const r of rows.slice(1)) {
    const [nr, last, first] = [r[iNr], r[iName], r[iFirst]].map((v) => (v ?? '').trim())
    if ((!last && !first) || !JS.test(nr) || seen.has(nr)) continue
    seen.add(nr)
    out.push({ first, last, jsNumber: nr })
  }
  return out
}

/** What the import would do per line. A person whose name or number does not open (shown as unreadable) is never matched, and a number that does not open counts as another number, so it is never overwritten. */
export function matchImport(file: ReturnType<typeof parseTeilnehmende>, club: { id: string; name: string; firstName?: string; lastName?: string; jsNumber: string | null }[]): ImportEntry[] {
  const byName = new Map<string, typeof club>()
  for (const p of club) if (p.firstName !== undefined && p.lastName !== undefined && p.name !== UNREADABLE) { const k = norm(`${p.firstName} ${p.lastName}`); byName.set(k, [...(byName.get(k) ?? []), p]) }
  // The server refuses a clash of the blind index; the same digits are compared here to say it beforehand. A number that does not open has no digits and is left to the server.
  const digits = (n: string | null) => (n ?? '').normalize('NFKC').replace(/\D/g, '')
  const holder = new Set(club.map((p) => digits(p.jsNumber)).filter(Boolean))
  const taken = new Set<string>()
  return file.map((e) => {
    const hits = new Map([...(byName.get(norm(`${e.first} ${e.last}`)) ?? []), ...(byName.get(norm(`${e.last} ${e.first}`)) ?? [])].map((p) => [p.id, p]))
    const p = hits.size === 1 ? [...hits.values()][0] : undefined
    const result: ImportResult = !hits.size ? 'unmatched' : !p ? 'ambiguous' : p.jsNumber === e.jsNumber ? 'same' : p.jsNumber || taken.has(p.id) ? 'conflict' : holder.has(digits(e.jsNumber)) ? 'taken' : 'set'
    if (result === 'set') taken.add(p!.id)
    return { name: `${e.first} ${e.last}`.trim(), jsNumber: e.jsNumber, personId: p?.id ?? null, personName: p?.name ?? null, current: p?.jsNumber ?? null, result }
  })
}

// The AWK (Anwesenheitskontrolle) and the attendance sheet, built here from `GET /attendance/period` and the opened names (ADR 0020 decision 6); the rules and cases of buildAwk and buildSheet in apps/api/src/nds.ts.
export type PeriodEntry = {
  date: string; groupId: string; sessionId?: string | null; trainingId: string; dayKind: string; empty: boolean; skipped: boolean; cancelled: boolean
  groupSessionId?: string | null; facilityId?: string | null; start?: string | null; end?: string | null; plannedMinutes?: number | null
  courseIds: string[]; presentIds: string[]; leaders: { personId: string }[]
  rowId?: string | null; presentCt?: string | null
}
export type AttendancePeriod = { from: string; to: string; roster: { groupId: string; personId: string }[]; entries: PeriodEntry[] }
type Who = { id: string; name: string; firstName?: string; lastName?: string; jsNumber: string | null }
/** The opened lists the files take names from. `course` keeps the sessions the course covers; `place` is its NDS place (ORT), else the facility name. */
export type ExportNames = { people: Who[]; groups: Map<string, string>; trainings: Map<string, string>; facilities: Map<string, string> }
export type ExportOptions = { groupId?: string; course?: { id: string; place?: string | null } }
export type ExportWarning = { personId: string; name: string; issue: 'missing' | 'invalid' }

/** Durations of the BASPO (Federal Office of Sport) specification; a length is rounded to the nearest, a tie goes down. */
const BASPO = [45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300]
export const baspoMinutes = (m: number) => BASPO.reduce((best, d) => (Math.abs(d - m) < Math.abs(best - m) ? d : best))
const cleanText = (s: string) => s.replace(/[;"\r\n]/g, ' ').trim()
const cmp = (a: string, b: string) => a.localeCompare(b, 'de')
const who = (n: ExportNames, id: string): Who => n.people.find((p) => p.id === id) ?? { id, name: UNREADABLE, jsNumber: null }
const covered = (e: PeriodEntry, o: ExportOptions) => !o.course || (!!e.sessionId && e.courseIds.includes(o.course.id))

/** Distinct people present on Training days in the course's sessions who led none of them; the server's count of the export preview. */
export function participantCount(p: AttendancePeriod, courseId: string) {
  const es = p.entries.filter((e) => covered(e, { course: { id: courseId } }))
  const lead = new Set(es.flatMap((e) => e.leaders.map((l) => l.personId)))
  return new Set(es.filter((e) => e.groupSessionId && !e.cancelled && e.dayKind === 'Training').flatMap((e) => e.presentIds).filter((id) => !lead.has(id))).size
}

/** Lines (already formatted) and the people left out: recorded, not empty, not cancelled group sessions on a Training day, merged by date, start and hall. */
export function buildAwk(p: AttendancePeriod, n: ExportNames, o: ExportOptions = {}) {
  const acts = p.entries
    .filter((e) => e.sessionId && e.groupSessionId && e.facilityId && !e.empty && !e.skipped && !e.cancelled && e.dayKind === 'Training' && covered(e, o))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start ?? '') < (b.start ?? '') ? -1 : (a.start ?? '') > (b.start ?? '') ? 1 : a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : 0))
  const byKey = new Map<string, { date: string; start: string; minutes: number; hall: string; es: PeriodEntry[] }>()
  for (const e of acts) {
    const hall = o.course?.place ?? n.facilities.get(e.facilityId!) ?? UNREADABLE
    const k = `${e.date}|${e.start}|${hall}`
    byKey.set(k, byKey.get(k) ?? { date: e.date, start: e.start!, minutes: e.plannedMinutes!, hall, es: [] })
    byKey.get(k)!.es.push(e)
  }
  const used = new Map<string, Who>()
  const lines: string[] = []
  for (const k of [...byKey.keys()].sort()) {
    const a = byKey.get(k)!
    const guests = new Set(a.es.flatMap((e) => e.presentIds))
    if (!guests.size || (o.groupId && !a.es.some((e) => e.groupId === o.groupId))) continue // An activity with nobody there is dropped.
    const lead = new Set(a.es.flatMap((e) => e.leaders.map((l) => l.personId)))
    for (const id of lead) guests.delete(id) // A coach gets one line, as Leiter/in.
    for (const [role, ids] of [['Leiter/in', lead], ['Teilnehmer/in', guests]] as const)
      for (const w of [...ids].map((id) => who(n, id)).sort((x, y) => cmp(x.name, y.name) || x.id.localeCompare(y.id))) {
        used.set(w.id, w)
        if (w.jsNumber && JS.test(w.jsNumber)) lines.push([w.jsNumber, role, `${a.date.slice(8)}.${a.date.slice(5, 7)}.${a.date.slice(0, 4)}`, 'Training', a.start, baspoMinutes(a.minutes), cleanText(a.hall)].join(';'))
      }
  }
  const warnings: ExportWarning[] = [...used.values()].flatMap((w): ExportWarning[] => (!w.jsNumber ? [{ personId: w.id, name: w.name, issue: 'missing' }] : !JS.test(w.jsNumber) ? [{ personId: w.id, name: w.name, issue: 'invalid' }] : []))
    .sort((x, y) => cmp(x.name, y.name) || x.issue.localeCompare(y.issue))
  return { lines, warnings }
}

/** Format of `apps/api/test/golden/awk-2026-03-02.csv`: BOM, CRLF after every line including the last. */
export const formatAwk = (lines: string[]) => '\ufeff' + ['PERSONENNUMMER;FUNKTION;DATUM;AKTIVITÄTSTYP;ZEIT;DAUER;ORT', ...lines].join('\r\n') + '\r\n'

const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
// A leading =, +, - or @ would run as a formula in Excel and Sheets.
const field = (s: string) => { const v = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v }
const SHEET_HEADER = ['Datum', 'Wochentag', 'Beginn', 'Ende', 'Training', 'Gruppe', 'Halle', 'Rolle', 'Nachname', 'Vorname', 'Status']

/** One row per person per recorded group session, leaders first; absent people come from the roster as it is now. */
export function buildSheet(p: AttendancePeriod, n: ExportNames, o: ExportOptions = {}) {
  type R = { gid: string; date: string; start: string; gname: string; role: number; last: string; first: string; id: string; cells: string[] }
  const out: R[] = []
  const add = (e: PeriodEntry, role: 0 | 1 | 2, label: string, w: Who | null, status: string) => {
    const first = w ? w.firstName ?? w.name : '', last = w ? w.lastName ?? '' : ''
    const cells = [e.date, WEEKDAY[new Date(`${e.date}T00:00:00Z`).getUTCDay()], e.start ?? '', e.end ?? '', n.trainings.get(e.trainingId) ?? UNREADABLE, n.groups.get(e.groupId) ?? UNREADABLE, (e.facilityId && n.facilities.get(e.facilityId)) || '', label, last, first, status]
    out.push({ gid: e.groupId, date: e.date, start: e.start ?? '', gname: cells[5], role, last, first, id: w?.id ?? '', cells })
  }
  for (const d of new Set(p.entries.map((e) => e.date))) {
    const all = p.entries.filter((e) => e.date === d)
    // A person present in any group that date is not absent from their own group, because a session may be recorded in another group.
    const attended = new Set(all.flatMap((e) => e.presentIds))
    const dayLeaders = new Set(all.flatMap((e) => e.leaders.map((l) => l.personId)))
    const day = all.filter((e) => covered(e, o))
    for (const e of day) {
      if (e.empty || e.cancelled) { add(e, 2, '', null, 'kein Training'); continue }
      if (e.skipped) { add(e, 2, '', null, 'nicht erfasst'); continue } // The saved leader rows below still appear.
      for (const id of e.presentIds) if (!dayLeaders.has(id)) add(e, 1, 'Turner:in', who(n, id), 'anwesend')
      for (const r of p.roster) if (r.groupId === e.groupId && !attended.has(r.personId) && !dayLeaders.has(r.personId)) add(e, 1, 'Turner:in', who(n, r.personId), 'abwesend')
    }
    for (const e of day) if (!e.empty && !e.cancelled) for (const l of e.leaders) add(e, 0, 'Leiter:in', who(n, l.personId), 'anwesend')
  }
  return out
    .filter((r) => !o.groupId || r.gid === o.groupId)
    .sort((a, b) => cmp(a.date, b.date) || cmp(a.start, b.start) || cmp(a.gname, b.gname) || a.role - b.role || cmp(a.last, b.last) || cmp(a.first, b.first) || cmp(a.id, b.id))
    .map((r) => r.cells)
}
/** Format of `apps/api/test/golden/sheet-2026-03-02.csv`: BOM, CRLF after every line including the last, a field quoted only when needed. */
export const formatSheet = (rows: string[][]) => '\ufeff' + [SHEET_HEADER, ...rows].map((r) => r.map(field).join(';')).join('\r\n') + '\r\n'

/** What the server did: it skips a person who got a number after the preview was made. */
export const appliedText = ({ set, skipped }: { set: number; skipped: number }) =>
  `${set === 1 ? '1 Nummer gesetzt' : `${set} Nummern gesetzt`}${skipped ? ` · ${skipped} übersprungen, inzwischen schon eingetragen` : ''}`
