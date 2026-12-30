import { next } from '../../../packets/getu/plan'
import manifest from '../../../packets/getu/manifest.json'
import { Day, ResourceCode, GroupSession, Session } from './api'
import { addDays, formatDay, formatWeek, isoWeek, mondayOf } from './dates'

export type Filter = 'all' | 'mine' | (string & {}) // Any other value is a training id.

/** Resource codes in manifest order (`BA`, `RE`, ...), the same codes the API sends. */
export const RESOURCE_CODES = manifest.resourceTypes.map((r) => r.code)
export const abbr = (c: ResourceCode) => c.toUpperCase()
/** Full name of an apparatus code, in any letter case. Undefined for an unknown code. */
export const apparatusName = (c: string): string | undefined => (manifest.terms.de as Record<string, string>)['resource.' + c.toUpperCase()]
export const DNAME = new Map(RESOURCE_CODES.map((c) => [c, apparatusName(c) ?? c]))
export const LEGEND_NOTE = '– = kein Training, frei = Training ohne Geräteplan.'

/** Label for the range of the two-week table and its navigator, e.g. "KW 48–49 · 23. Nov.–6. Dez." (KW = Kalenderwoche, calendar week). */
export const tableRange = (now: string) => {
  const m = mondayOf(now)
  const end = addDays(m, 13)
  return `KW ${isoWeek(m)}–${isoWeek(end)} · ${formatDay(m).slice(4)}–${formatDay(end).slice(4)}`
}

export const filterDays = (days: Day[], f: Filter, meId: string): Day[] =>
  f === 'all'
    ? days
    : days.map((d) => ({
        ...d,
        sessions: d.sessions.flatMap((s) => {
          if (f !== 'mine') return s.training.id === f ? [s] : []
          const groups = s.groups.filter((g) => g.slots.some((x) => x.person?.id === meId))
          return groups.length ? [{ ...s, groups }] : []
        }),
      }))

/** Column order of the trainings: earliest start first, then by name, because the plan has no `pos` (position) field. */
export const byStart = (a: { start: string; name: string }, b: { start: string; name: string }) =>
  a.start.localeCompare(b.start) || a.name.localeCompare(b.name, 'de', { numeric: true })

/** A calendar entry as the plan names it, with the groups it is limited to (ADR 0029). */
export const calendarText = (c: { label: string; noTraining: boolean; groups?: { name: string }[] }) => {
  const g = c.groups?.map((x) => x.name).join(', ')
  return !g ? c.label : c.noTraining ? `${c.label}: kein Training für ${g}` : `${c.label} (${g})`
}

export type Cell = { kind: 'none' } | { kind: 'cancelled' } | { kind: 'ok'; resources: ResourceCode[] }
export type Row = { date: string; notes: string[]; closed: string | null; cells: Map<string, Cell> }
export type TableTrainings = { id: string; start: string; name: string; time: string; groups: { id: string; name: string; level: string; color?: string | null }[] }[]

/** The columns (trainings with their groups, in order of appearance) and the rows of the current and the next ISO week. */
export function buildTable(days: Day[], now: string) {
  const trainings = new Map<string, TableTrainings[number]>()
  for (const d of days)
    for (const s of d.sessions) {
      const t = trainings.get(s.training.id) ?? { id: s.training.id, start: s.startTime, name: s.training.name, time: `${s.startTime}–${s.endTime}`, groups: [] }
      if (s.startTime < t.start) (t.start = s.startTime), (t.time = `${s.startTime}–${s.endTime}`)
      for (const g of s.groups) {
        const known = t.groups.find((x) => x.id === g.group.id)
        if (!known) t.groups.push({ id: g.group.id, name: g.group.name, level: g.group.level, color: g.group.color })
      }
      trainings.set(t.id, t)
    }
  const rowOf = (d: Day): Row | null => {
    const off = d.sessions.length === 0 ? (d.calendar.find((c) => c.noTraining && !c.groups?.length) ?? d.calendar.find((c) => c.noTraining)) : undefined
    const closed = off ? calendarText(off) : null
    if (d.sessions.length === 0 && !closed) return null
    const cells = new Map<string, Cell>()
    for (const s of d.sessions)
      for (const g of s.groups)
        cells.set(g.group.id, s.status === 'cancelled' || g.status === 'cancelled' ? { kind: 'cancelled' } : { kind: 'ok', resources: g.resources })
    // An entry without training is a note only when it leaves some groups of a training day out.
    const notes = d.calendar.filter((c) => !c.noTraining || (d.sessions.length > 0 && !!c.groups?.length)).map(calendarText)
    return { date: d.date, notes, closed, cells }
  }
  const monday = mondayOf(now)
  const weeks = [monday, addDays(monday, 7)].map((m) => ({
    label: `KW ${isoWeek(m)} · ${formatWeek(m)}`,
    rows: days.filter((d) => mondayOf(d.date) === m).flatMap((d) => rowOf(d) ?? []),
  }))
  return { trainings: [...trainings.values()].sort(byStart), weeks }
}

