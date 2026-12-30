import { expect, test } from 'vitest'
import type { Training } from './api'
import { isDue, nextDates, rhythmLabel, rhythmSummary, ruleError, trainingSummary } from './rules'

const time = (weekday: number, facility: string) => ({ id: '', trainingId: '', weekday, startTime: '18:00', endTime: '20:00', facility: { id: facility, name: facility } })
const t = (times: Training['times'], groups = 3): Training => ({
  id: 't', name: 'T', pos: 0, archived: false, times,
  groups: Array.from({ length: groups }, () => ({ archived: false }) as Training['groups'][number]),
})

test('trainingSummary', () => {
  expect(trainingSummary(t([time(5, 'Turnhalle'), time(1, 'Turnhalle')]))).toBe('Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen')
  expect(trainingSummary(t([], 1))).toBe('Keine Trainingszeiten · 1 Gruppe')
})

// 2026 has 53 weeks, so the turn of 2026/27 breaks any count by week number.
const fortnight = { everyWeeks: 2, startsOn: '2026-12-18' }

test('isDue: counts Monday-to-Monday weeks across 53 weeks, within start and end', () => {
  expect(['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15'].map((d) => isDue(d, fortnight))).toEqual([true, false, true, false, true])
  expect(isDue('2026-12-14', { everyWeeks: 2, startsOn: '2026-12-14' })).toBe(true)
  expect(isDue('2026-12-11', fortnight)).toBe(false)
  expect(isDue('2027-01-15', { ...fortnight, endsOn: '2027-01-14' })).toBe(false)
  expect(isDue('2027-01-15', {})).toBe(true)
})

test('nextDates: the next four dates of the weekday, fewer when the rule ends', () => {
  expect(nextDates(fortnight, 5, '2026-12-30')).toEqual(['2027-01-01', '2027-01-15', '2027-01-29', '2027-02-12'])
  expect(nextDates({ ...fortnight, endsOn: '2027-01-15' }, 5, '2026-12-30')).toEqual(['2027-01-01', '2027-01-15'])
  expect(nextDates({ startsOn: '2027-03-01' }, 2, '2026-12-30', 1)).toEqual(['2027-03-02'])
  expect(nextDates({}, 3, '2026-12-30', 1)).toEqual(['2026-12-30'])
})

test('rhythmLabel, ruleError and rhythmSummary', () => {
  expect(rhythmLabel({})).toBe('jede Woche')
  expect(rhythmLabel({ startsOn: '2027-01-08' })).toBe('jede Woche ab 08.01.2027')
  expect(rhythmLabel({ everyWeeks: 2, startsOn: '2027-01-08', endsOn: '2027-07-09' })).toBe('alle 2 Wochen ab 08.01.2027 bis 09.07.2027')
  expect(ruleError({ everyWeeks: 2 })).toContain('Startdatum')
  expect(ruleError({ startsOn: '2027-01-08', endsOn: '2027-01-07' })).toContain('vor')
  expect(ruleError({ everyWeeks: 2, startsOn: '2027-01-08', endsOn: '2027-01-08' })).toBeNull()
  expect(rhythmSummary([{ name: 'Mia' }])).toBeNull()
  expect(rhythmSummary([{ name: 'Tim', everyWeeks: 2 }, { name: 'Ben', everyWeeks: 2 }])).toBe('alle 2 Wochen')
  expect(rhythmSummary([{ name: 'Nora' }, { name: 'Lea', everyWeeks: 2 }, { name: 'Jan', everyWeeks: 2 }])).toBe('Nora jede Woche, Lea und Jan alle 2 Wochen')
})
