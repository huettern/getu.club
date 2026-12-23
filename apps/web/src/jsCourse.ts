// Texts and checks for the J+S (Jugend und Sport) admin: courses, people in a course, season, NDS export.
import { addDays, formatDay } from './dates'

export type Season = { startMonth: number; startDay: number }
export type JsCourseTime = { trainingId: string; weekday: number; startTime: string }
export type JsCourse = { id: string; name: string; ndsNumber: string | null; place?: string; from: string; to: string; times: JsCourseTime[]; archived: boolean; people: number; missingNumbers: number }
export type CoursePerson = { personId: string; courseFunctionId?: string | null; name: string; inCourseAs: 'participant' | 'leiter' | 'hilfsleiter'; courseFunction?: 'leiter' | 'hilfsleiter'; groups: { id: string; name: string }[]; jsNumber: string | null }
export type ExportWarning = { kind: 'no_number' | 'no_leader' | 'not_recorded'; dates: string[]; groupId: string | null; groupName: string | null; people: { id: string; name: string }[] }
export type ExportPreview = {
  from: string; to: string; rows: number; uncoveredSessions: number; warnings: ExportWarning[]
  counts: { days: number; groups: number; participants: number; leaders: number; trainings: number; competitions: number; trainingDays: number; camps: number }
}

const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.']
const pad = (n: number) => String(n).padStart(2, '0')
/** Short German date, e.g. "1. Aug.". */
const dayMonth = (iso: string) => `${+iso.slice(8, 10)}. ${MONTHS[+iso.slice(5, 7) - 1]}`
/** German date with the year, e.g. "1. Aug. 2026". */
export const formatLong = (iso: string) => `${dayMonth(iso)} ${iso.slice(0, 4)}`

/** The first and last day of the season that contains `on`, and its label: "2026/27", or "2026" when the season is a calendar year. */
export function seasonRange(s: Season, on: string) {
  const y = +on.slice(0, 4)
  const first = (year: number) => `${year}-${pad(s.startMonth)}-${pad(s.startDay)}`
  const startYear = on >= first(y) ? y : y - 1
  const start = first(startYear)
  const end = addDays(first(startYear + 1), -1)
  const endYear = +end.slice(0, 4)
  return { start, end, label: endYear === startYear ? `${startYear}` : `${startYear}/${String(endYear).slice(2)}` }
}

