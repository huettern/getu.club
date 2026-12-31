import { expect, test } from 'vitest'
import type { Day } from './api'
import { dayNote, deadlineToday, LABELS, ledGroups, monthPage, nextAnswer, planChunks, rangeError, rangeMessage, freedText, rangeSentence, rangeSlots, releaseQuestion, untilError, untilWarning } from './availability'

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
  expect(freedText(2)).toBe('2 Trainings freigegeben.')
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

const day = (date: string, session: 'planned' | 'cancelled', group: 'planned' | 'cancelled', who: string) =>
  ({ date, sessions: [{ status: session, groups: [{ status: group, group: { name: 'Tu 1' }, slots: [{ person: { id: who } }] }] }] }) as unknown as Day

test('ledGroups: assigned in a planned group session of the day', () => {
  expect(ledGroups(day('2027-02-22', 'planned', 'planned', 'me'), 'me')).toEqual(['Tu 1'])
  expect(ledGroups(day('2027-02-22', 'planned', 'planned', 'x'), 'me')).toEqual([])
  expect(ledGroups(day('2027-02-22', 'cancelled', 'planned', 'me'), 'me')).toEqual([])
  expect(ledGroups(day('2027-02-22', 'planned', 'cancelled', 'me'), 'me')).toEqual([])
  expect(ledGroups(undefined, 'me')).toEqual([])
})

test('the label of the answer P is «Da»', () => {
  expect(LABELS.P).toBe('Da')
})

test('the warning, and the line of a day before and after giving a slot up', () => {
  expect(releaseQuestion(['Tu 1'])).toBe('Du leitest Tu 1. Der Platz wird frei.')
  expect(releaseQuestion(['Tu 1', 'Tu 2'])).toBe('Du leitest Tu 1, Tu 2. Die Plätze werden frei.')
  expect(dayNote([], ['Tu 1'])).toBe('Du leitest Tu 1')
  expect(dayNote(['Tu 1'], [])).toBe('Tu 1 ist wieder offen')
  expect(dayNote([], [])).toBe('Kein Einsatz')
})

test('freed slots are counted up to 62 days, in calls of at most 31', () => {
  expect(planChunks('2027-02-22', '2027-03-05')).toEqual([['2027-02-22', '2027-03-05']])
  expect(planChunks('2027-01-01', '2027-03-03')).toEqual([['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-03-03']])
  expect(planChunks('2027-01-01', '2027-03-04')).toEqual([])
  expect(planChunks('2027-03-05', '2027-02-22')).toEqual([])
})

test('range sentence: training days from today, and the slots that become free', () => {
  const days = [day('2027-02-19', 'planned', 'planned', 'me'), day('2027-02-22', 'planned', 'planned', 'x'), day('2027-02-26', 'planned', 'planned', 'me'), day('2027-03-01', 'cancelled', 'planned', 'me')]
  expect(rangeSentence(rangeSlots(days, 'me', '2027-02-20'))).toBe('2 Trainings. Tu 1 am 26. Feb. wird frei und erscheint in der Leiterplanung.')
  expect(rangeSentence(rangeSlots(days, 'y', '2027-02-26'))).toBe('1 Training.')
})

test('the availability list shows whole months', () => {
  const dates = ['2027-01-29', '2027-02-01', '2027-02-05', '2027-03-01']
  expect(monthPage(dates, 1)).toEqual({ shown: ['2027-01-29'], next: '2027-02' })
  expect(monthPage(dates, 3)).toEqual({ shown: dates, next: undefined })
  expect(monthPage([], 1)).toEqual({ shown: [], next: undefined })
})
