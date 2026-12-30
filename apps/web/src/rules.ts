import type { Recurrence, Training } from './api'
import { addDays, formatDate, mondayOf, weekdayShort } from './dates'

/** Schedule label, e.g. "Mo, Fr 18:00–20:00". */
export function trainingTimes(t: Training) {
  const ranges = new Map<string, number[]>()
  for (const x of [...t.times].sort((a, b) => a.weekday - b.weekday)) {
    const k = `${x.startTime}–${x.endTime}`
    ranges.set(k, [...(ranges.get(k) ?? []), x.weekday])
  }
  return [...ranges].map(([k, days]) => `${days.map(weekdayShort).join(', ')} ${k}`).join(' / ') || 'Keine Trainingszeiten'
}

/** Label for the collapsed training row, e.g. "Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen" (Turnhalle = gym hall). */
export function trainingSummary(t: Training) {
  const times = trainingTimes(t)
  const halls = [...new Set(t.times.map((x) => x.facility.name))].join(', ')
  const n = t.groups.filter((g) => !g.archived).length
  return [times, halls, n === 1 ? '1 Gruppe' : `${n} Gruppen`].filter(Boolean).join(' · ')
}

const WEEK = 7 * 86_400_000

/** Whether a regular coach is planned on a date of their training time (ADR 0029). Weeks are counted from the week of `startsOn`, never read from the week number. */
export function isDue(date: string, r: Recurrence) {
  if ((r.startsOn && date < r.startsOn) || (r.endsOn && date > r.endsOn)) return false
  const every = r.everyWeeks ?? 1
  if (every === 1) return true
  return !!r.startsOn && ((Date.parse(mondayOf(date)) - Date.parse(mondayOf(r.startsOn))) / WEEK) % every === 0
}

/** The next `count` dates on `weekday` (1 is Monday) from `from` on which the rule applies. */
export function nextDates(r: Recurrence, weekday: number, from: string, count = 4) {
  const first = r.startsOn && r.startsOn > from ? r.startsOn : from
  const out: string[] = []
  let d = addDays(mondayOf(first), weekday - 1)
  // Four dates of a 52-week rhythm lie within 4 × 52 weeks.
  for (let i = 0; i <= count * 52 && out.length < count && !(r.endsOn && d > r.endsOn); i++, d = addDays(d, 7)) if (d >= first && isDue(d, r)) out.push(d)
  return out
}

const rhythm = (every = 1) => (every === 1 ? 'jede Woche' : `alle ${every} Wochen`)

/** «jede Woche», «alle 2 Wochen ab 08.01.2027 bis 09.07.2027». */
export const rhythmLabel = (r: Recurrence) => [rhythm(r.everyWeeks), r.startsOn && `ab ${formatDate(r.startsOn)}`, r.endsOn && `bis ${formatDate(r.endsOn)}`].filter(Boolean).join(' ')

/** Why the rule cannot be saved, or null. */
export const ruleError = (r: Recurrence) =>
  (r.everyWeeks ?? 1) > 1 && !r.startsOn ? 'Ein Rhythmus über eine Woche braucht ein Startdatum («Ab»).'
    : r.startsOn && r.endsOn && r.endsOn < r.startsOn ? '«Bis» liegt vor «Ab».' : null

/** The second line of a table cell: null when every coach is plainly weekly, else the rhythms, with names when they differ. */
export function rhythmSummary(rules: (Recurrence & { name: string })[]) {
  if (rules.every((r) => (r.everyWeeks ?? 1) === 1 && !r.startsOn && !r.endsOn)) return null
  const by = new Map<string, string[]>()
  for (const r of rules) {
    const k = (r.everyWeeks ?? 1) === 1 ? rhythmLabel(r) : rhythm(r.everyWeeks)
    by.set(k, [...(by.get(k) ?? []), r.name])
  }
  return by.size === 1 ? [...by.keys()][0] : [...by].map(([k, n]) => `${new Intl.ListFormat('de-CH').format(n)} ${k}`).join(', ')
}
