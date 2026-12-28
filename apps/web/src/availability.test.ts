import { expect, test } from 'vitest'
import type { Day } from './api'
import { deadlineToday, leadsOn, nextAnswer, rangeError, rangeMessage, untilError, untilWarning } from './availability'

test('tapping the selected answer clears it, another one sets it, none selected sets the tapped one', () => {
  expect(nextAnswer('A', 'A')).toBeNull()
  expect(nextAnswer('A', 'E')).toBe('E')
  expect(nextAnswer(undefined, 'P')).toBe('P')
})

test('range needs both dates, not backwards, at most 366 days', () => {
  expect(rangeError('', '2026-12-01')).toBe('Wähle Von und Bis.')
  expect(rangeError('2026-12-02', '2026-12-01')).toBe('Bis liegt vor Von.')
  expect(rangeError('2026-12-01', '2026-12-01')).toBeNull()
  expect(rangeError('2026-01-01', '2027-01-01')).toBeNull() // 366 days is the most the API allows.
  expect(rangeError('2026-01-01', '2027-01-02')).toBe('Höchstens 366 Tage.') // 367 days is one too many.
})

test('range message counts days and released slots', () => {
  expect(rangeMessage(1, 1)).toBe('Abwesend gesetzt für 1 Tag. 1 Training freigegeben.')
  expect(rangeMessage(14, 0)).toBe('Abwesend gesetzt für 14 Tage. 0 Trainings freigegeben.')
})

test('leader warning only when until is before the session end', () => {
  expect(untilWarning('19:15', '20:00')).toBe('Leitung nur bis 19:15')
  expect(untilWarning('20:00', '20:00')).toBeNull()
  expect(untilWarning(null, '20:00')).toBeNull()
  expect(untilWarning(undefined, '20:00')).toBeNull()
})

test('until lies strictly inside the session', () => {
  expect(untilError('19:15', '18:00', '20:00')).toBeNull()
  expect(untilError('18:00', '18:00', '20:00')).toBe('Zwischen 18:00 und 20:00 Uhr.')
  expect(untilError('20:00', '18:00', '20:00')).toBe('Zwischen 18:00 und 20:00 Uhr.')
})

test('deadlineToday marks a release deadline that falls on today', () => {
  expect(deadlineToday('2026-11-30', '18:00', '2026-11-28')).toBe('heute bis 18:00')
  expect(deadlineToday('2026-12-01', '18:00', '2026-11-28')).toBeNull()
  expect(deadlineToday('2026-11-29', '18:00', '2026-11-28')).toBeNull()
  expect(deadlineToday('2027-03-29', '18:00', '2027-03-27')).toBe('heute bis 17:00')
  expect(deadlineToday('2027-03-29', '00:30', '2027-03-26')).toBe('heute bis 23:30')
})

test('leadsOn: assigned in a planned group session of the day', () => {
  const day = (st: string, gst: string, id: string) =>
    ({ sessions: [{ status: st, groups: [{ status: gst, slots: [{ person: { id } }, { person: null }] }] }] }) as unknown as Day
  expect(leadsOn(day('planned', 'planned', 'me'), 'me')).toBe(true)
  expect(leadsOn(day('planned', 'planned', 'x'), 'me')).toBe(false)
  expect(leadsOn(day('cancelled', 'planned', 'me'), 'me')).toBe(false)
  expect(leadsOn(day('planned', 'cancelled', 'me'), 'me')).toBe(false)
  expect(leadsOn(undefined, 'me')).toBe(false)
})
