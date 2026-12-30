import { expect, test } from 'vitest'
import type { CalendarEntry } from './api'
import { defaultNoTraining, filterEntries, scopeBody, scopeValue } from './calendar'

test('scope encoding round-trips and clears the other id', () => {
  for (const v of ['all', 't:1', 'h:2']) expect(scopeValue(scopeBody(v))).toBe(v)
  expect(scopeBody('h:2')).toEqual({ trainingId: null, facilityId: '2', groupIds: [] })
  expect(scopeBody('all')).toEqual({ trainingId: null, facilityId: null, groupIds: [] })
})

test('single groups: scope carries the ids, another scope sends an empty list', () => {
  expect(scopeValue(scopeBody('groups', ['a', 'b']))).toBe('groups')
  expect(scopeBody('groups', ['a'])).toEqual({ trainingId: null, facilityId: null, groupIds: ['a'] })
  expect(scopeBody('t:1', ['a']).groupIds).toEqual([])
})

test('period and kind filters', () => {
  const e = (to: string, kind: CalendarEntry['kind']) => ({ to, kind }) as CalendarEntry
  const l = [e('2026-01-01', 'event'), e('2026-06-01', 'event'), e('2026-06-02', 'facility_closed')]
  expect(filterEntries(l, 'upcoming', '', '2026-06-01')).toHaveLength(2)
  expect(filterEntries(l, 'past', '', '2026-06-01')).toHaveLength(1)
  expect(filterEntries(l, 'all', 'facility_closed', '2026-06-01')).toHaveLength(1)
})

test('holidays default to no training, other kinds keep their effect', () => {
  expect(defaultNoTraining('school_holidays')).toBe(true)
  expect(defaultNoTraining('public_holiday')).toBe(true)
  expect(defaultNoTraining('event')).toBe(false)
})
