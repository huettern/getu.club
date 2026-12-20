import { GroupSession, Tasks } from './api'
import { groupByDate } from './dates'

export type Phase = 'upcoming' | 'running' | 'over'
type Gap = Tasks['attendance'][number]

/** Where a session stands at `nowDate` / `nowTime` (YYYY-MM-DD, HH:mm): the start is running, the end is over. */
export const phaseOf = (date: string, start: string, end: string, nowDate: string, nowTime: string): Phase => {
  const now = `${nowDate}T${nowTime}`
  return now < `${date}T${start}` ? 'upcoming' : now < `${date}T${end}` ? 'running' : 'over'
}

/** Label of the training card on the Start page. «Vorbei» (over) asks for the attendance only when the club has the attendance feature. */
export const nextLabel = (phase: Phase, isToday: boolean, attendance: boolean) =>
  phase === 'running' ? 'Läuft gerade' : phase === 'over' ? (attendance ? 'Vorbei – Anwesenheit erfassen' : 'Vorbei') : `Nächstes Training${isToday ? ' · heute' : ''}`

/** Open attendances grouped by date in API order, with the caller's own groups (`mine`) first within a day. `onlyMine` keeps only those. */
export const groupGaps = (gaps: Gap[], onlyMine: boolean): [string, Gap[]][] =>
  groupByDate(onlyMine ? gaps.filter((t) => t.mine) : gaps, (t) => t.date).map(([d, l]) => [d, [...l].sort((a, b) => +!!b.mine - +!!a.mine)])

/** The Leitung of a group: names (the user's own name shows as «Du», German for you) and the number of open slots. */
export const coachParts = (g: GroupSession, meId: string, endTime = '24:00') => ({
  names: g.slots.flatMap((x) => (x.person ? [x.person.id === meId ? 'Du' : x.person.name] : [])),
  untils: g.slots.flatMap((x) => (x.person && x.until && x.until < endTime ? [`${x.person.id === meId ? 'Du' : x.person.name} nur bis ${x.until}`] : [])),
  open: g.slots.filter((x) => !x.person).length,
})

/** The group name on the Start page: «Name – Stufe» (Stufe = level), or just the name when there is no level. */
export const groupLabel = (g: { name: string; level?: string }) => (g.level ? `${g.name} – ${g.level}` : g.name)

/** Consecutive rows of the same time slot, so the time is shown once per slot. */
export const slotGroups = <T extends { session: { startTime: string; endTime: string } }>(rows: T[]) =>
  rows.reduce<{ time: string; rows: T[] }[]>((acc, r) => {
    const time = `${r.session.startTime}–${r.session.endTime}`
    const last = acc[acc.length - 1]
    return last?.time === time ? (last.rows.push(r), acc) : [...acc, { time, rows: [r] }]
  }, [])

/** Mirrors the API's `too_late` rule: a Leitung can be released only more than 48 hours before the session starts. */
export const canUndo = (date: string, startTime: string, now = new Date()) =>
  new Date(`${date}T${startTime}:00`).getTime() - now.getTime() > 48 * 3600_000