/** The summary line under the season card. */
export const seasonText = (s: Season, on: string) => {
  const r = seasonRange(s, on)
  return `Endet am Tag davor: ${dayMonth(r.end)}. Aktuelle Saison ${r.label} · ${formatLong(r.start)} – ${formatLong(r.end)}.`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Summary of a course, e.g. «34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen» (days, groups, gymnasts, Leitungen). */
export const countsLine = (c: ExportPreview['counts']) =>
  [plural(c.days, 'Tag', 'Tage'), plural(c.groups, 'Gruppe', 'Gruppen'), plural(c.participants, 'Turner:in', 'Turner:innen'), plural(c.leaders, 'Leitung', 'Leitungen')].join(' · ')

/** The tiles of the export preview. Only the kinds that occurred are shown, because the NDS file (Nationale Datenbank Sport) holds only Trainings. */
export const kindTiles = (c: ExportPreview['counts']) =>
  ([[c.trainings, 'Trainings', false], [c.competitions, 'Wettkämpfe', true], [c.trainingDays, 'Trainingstage', true], [c.camps, c.camps === 1 ? 'Lagertag' : 'Lagertage', true]] as const)
    .filter(([n]) => n > 0).map(([n, label, skipped]) => ({ n, label, ...(skipped ? { note: 'nicht im Export' } : {}) }))

/** Joins the dates of a course into one label, e.g. "Mi, 18. Nov. 2026" or "Di, 3. Nov. und Fr, 6. Nov. 2026". The year is written once at the end, or on every date when the years differ. */
export const dateList = (dates: string[]) => {
  const years = new Set(dates.map((d) => d.slice(0, 4)))
  const list = years.size === 1 ? dates.map(formatDay) : dates.map((d) => `${formatDay(d)} ${d.slice(0, 4)}`)
  const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} und ${list[list.length - 1]}` : list[0] ?? ''
  return years.size === 1 ? `${text} ${[...years][0]}` : text
}

/** One warning of the export preview. */
export const warningText = (w: ExportWarning) =>
  w.kind === 'no_number' ? `${w.people.map((p) => p.name).join(', ')}: keine J+S-Nummer, werden weggelassen.`
  : w.kind === 'no_leader' ? `${dateList(w.dates)} · ${w.groupName}: keine Leitung erfasst.`
  : `${dateList(w.dates)} · ${w.groupName}: Training laut Plan, keine Anwesenheit erfasst.`

/** The link target of a warning: a missing number is fixed above, and the other warnings open the attendance of the first date. */
export const warningLink = (w: ExportWarning) => (w.kind === 'no_number' ? null : { label: 'In der Anwesenheit öffnen', to: `/anwesenheit?date=${w.dates[0]}` })

export const courseStatus = (c: Pick<JsCourse, 'missingNumbers'>) => (c.missingNumbers > 0 ? `${c.missingNumbers} fehlen` : 'Vollständig')

/** Summary of the people, e.g. «41 Personen · 5 Nummern fehlen» (5 numbers missing). */
export const peopleHead = (people: number, missing: number) =>
  `${plural(people, 'Person', 'Personen')} · ${missing === 0 ? 'alle Nummern vorhanden' : missing === 1 ? '1 Nummer fehlt' : `${missing} Nummern fehlen`}`

export const ROLE_IN_COURSE: Record<CoursePerson['inCourseAs'], string> = { participant: 'Turner:in', leiter: 'Leitung', hilfsleiter: 'Hilfsleitung' }

/** The error text, or '' when the text can be saved as a J+S number. An empty text clears the number. */
export const numberError = (v: string) => (v.trim() === '' || /^\d{4,10}$/.test(v.trim()) ? '' : '4 bis 10 Ziffern.')

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
export const timeKey = (t: JsCourseTime) => `${t.trainingId}|${t.weekday}|${t.startTime}`
export const timeLabel = (t: Pick<JsCourseTime, 'weekday' | 'startTime'>) => `${WEEKDAYS[t.weekday - 1]} ${t.startTime}`

/** Names of the trainings a course covers, in the order of the training list. */
export const trainingNames = (times: JsCourseTime[], trainings: { id: string; name: string }[]) => trainings.filter((t) => times.some((x) => x.trainingId === t.id)).map((t) => t.name).join(', ')

/** The current training times of a training (one per weekday and start time), plus selected ones that are no longer in the plan (`gone`), sorted by weekday and start time. */
export const trainingTimeOptions = (training: { id: string; times: { weekday: number; startTime: string }[] }, selected: JsCourseTime[]) => {
  const all = new Map<string, JsCourseTime & { gone: boolean }>()
  for (const t of training.times) all.set(timeKey({ trainingId: training.id, ...t }), { trainingId: training.id, weekday: t.weekday, startTime: t.startTime, gone: false })
  for (const t of selected) if (t.trainingId === training.id && !all.has(timeKey(t))) all.set(timeKey(t), { ...t, gone: true })
  return [...all.values()].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
}

/** Adds or removes one time, or all the given times at once when `on` is given (the «alle» action of a training). */
export const toggleTimes = (selected: JsCourseTime[], these: JsCourseTime[], on: boolean) => {
  const keys = new Set(these.map(timeKey))
  return on ? [...selected, ...these.filter((t) => !selected.some((s) => timeKey(s) === timeKey(t)))] : selected.filter((s) => !keys.has(timeKey(s)))
}

/** The hint under the download buttons: the NDS file needs the place (ORT). */
export const PLACE_HINT = 'Für die NDS-Datei fehlt der Ort. Trage ihn oben im Kurs ein.'

/** The warning of the preview about planned sessions that no course covers, or ''. */
export const uncoveredText = (n: number) => (n === 0 ? '' : n === 1 ? '1 geplantes Training liegt in keinem Kurs und fehlt im Export.' : `${n} geplante Trainings liegen in keinem Kurs und fehlen im Export.`)

/** The default export period: from the course start to its end, or until today while the course is still running. */
export const exportBounds = (c: Pick<JsCourse, 'from' | 'to'>, today: string) => ({ from: c.from, to: c.to < today ? c.to : today })

/** The error text, or '' when the period can be exported: inside the course, not in the future, and at most 365 days long. */
export const exportRangeError = (c: Pick<JsCourse, 'from' | 'to'>, from: string, to: string, today: string) =>
  !from || !to ? 'Wähle Start- und Enddatum.'
  : from > to ? 'Das Startdatum liegt nach dem Enddatum.'
  : from < c.from || to > c.to ? 'Der Zeitraum liegt ausserhalb des Kurses.'
  : to > today ? 'Das Enddatum liegt in der Zukunft.'
  : addDays(from, 365) < to ? 'Der Zeitraum ist länger als ein Jahr.' : ''

export const exportUrl = (id: string, format: 'nds' | 'sheet', from: string, to: string) => `/api/v2/js/courses/${id}/export.csv?format=${format}&from=${from}&to=${to}`

/** The course's people, optionally only those without a number. A row that was just filled stays while `keep` holds its id. */
export const shownPeople = (people: CoursePerson[], onlyGaps: boolean, keep: ReadonlySet<string>) => (onlyGaps ? people.filter((p) => !p.jsNumber || keep.has(p.personId)) : people)

/** The new course form starts with the current season. */
export const newCourseDefaults = (s: Season, today: string) => {
  const r = seasonRange(s, today)
  return { from: r.start, to: r.end }
}
