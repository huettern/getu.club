import type { CalendarEntry, CalendarKind } from './api'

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
