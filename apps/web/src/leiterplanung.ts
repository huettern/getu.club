import { addDays, isoWeek, mondayOf } from './dates'

/** Section label by calendar week: "Diese Woche", "Nächste Woche", else "KW 50" (the days carry their own date). */
export const weekLabel = (date: string, now: string) => {
  const week = mondayOf(date)
  const here = mondayOf(now)
  return week === here ? 'Diese Woche' : week === addDays(here, 7) ? 'Nächste Woche' : `KW ${isoWeek(date)}`
}

/** shortcut: browser time is taken as Europe/Zurich, as `canRelease`; the API stays the authority. */
export const hasEnded = (date: string, end: string, now = new Date()) => +new Date(`${date}T${end}:00`) <= +now

export const conflictQuestion = (group: string) => `Du leitest gleichzeitig ${group} – trotzdem übernehmen?`

/** Who else leads the group session an open slot belongs to. */
export const coLeadersLine = (slots: { person: { name: string } | null }[]) => {
  const names = slots.flatMap((s) => (s.person ? [s.person.name] : []))
  return names.length ? `Mit ${names.join(', ')}` : 'Sonst niemand eingeteilt'
}

/** Open days start expanded when the range holds at most 3 days. */
export const expandAll = (days: number) => days <= 3

/** Fold state of a day or of «Spätere Termine»: the default by day count, flipped when the user toggled it. */
export const isOpen = (days: number, toggled: boolean) => expandAll(days) !== toggled
