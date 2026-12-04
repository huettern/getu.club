// Availability and early-leave logic. Mirrored in Android with the same test cases.
import type { Absence, Day } from './api'
import { addDays } from './dates'

export const LABELS: Record<Absence['kind'], string> = { A: 'Abwesend', E: 'Eventuell', P: 'Anwesend' }

/** The answer a tap on `tapped` sets: tapping the selected one again clears it (null). */
export const nextAnswer = (current: Absence['kind'] | undefined, tapped: Absence['kind']): Absence['kind'] | null => (current === tapped ? null : tapped)

/** Shown when a date has no answer; it is no default selection. */
export const NO_ANSWER = 'keine Angabe'

/** Why a date range cannot be sent (the API allows 366 days), or null. */
export const rangeError = (from: string, to: string) => {
  if (!from || !to) return 'Wähle Von und Bis.'
  if (to < from) return 'Bis liegt vor Von.'
  return (Date.parse(to) - Date.parse(from)) / 864e5 >= 366 ? 'Höchstens 366 Tage.' : null
}

export const rangeMessage = (days: number, released: number) =>
  `Abwesend gesetzt für ${days} ${days === 1 ? 'Tag' : 'Tage'}. ${released} ${released === 1 ? 'Training' : 'Trainings'} freigegeben.`

/** «Leitung nur bis 19:15» when the leader leaves before the session ends. */
export const untilWarning = (until: string | null | undefined, endTime: string) => (until && until < endTime ? `Leitung nur bis ${until}` : null)

/** `until` must lie strictly between start and end of the session (else the API answers 400). */
export const untilError = (until: string, start: string, end: string) => (until > start && until < end ? null : `Zwischen ${start} und ${end} Uhr.`)

/** «heute bis 18:00» when the 48 h release deadline of a session falls on `now` (YYYY-MM-DD), else null. */
export const deadlineToday = (date: string, start: string, now: string) => (addDays(date, -2) === now ? `heute bis ${start}` : null)

/** True when `meId` holds a slot in a planned group session of the day (shown as «eingeteilt» in the availability list; no write). */
export const leadsOn = (day: Day | undefined, meId: string) =>
  !!day?.sessions.some((s) => s.status === 'planned' && s.groups.some((g) => g.status === 'planned' && g.slots.some((x) => x.person?.id === meId)))
