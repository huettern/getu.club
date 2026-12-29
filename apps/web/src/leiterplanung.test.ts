import { expect, test } from 'vitest'
import { conflictQuestion, coLeadersLine, dayToggle, expandAll, hasEnded, isOpen, weekLabel } from './leiterplanung'

test('weekLabel follows the calendar week, not the 7-day window', () => {
  expect(weekLabel('2026-11-27', '2026-11-27')).toBe('Diese Woche')
  expect(weekLabel('2026-11-30', '2026-11-27')).toBe('Nächste Woche') // 30 November is the Monday of the next calendar week, KW 49.
  expect(weekLabel('2026-12-07', '2026-11-27')).toBe('KW 50')
})

test('hasEnded compares the end time', () => {
  expect(hasEnded('2026-11-27', '20:00', new Date('2026-11-27T20:00:00+01:00'))).toBe(true)
  expect(hasEnded('2026-11-27', '20:00', new Date('2026-11-27T19:59:00+01:00'))).toBe(false)
})

test('conflictQuestion', () => expect(conflictQuestion('Ti 4')).toBe('Du leitest gleichzeitig Ti 4 – trotzdem übernehmen?'))

test('coLeadersLine names the other leaders', () => {
  expect(coLeadersLine([{ person: { name: 'Lea' } }, { person: null }])).toBe('Mit Lea')
  expect(coLeadersLine([{ person: { name: 'Lea' } }, { person: { name: 'Ben' } }, { person: null }])).toBe('Mit Lea, Ben')
  expect(coLeadersLine([{ person: null }])).toBe('Sonst niemand eingeteilt')
})

test('expandAll: up to 3 days', () => {
  expect([0, 3, 4].map(expandAll)).toEqual([true, true, false])
})

test('isOpen: one day in range is open on load, a toggle folds it', () => {
  expect([isOpen(1, false), isOpen(1, true), isOpen(5, false), isOpen(5, true)]).toEqual([true, false, false, true])
})

test('dayToggle patches the sessions that are not over and not yet in the wanted status', () => {
  const now = new Date('2026-11-27T19:00:00+01:00')
  const s = (id: string, endTime: string, status: 'planned' | 'cancelled') => ({ id, date: '2026-11-27', endTime, status })
  expect(dayToggle([s('a', '18:00', 'planned'), s('b', '20:00', 'planned')], now)).toBeNull()
  expect(dayToggle([s('a', '18:00', 'planned'), s('b', '20:00', 'cancelled'), s('c', '21:00', 'planned')], now)).toEqual({ status: 'cancelled', ids: ['c'] })
  expect(dayToggle([s('a', '18:00', 'planned'), s('b', '20:00', 'cancelled'), s('c', '21:00', 'cancelled')], now)).toEqual({ status: 'planned', ids: ['b', 'c'] })
})