export type RotCell = { cell: Cell; gsId: string | null; mine: boolean }
export type Rotated = {
  weeks: { label: string; span: number }[]
  dates: { date: string; closed: string | null }[]
  trainings: { id: string; name: string; time: string; groups: { id: string; name: string; cells: RotCell[] }[] }[]
}

/** Phone table: trainings, then groups, then one cell per date column. `onlyMine` keeps only the groups where `meId` holds a slot on any of the dates. */
export function buildRotated(days: Day[], now: string, meId: string, onlyMine = false): Rotated {
  const t = buildTable(days, now)
  const rows = t.weeks.flatMap((w) => w.rows)
  const dates = rows.map((r) => ({ date: r.date, closed: r.closed }))
  const info = new Map<string, { gsId: string; mine: boolean }>() // Keyed by date and group id.
  const times = new Map<string, Map<string, string>>() // Keyed by training id, then weekday, with a time range like "18:00–20:00".
  const mineGroups = new Set<string>()
  for (const d of days.filter((d) => dates.some((x) => x.date === d.date)))
    for (const s of d.sessions) {
      const wd = formatDay(d.date).slice(0, 2)
      times.set(s.training.id, (times.get(s.training.id) ?? new Map()).set(wd, `${s.startTime}–${s.endTime}`))
      for (const g of s.groups) {
        const mine = g.slots.some((x) => x.person?.id === meId)
        if (mine) mineGroups.add(g.group.id)
        info.set(`${d.date}|${g.group.id}`, { gsId: g.id, mine })
      }
    }
  const colDays = new Set(dates.map((x) => formatDay(x.date).slice(0, 2)))
  const timeLabel = (id: string) => {
    const m = times.get(id) ?? new Map<string, string>()
    const distinct = new Set(m.values())
    return distinct.size === 1 && m.size === colDays.size ? [...distinct][0] : [...m].map(([wd, v]) => `${wd} ${v}`).join(' · ')
  }
  return {
    weeks: t.weeks.filter((w) => w.rows.length).map((w) => ({ label: `KW ${isoWeek(mondayOf(w.rows[0].date))}`, span: w.rows.length })),
    dates,
    trainings: t.trainings.flatMap((x) => {
      const groups = x.groups
        .filter((g) => !onlyMine || mineGroups.has(g.id))
        .map((g) => ({
          id: g.id,
          name: g.name,
          cells: rows.map((r): RotCell => ({ cell: r.cells.get(g.id) ?? { kind: 'none' }, gsId: info.get(`${r.date}|${g.id}`)?.gsId ?? null, mine: info.get(`${r.date}|${g.id}`)?.mine ?? false })),
        }))
      return groups.length ? [{ id: x.id, name: x.name, time: timeLabel(x.id), groups }] : []
    }),
  }
}

/** The user's planned group sessions from `now` on, in time order. */
export function myUpcoming(days: Day[], now: string, meId: string) {
  const out: { day: Day; session: Session; group: GroupSession }[] = []
  for (const day of days.filter((d) => d.date >= now).sort((a, b) => a.date.localeCompare(b.date)))
    for (const session of [...day.sessions].sort((a, b) => a.startTime.localeCompare(b.startTime)))
      for (const group of session.groups)
        if (session.status === 'planned' && group.status === 'planned' && group.slots.some((x) => x.person?.id === meId)) out.push({ day, session, group })
  return out
}

/** The user's next planned group session from `now` on. */
export const nextTraining = (days: Day[], now: string, meId: string) => myUpcoming(days, now, meId)[0] ?? null

