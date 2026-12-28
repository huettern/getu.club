import { addDays, isoWeek, mondayOf, zurich } from './dates'

/** Section label by calendar week: "Diese Woche" (this week), "Nächste Woche" (next week), else "KW 50" (calendar week 50). The days carry their own date. */
export const weekLabel = (date: string, now: string) => {
  const week = mondayOf(date)
  const here = mondayOf(now)
  return week === here ? 'Diese Woche' : week === addDays(here, 7) ? 'Nächste Woche' : `KW ${isoWeek(date)}`
}

export const hasEnded = (date: string, end: string, now = new Date()) => `${date}T${end}` <= zurich(now)

export const conflictQuestion = (group: string) => `Du leitest gleichzeitig ${group} – trotzdem übernehmen?`

/** Who else leads the group session an open slot belongs to. */
export const coLeadersLine = (slots: { person: { name: string } | null }[]) => {
  const names = slots.flatMap((s) => (s.person ? [s.person.name] : []))
  return names.length ? `Mit ${names.join(', ')}` : 'Sonst niemand eingeteilt'
}

/** Open days start expanded when the range holds at most 3 days. */
export const expandAll = (days: number) => days <= 3

/** Fold state of a day or of «Spätere Termine» (later dates): the default by day count, flipped when the user toggles it. */
export const isOpen = (days: number, toggled: boolean) => expandAll(days) !== toggled
