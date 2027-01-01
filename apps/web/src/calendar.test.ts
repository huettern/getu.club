import { expect, test } from 'vitest'
import type { CalendarEntry, Day } from './api'
import { defaultNoTraining, FEED_ERRORS, feedErrorText, filterEntries, filterSource, isChanged, planChunks, rangeLabel, scopeBody, scopeValue, targets } from './calendar'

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

test('source filter: all, by hand, one feed', () => {
  const l = [{ feedId: null }, {}, { feedId: 'a' }, { feedId: 'b' }] as CalendarEntry[]
  expect(filterSource(l, '')).toHaveLength(4)
  expect(filterSource(l, 'manual')).toHaveLength(2)
  expect(filterSource(l, 'b')).toEqual([{ feedId: 'b' }])
})

test('changed: label or a day differs from the import, never without a feed', () => {
  const e = { feedId: 'a', label: 'Hallenputz', from: '2027-03-03', to: '2027-03-04', feedLabel: 'Hallenputz', feedFrom: '2027-03-03', feedTo: '2027-03-04' }
  expect(isChanged(e)).toBe(false)
  expect(isChanged({ ...e, label: 'Hallenputz ' })).toBe(false)
  expect(isChanged({ ...e, label: 'Putztag' })).toBe(true)
  expect(isChanged({ ...e, from: '2027-03-02' })).toBe(true)
  expect(isChanged({ ...e, to: '2027-03-05' })).toBe(true)
  expect(isChanged({ ...e, feedId: null, label: 'Putztag' })).toBe(false)
})

test('every feed error has a sentence, an unknown code a general one', () => {
  for (const code of ['not_allowed', 'unreachable', 'http_status', 'too_large', 'not_ics', 'empty', 'too_many']) expect(feedErrorText(code)).toBe(FEED_ERRORS[code])
  expect(feedErrorText('new_code')).toBe('Der Kalender konnte nicht gelesen werden.')
})

const now = new Date('2027-02-09T12:00:00Z')

test('a range of days leaves out what both ends share', () => {
  expect(rangeLabel('2027-01-29', '2027-01-29')).toBe('29. Jan. 2027')
  expect(rangeLabel('2027-02-08', '2027-02-19')).toBe('8. bis 19. Feb. 2027')
  expect(rangeLabel('2027-07-05', '2027-08-06')).toBe('5. Juli bis 6. Aug. 2027')
  expect(rangeLabel('2026-12-21', '2027-01-02')).toBe('21. Dez. 2026 bis 2. Jan. 2027')
})

test('plan calls start today at the earliest and span at most 31 days', () => {
  expect(planChunks('2027-01-01', '2027-03-20', now)).toEqual([['2027-02-09', '2027-03-11'], ['2027-03-12', '2027-03-20']])
  expect(planChunks('2027-01-01', '2027-02-01', now)).toEqual([])
})

test('targets: planned and not ended sessions in scope, only the groups of a group entry', () => {
  const g = (id: string, person: boolean, status = 'planned') => ({ id: 'gs' + id, group: { id }, status, slots: [{ person: person ? {} : null }] })
  const s = (id: string, status = 'planned', endTime = '20:00') => ({ id, status, endTime, training: { id: 't' }, facility: { id: 'h' }, groups: [g('1', false), g('2', true), g('3', true, 'cancelled')] })
  const days = [
    { date: '2027-02-09', sessions: [s('ended', 'planned', '10:00')] },
    { date: '2027-02-12', sessions: [s('a'), s('off', 'cancelled')] },
    { date: '2027-03-01', sessions: [s('outside')] },
  ] as unknown as Day[]
  const run = (scope: Parameters<typeof targets>[1]) => targets(days, scope, '2027-02-01', '2027-02-28', now)
  const all = { trainingId: null, facilityId: null, groupIds: [] }
  expect(run(all)).toEqual([{ id: 'a', group: false, date: '2027-02-12', led: true }])
  expect(run({ ...all, trainingId: 'other' })).toEqual([])
  expect(run({ ...all, facilityId: 'other' })).toEqual([])
  expect(run({ ...all, groupIds: ['1', '3'] })).toEqual([{ id: 'gs1', group: true, date: '2027-02-12', led: false }])
})
