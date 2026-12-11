import type { CalendarEntry, CalendarKind } from './api'

export const KINDS: [CalendarKind, string][] = [
  ['school_holidays', 'Schulferien'], ['public_holiday', 'Feiertag'], ['facility_closed', 'Halle gesperrt'], ['competition', 'Wettkampf'], ['event', 'Anlass'],
]
/** Holidays default to «Kein Training» (the trainings are skipped when generating); the rest keeps its effect. */
export const defaultNoTraining = (k: CalendarKind) => k === 'school_holidays' || k === 'public_holiday'
export type Period = 'upcoming' | 'past' | 'all'

/** "Gilt für" select value: `all`, `t:<trainingId>` or `h:<facilityId>`. */
export const scopeValue = (e: Pick<CalendarEntry, 'trainingId' | 'facilityId'>) => (e.trainingId ? 't:' + e.trainingId : e.facilityId ? 'h:' + e.facilityId : 'all')
/** Inverse of scopeValue; always sends both ids so switching scope clears the other. */
export const scopeBody = (v: string) => ({ trainingId: v.startsWith('t:') ? v.slice(2) : null, facilityId: v.startsWith('h:') ? v.slice(2) : null })

export const filterEntries = (list: CalendarEntry[], period: Period, kind: CalendarKind | '', today: string) =>
  list.filter((e) => (period === 'all' || (period === 'past' ? e.to < today : e.to >= today)) && (!kind || e.kind === kind))