/** The first date from `now` with a planned group session, with every planned group of it in time order. */
export function nextTrainingDay(days: Day[], now: string) {
  for (const day of days.filter((d) => d.date >= now).sort((a, b) => a.date.localeCompare(b.date))) {
    const rows = [...day.sessions].sort((a, b) => a.startTime.localeCompare(b.startTime)).flatMap((session) =>
      session.status === 'planned' ? session.groups.filter((g) => g.status === 'planned').map((group) => ({ session, group })) : [])
    if (rows.length) return { day, rows }
  }
  return null
}

/** Mirrors the API's `already_coaching` rule: an open slot, and the user holds no slot in any session of that day that overlaps it (the same session included). */
export const canTake = (day: Day, s: Session, g: GroupSession, meId: string) =>
  s.status === 'planned' && g.status === 'planned' && g.slots.some((x) => !x.person) &&
  !day.sessions.some((x) => x.startTime < s.endTime && x.endTime > s.startTime && x.groups.some((y) => y.slots.some((z) => z.person?.id === meId)))

/** The set a group gets after `last` (its previous set): `perSession` entries of the ring after the last code held, clamped to the ring length; the ring start when `last` is unknown or not in the ring. Same rule as the API generator. */
export const nextSet = (rotation: string[], perSession: number, last?: string[]) => next({ rotation, perSession: Math.min(Math.max(0, perSession), rotation.length) }, last)

/** Returns each group's apparatus set at its last held training, which is a planned session and group dated before `now`. */
// shortcut: held means a date before today, so a training earlier today does not count; upgrade when the API reports held sessions.
export function lastHeld(days: Day[], now: string) {
  const out = new Map<string, string[]>()
  for (const d of [...days].filter((d) => d.date < now).sort((a, b) => a.date.localeCompare(b.date)))
    for (const s of [...d.sessions].sort((a, b) => a.startTime.localeCompare(b.startTime)))
      for (const g of s.groups) if (s.status === 'planned' && g.status === 'planned' && g.resources.length) out.set(g.group.id, g.resources)
  return out
}

/** Returns the number of equipment clashes on the first date from `now` where the training has a planned session, or null when it has none. */
// shortcut: a training that already ended today still counts as the next one; upgrade together with the held rule above.
export function nextClashes(days: Day[], now: string, trainingId: string, trainingName: string) {
  const d = [...days].sort((a, b) => a.date.localeCompare(b.date)).find((x) => x.date >= now && x.sessions.some((s) => s.training.id === trainingId && s.status === 'planned'))
  return d ? d.clashes.filter((c) => c.groups.some((g) => (g.trainingId ? g.trainingId === trainingId : g.training === trainingName))).length : null
}

/** The next `count` trainings on or after `from` (by date, then start time) with the apparatus each would get, continuing after the set `last`. */
export function previewOccurrences(times: { weekday: number; startTime: string }[], rotation: string[], perSession: number, from: string, last?: string[], count = 4) {
  let prev = last
  const out: { date: string; startTime: string; codes: string[] }[] = []
  for (let d = 0; times.length && out.length < count; d++) {
    const date = addDays(from, d)
    const weekday = ((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1
    for (const t of times.filter((x) => x.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime)))
      if (out.length < count) out.push({ date, startTime: t.startTime, codes: (prev = nextSet(rotation, perSession, prev)) })
  }
  return out
}

/** Label for a hall's apparatus, e.g. "Je 1× Barren, Reck · kein SSB" (SSB = Schulstufenbarren). Apparatus are grouped by count, most first, codes in manifest order, and the zero ones are written as «kein {ABBR}». `none` lists those codes for a tooltip. */
export function hallSummary(resources: Record<string, number>, codes: string[], name: (c: string) => string) {
  const by = new Map<number, string[]>()
  for (const c of codes) if (resources[c] > 0) by.set(resources[c], [...(by.get(resources[c]) ?? []), name(c)])
  const have = [...by].sort((a, b) => b[0] - a[0]).map(([n, names]) => `${by.size === 1 ? 'Je ' : ''}${n}× ${names.join(', ')}`)
  const none = codes.filter((c) => !(resources[c] > 0))
  const parts = have.length ? have : ['Keine Geräte']
  if (have.length && none.length) parts.push(`kein ${none.map((c) => c.toUpperCase()).join(', ')}`)
  return { text: parts.join(' · '), none }
}
