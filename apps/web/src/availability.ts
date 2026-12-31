// Availability and early-leave logic. The Android copy, apps/android/app/src/main/java/ch/getu/app/logic/Availability.kt, has the same test cases.
import type { Absence, Day } from './api'
import { addDays, deadlineWall, formatDay } from './dates'

export const LABELS: Record<Absence['kind'], string> = { A: 'Abwesend', E: 'Eventuell', P: 'Da' }

/** The answer a tap on `tapped` sets: tapping the selected one again clears it (null). */
export const nextAnswer = (current: Absence['kind'] | undefined, tapped: Absence['kind']): Absence['kind'] | null => (current === tapped ? null : tapped)

/** Returns why a date range cannot be sent (the API allows at most 366 days), or null when it can. */
export const rangeError = (from: string, to: string) => {
  if (!from || !to) return 'Wähle Von und Bis.'
  if (to < from) return 'Bis liegt vor Von.'
  return (Date.parse(to) - Date.parse(from)) / 864e5 >= 366 ? 'Höchstens 366 Tage.' : null
}

export const freedText = (n: number) => `${n} ${n === 1 ? 'Training' : 'Trainings'} freigegeben.`

export const rangeMessage = (days: number, freed: number) => `Abwesend gesetzt für ${days} ${days === 1 ? 'Tag' : 'Tage'}. ${freedText(freed)}`

/** Label «Leitung nur bis 19:15» (leadership only until 19:15), shown when the leader leaves before the session ends. */
export const untilWarning = (until: string | null | undefined, endTime: string) => (until && until < endTime ? `Leitung nur bis ${until}` : null)

/** `until` must lie strictly between start and end of the session (else the API answers 400). */
export const untilError = (until: string, start: string, end: string) => (until > start && until < end ? null : `Zwischen ${start} und ${end} Uhr.`)

/** Label «heute bis 18:00» (today until 18:00) when the 48-hour release deadline of a session falls on `now` (YYYY-MM-DD), else null. */
export const deadlineToday = (date: string, start: string, now: string) => {
  const d = deadlineWall(date, start)
  return d.slice(0, 10) === now ? `heute bis ${d.slice(11)}` : null
}

/** The groups `meId` leads in a planned group session of the day, by name. */
export const ledGroups = (day: Day | undefined, meId: string) =>
  [...new Set(day?.sessions.flatMap((s) => (s.status === 'planned' ? s.groups.filter((g) => g.status === 'planned' && g.slots.some((x) => x.person?.id === meId)).map((g) => g.group.name) : [])))]

/** Asked before «Abwesend» gives up a slot. */
export const releaseQuestion = (names: string[]) => `Du leitest ${names.join(', ')}. ${names.length === 1 ? 'Der Platz wird' : 'Die Plätze werden'} frei.`

/** The line of a day in the availability list. `released` are the groups given up just now, which only the screen that did it knows. */
export const dayNote = (released: string[], led: string[]) =>
  led.length ? `Du leitest ${led.join(', ')}` : released.length ? `${released.join(', ')} ${released.length === 1 ? 'ist' : 'sind'} wieder offen` : 'Kein Einsatz'

/** The longest range whose freed slots are counted from the plan. */
export const COUNT_DAYS = 62

/** The range as `GET /plan` calls of at most 31 days, or none when it is too long to count. */
export const planChunks = (from: string, to: string): [string, string][] => {
  if (rangeError(from, to) || to > addDays(from, COUNT_DAYS - 1)) return []
  const out: [string, string][] = []
  for (let a = from; a <= to; a = addDays(a, 31)) out.push([a, addDays(a, 30) < to ? addDays(a, 30) : to])
  return out
}

/** The training days of the range from `today` on, and the slots «Abwesend» would free on them. */
export const rangeSlots = (days: Day[], meId: string, today: string) => {
  const ahead = days.filter((d) => d.date >= today && d.sessions.some((s) => s.status === 'planned'))
  return { trainings: ahead.length, freed: ahead.flatMap((d) => ledGroups(d, meId).map((name) => ({ name, date: d.date }))) }
}

export const rangeSentence = ({ trainings, freed }: ReturnType<typeof rangeSlots>) => {
  const head = `${trainings} ${trainings === 1 ? 'Training' : 'Trainings'}.`
  if (!freed.length) return head
  const list = freed.map((f) => `${f.name} am ${formatDay(f.date).slice(4)}`).join(', ')
  return `${head} ${list} ${freed.length === 1 ? 'wird frei und erscheint' : 'werden frei und erscheinen'} in der Leiterplanung.`
}

/** The first `months` calendar months of the training days, and the month after them that is already loaded. */
export const monthPage = (dates: string[], months: number) => {
  const all = [...new Set(dates.map((d) => d.slice(0, 7)))]
  return { shown: dates.filter((d) => all.indexOf(d.slice(0, 7)) < months), next: all[months] as string | undefined }
}
