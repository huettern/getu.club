import type { Training } from './api'
import { weekdayShort } from './dates'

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
