import { expect, test, it } from 'vitest'
import { addDays, formatDay, formatWeek, isoWeek, groupByDate, mondayOf, seasonEnd, trainingDates, releaseDeadline, canRelease, today, zurich, foldDates, formatHeading, numericDate, stamp } from './dates'

test('date helpers', () => {
  expect(addDays('2026-10-25', 1)).toBe('2026-10-26') // Crosses the daylight saving time change without shifting the day.
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(mondayOf('2026-11-15')).toBe('2026-11-09') // 15 November 2026 is a Sunday, so the week starts on the Monday before.
  expect(mondayOf('2026-11-09')).toBe('2026-11-09')
  expect(formatDay('2026-11-13')).toBe('Fr, 13. Nov.')
})

test('trainingDates keeps planned days only, capped', () => {
  const d = (date: string, ...status: string[]) => ({ date, sessions: status.map((s) => ({ status: s })) })
  const days = [d('2026-11-09', 'planned'), d('2026-11-10'), d('2026-11-11', 'cancelled'), d('2026-11-13', 'cancelled', 'planned'), d('2026-11-16', 'planned')]
  expect(trainingDates(days, 8)).toEqual(['2026-11-09', '2026-11-13', '2026-11-16'])
  expect(trainingDates(days, 2)).toEqual(['2026-11-09', '2026-11-13'])
  expect(trainingDates([], 8)).toEqual([])
})

test('groupByDate keeps order', () => {
  expect(groupByDate([{ d: 'a' }, { d: 'b' }, { d: 'a' }], (x) => x.d)).toEqual([
    ['a', [{ d: 'a' }, { d: 'a' }]],
    ['b', [{ d: 'b' }]],
  ])
})

test('iso week and range', () => {
  expect(isoWeek('2026-11-09')).toBe(46)
  expect(isoWeek('2027-01-01')).toBe(53)
  expect(formatWeek('2026-11-09')).toBe('9.–15. Nov. 2026')
  expect(formatWeek('2026-11-30')).toBe('30. Nov.–6. Dez. 2026')
  expect(formatWeek('2026-12-28')).toBe('28. Dez. 2026–3. Jan. 2027')
})

test('release deadline is 48 h before the start', () => {
  expect(releaseDeadline('2026-11-13', '18:00')).toBe('Mi, 11. Nov., 18:00')
  expect(canRelease('2026-11-13', '18:00', new Date('2026-11-11T17:59:00+01:00'))).toBe(true)
  expect(canRelease('2026-11-13', '18:00', new Date('2026-11-11T18:01:00+01:00'))).toBe(false)
  // The clocks go forward on 28 March 2027, so 48 hours before Monday 18:00 is Saturday 17:00.
  expect(canRelease('2027-03-29', '18:00', new Date('2027-03-27T16:59:00+01:00'))).toBe(true)
  expect(canRelease('2027-03-29', '18:00', new Date('2027-03-27T17:01:00+01:00'))).toBe(false)
  expect(releaseDeadline('2027-03-29', '18:00')).toBe('Sa, 27. März, 17:00')
  // Back on 31 October 2027: the other way round.
  expect(releaseDeadline('2027-11-01', '18:00')).toBe('Sa, 30. Okt., 19:00')
})

test('foldDates: 7 days open, 7 folded, rest later', () => {
  const f = foldDates(['2026-11-12', '2026-11-18', '2026-11-19', '2026-11-25', '2026-11-26', '2027-01-05'], '2026-11-12')
  expect(f).toEqual({ open: ['2026-11-12', '2026-11-18'], next: ['2026-11-19', '2026-11-25'], later: ['2026-11-26', '2027-01-05'] })
})

test('seasonEnd is the next 31 July, within the API limit', () => {
  expect(seasonEnd('2026-11-28', '2026-11-30')).toBe('2027-07-31')
  expect(seasonEnd('2027-07-31', '2027-08-02')).toBe('2027-08-02') // The end is never before `from`.
  expect(seasonEnd('2027-07-31', '2027-07-26')).toBe('2027-07-31') // The 31 July end is kept when it is on or after `from`.
  expect(seasonEnd('2027-08-01', '2027-08-02')).toBe('2028-07-31')
  expect(seasonEnd('2026-01-10', '2026-01-12')).toBe('2026-07-31')
  expect(seasonEnd('2026-08-01', '2026-08-03')).toBe('2027-07-31')
  expect(seasonEnd('2026-12-28', '2026-01-01')).toBe('2027-01-01') // The end is capped at 365 days after `from`.
})

it('writes table dates with two digits and headings in full', () => {
  const at = '2026-08-01T12:05:00Z'
  expect(numericDate(at)).toBe('01.08.2026')
  expect(stamp(at)).toBe('01.08.2026, 14:05')
  expect(formatHeading('2026-08-01')).toBe('Samstag, 1. August')
})

test('the day and the clock are the ones in Zurich, and an empty date stays empty', () => {
  expect(today(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
  expect(zurich('2026-07-01T12:05:00Z')).toBe('2026-07-01T14:05')
  expect(addDays('', 365)).toBe('')
})
