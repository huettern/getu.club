// Texts and checks for Admin › J+S (courses, people in a course, season, NDS export). Mirrored in Android `logic/JsCourse.kt` with the same test cases.
import { addDays, formatDay } from './dates'

export type Season = { startMonth: number; startDay: number }
export type JsCourse = { id: string; name: string; ndsNumber: string | null; from: string; to: string; groupIds: string[]; archived: boolean; people: number; missingNumbers: number }
export type CoursePerson = { personId: string; name: string; inCourseAs: 'participant' | 'leiter' | 'hilfsleiter'; groups: { id: string; name: string }[]; jsNumber: string | null }
export type ExportWarning = { kind: 'no_number' | 'no_leader' | 'not_recorded'; dates: string[]; groupId: string | null; groupName: string | null; people: { id: string; name: string }[] }
export type ExportPreview = {
  from: string; to: string; rows: number; warnings: ExportWarning[]
  counts: { days: number; groups: number; participants: number; leaders: number; trainings: number; competitions: number; trainingDays: number; camps: number }
}

const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.']
const pad = (n: number) => String(n).padStart(2, '0')
/** "1. Aug." */
const dayMonth = (iso: string) => `${+iso.slice(8, 10)}. ${MONTHS[+iso.slice(5, 7) - 1]}`
/** "1. Aug. 2026" */
export const formatLong = (iso: string) => `${dayMonth(iso)} ${iso.slice(0, 4)}`

/** First and last day of the season that contains `on`, and its label: "2026/27", or "2026" when it is a calendar year. */
export function seasonRange(s: Season, on: string) {
  const y = +on.slice(0, 4)
  const first = (year: number) => `${year}-${pad(s.startMonth)}-${pad(s.startDay)}`
  const startYear = on >= first(y) ? y : y - 1
  const start = first(startYear)
  const end = addDays(first(startYear + 1), -1)
  const endYear = +end.slice(0, 4)
  return { start, end, label: endYear === startYear ? `${startYear}` : `${startYear}/${String(endYear).slice(2)}` }
}

/** The line under the season card. */
export const seasonText = (s: Season, on: string) => {
  const r = seasonRange(s, on)
  return `Endet am Tag davor: ${dayMonth(r.end)}. Aktuelle Saison ${r.label} · ${formatLong(r.start)} – ${formatLong(r.end)}.`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** «34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen» */
export const countsLine = (c: ExportPreview['counts']) =>
  [plural(c.days, 'Tag', 'Tage'), plural(c.groups, 'Gruppe', 'Gruppen'), plural(c.participants, 'Turner:in', 'Turner:innen'), plural(c.leaders, 'Leitung', 'Leitungen')].join(' · ')

/** The tiles of the preview: only the kinds that occurred; the NDS file holds only Trainings. */
export const kindTiles = (c: ExportPreview['counts']) =>
  ([[c.trainings, 'Trainings', false], [c.competitions, 'Wettkämpfe', true], [c.trainingDays, 'Trainingstage', true], [c.camps, c.camps === 1 ? 'Lagertag' : 'Lagertage', true]] as const)
    .filter(([n]) => n > 0).map(([n, label, skipped]) => ({ n, label, ...(skipped ? { note: 'nicht im Export' } : {}) }))

/** "Mi, 18. Nov. 2026", "Di, 3. Nov. und Fr, 6. Nov. 2026": the year once at the end, or on every date when they differ. */
export const dateList = (dates: string[]) => {
  const years = new Set(dates.map((d) => d.slice(0, 4)))
  const list = years.size === 1 ? dates.map(formatDay) : dates.map((d) => `${formatDay(d)} ${d.slice(0, 4)}`)
  const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} und ${list[list.length - 1]}` : list[0] ?? ''
  return years.size === 1 ? `${text} ${[...years][0]}` : text
}

/** One warning of the export preview, as in the board. */
export const warningText = (w: ExportWarning) =>
  w.kind === 'no_number' ? `${w.people.map((p) => p.name).join(', ')}: keine J+S-Nummer, werden weggelassen.`
  : w.kind === 'no_leader' ? `${dateList(w.dates)} · ${w.groupName}: keine Leitung erfasst.`
  : `${dateList(w.dates)} · ${w.groupName}: Training laut Plan, keine Anwesenheit erfasst.`

/** Where the warning links to: a missing number is fixed above, the rest in the attendance of the first date. */
export const warningLink = (w: ExportWarning) => (w.kind === 'no_number' ? null : { label: 'In der Anwesenheit öffnen', to: `/anwesenheit?date=${w.dates[0]}` })

export const courseStatus = (c: Pick<JsCourse, 'missingNumbers'>) => (c.missingNumbers > 0 ? `${c.missingNumbers} fehlen` : 'Vollständig')

/** «41 Personen · 5 Nummern fehlen» */
export const peopleHead = (people: number, missing: number) =>
  `${plural(people, 'Person', 'Personen')} · ${missing === 0 ? 'alle Nummern vorhanden' : missing === 1 ? '1 Nummer fehlt' : `${missing} Nummern fehlen`}`

export const ROLE_IN_COURSE: Record<CoursePerson['inCourseAs'], string> = { participant: 'Turner:in', leiter: 'Leitung', hilfsleiter: 'Hilfsleitung' }

/** '' when the text can be saved as a J+S number (empty clears it). */
export const numberError = (v: string) => (v.trim() === '' || /^\d{4,10}$/.test(v.trim()) ? '' : '4 bis 10 Ziffern.')

/** Names of the course's groups in the order of the group list. */
export const groupNames = (ids: string[], groups: { id: string; name: string }[]) => groups.filter((g) => ids.includes(g.id)).map((g) => g.name).join(', ')

/** Default period of an export: the course start to its end, or today when the course is still running. */
export const exportBounds = (c: Pick<JsCourse, 'from' | 'to'>, today: string) => ({ from: c.from, to: c.to < today ? c.to : today })

/** '' when the period can be exported (inside the course, not in the future, at most 365 days). */
export const exportRangeError = (c: Pick<JsCourse, 'from' | 'to'>, from: string, to: string, today: string) =>
  !from || !to ? 'Wähle Start- und Enddatum.'
  : from > to ? 'Das Startdatum liegt nach dem Enddatum.'
  : from < c.from || to > c.to ? 'Der Zeitraum liegt ausserhalb des Kurses.'
  : to > today ? 'Das Enddatum liegt in der Zukunft.'
  : addDays(from, 365) < to ? 'Der Zeitraum ist länger als ein Jahr.' : ''

export const exportUrl = (id: string, format: 'nds' | 'sheet', from: string, to: string) => `/api/v2/js/courses/${id}/export.csv?format=${format}&from=${from}&to=${to}`

/** The course's people, optionally only those without a number (rows that were just filled stay while `keep` holds their id). */
export const shownPeople = (people: CoursePerson[], onlyGaps: boolean, keep: ReadonlySet<string>) => (onlyGaps ? people.filter((p) => !p.jsNumber || keep.has(p.personId)) : people)

/** The new course form starts with the current season. */
export const newCourseDefaults = (s: Season, today: string) => {
  const r = seasonRange(s, today)
  return { from: r.start, to: r.end }
}
