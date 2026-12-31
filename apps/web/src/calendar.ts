import type { CalendarEntry, CalendarKind, Day } from './api'
import { addDays, formatShort, today } from './dates'
import { hasEnded } from './leiterplanung'

export const KINDS: [CalendarKind, string][] = [
  ['school_holidays', 'Schulferien'], ['public_holiday', 'Feiertag'], ['facility_closed', 'Halle gesperrt'], ['competition', 'Wettkampf'], ['event', 'Anlass'],
]
/** Holidays default to «Kein Training» (no training, so the trainings are skipped when generating). The other kinds keep their own effect. */
export const defaultNoTraining = (k: CalendarKind) => k === 'school_holidays' || k === 'public_holiday'
export type Period = 'upcoming' | 'past' | 'all'

/** The «Gilt für» (applies to) select value: `all`, `t:<trainingId>` for one training, `h:<facilityId>` for one facility, or `groups` for single groups. */
export const scopeValue = (e: Pick<CalendarEntry, 'trainingId' | 'facilityId' | 'groupIds'>) => (e.groupIds?.length ? 'groups' : e.trainingId ? 't:' + e.trainingId : e.facilityId ? 'h:' + e.facilityId : 'all')
/** The inverse of scopeValue. It always sends all three, so switching the scope clears the others; `groupIds` counts only for `groups`. */
export const scopeBody = (v: string, groupIds: string[] = []) => ({ trainingId: v.startsWith('t:') ? v.slice(2) : null, facilityId: v.startsWith('h:') ? v.slice(2) : null, groupIds: v === 'groups' ? groupIds : [] })

export const filterEntries = (list: CalendarEntry[], period: Period, kind: CalendarKind | '', today: string) =>
  list.filter((e) => (period === 'all' || (period === 'past' ? e.to < today : e.to >= today)) && (!kind || e.kind === kind))

/** «8. bis 19. Feb. 2027»: the month and year of the first day are left out where the last day has the same. */
export const rangeLabel = (from: string, to: string) => {
  const [a, b] = [formatShort(from), formatShort(to)]
  if (from === to) return b
  const first = from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}.` : from.slice(0, 4) === to.slice(0, 4) ? a.slice(0, -5) : a
  return `${first} bis ${b}`
}

/** The date ranges to ask `GET /plan` for, at most 31 days each, from today on: past days are never cancelled. */
export function planChunks(from: string, to: string, now = new Date()) {
  const chunks: [string, string][] = []
  // shortcut: 24 calls (two years) at most, so a mistyped year cannot send thousands; raise it if a plan ever reaches further.
  for (let a = from > today(now) ? from : today(now); a <= to && chunks.length < 24; a = addDays(a, 31)) chunks.push([a, addDays(a, 30) < to ? addDays(a, 30) : to])
  return chunks
}

/** A training, or one group of it, that «Ja, absagen» cancels; `led` means a coach holds a slot. */
export type Target = { id: string; group: boolean; date: string; led: boolean }

/** The planned, not yet ended sessions in the entry's scope; an entry limited to groups targets their group sessions (same scope rule as `GET /calendar/affected`). */
export function targets(days: Day[], scope: Pick<CalendarEntry, 'trainingId' | 'facilityId' | 'groupIds'>, from: string, to: string, now = new Date()): Target[] {
  const led = (g: Day['sessions'][number]['groups'][number]) => g.slots.some((x) => x.person)
  return days.filter((d) => d.date >= from && d.date <= to).flatMap((d) => d.sessions.flatMap((s): Target[] => {
    if (s.status !== 'planned' || hasEnded(d.date, s.endTime, now)) return []
    const groups = s.groups.filter((g) => g.status === 'planned')
    if (scope.groupIds?.length) return groups.filter((g) => scope.groupIds!.includes(g.group.id)).map((g) => ({ id: g.id, group: true, date: d.date, led: led(g) }))
    if ((scope.trainingId && scope.trainingId !== s.training.id) || (scope.facilityId && scope.facilityId !== s.facility.id)) return []
    return [{ id: s.id, group: false, date: d.date, led: groups.some(led) }]
  }))
}
