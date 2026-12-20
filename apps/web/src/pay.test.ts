import { expect, test } from 'vitest'
import type { Einsatz } from './api'
import { byMonth, chf, DEFAULT_SEASON, einsatzDay, einsatzWhen, formula, initialPeriod, parseRate, resolve, seasonLine, seasonOf, seasonOptions, seasonStarting, validRange, withKind, yearOptions } from './pay'

const E = (date: string, o: Partial<Einsatz> = {}): Einsatz => ({ date, kind: 'Training', time: '18:00', durationMin: 120, groups: [{ id: 'g', name: 'Tu 1' }], function: 'leiter', drove: false, ...o })

test('the season that contains a date, from the club start', () => {
  expect(seasonOf(DEFAULT_SEASON, '2026-11-27')).toMatchObject({ year: 2026, from: '2026-08-01', to: '2027-07-31', label: '2026/27' })
  expect(seasonOf(DEFAULT_SEASON, '2027-07-31').year).toBe(2026)
  expect(seasonOf(DEFAULT_SEASON, '2027-08-01').year).toBe(2027)
  expect(seasonOf(DEFAULT_SEASON, '2026-01-02')).toMatchObject({ from: '2025-08-01', to: '2026-07-31', label: '2025/26' })
  expect(seasonOf({ startMonth: 9, startDay: 15 }, '2026-09-14')).toMatchObject({ from: '2025-09-15', to: '2026-09-14' })
  expect(seasonOf({ startMonth: 1, startDay: 1 }, '2026-11-27')).toMatchObject({ from: '2026-01-01', to: '2026-12-31', label: '2026' })
  expect(seasonStarting(DEFAULT_SEASON, 2099).label).toBe('2099/00')
})

test('period: segments, titles and the days to ask for', () => {
  const now = '2026-11-27'
  const p = initialPeriod(DEFAULT_SEASON, now)
  expect(resolve(p, DEFAULT_SEASON)).toEqual({ from: '2026-08-01', to: '2027-07-31', label: 'Saison 2026/27', range: '1. Aug. 2026 – 31. Juli 2027' })
  const y = withKind(p, 'year', DEFAULT_SEASON, now)
  expect(resolve(y, DEFAULT_SEASON)).toMatchObject({ from: '2026-01-01', to: '2026-12-31', label: 'Jahr 2026' })
  expect(resolve({ ...y, year: 2025 }, DEFAULT_SEASON).from).toBe('2025-01-01')
  const c = withKind(p, 'custom', DEFAULT_SEASON, now)
  expect(resolve(c, DEFAULT_SEASON)).toMatchObject({ from: '2026-08-01', to: now, label: '1. Aug. 2026 – 27. Nov. 2026' })
  expect(withKind(c, 'season', DEFAULT_SEASON, '2027-02-01').year).toBe(2026)
  expect(seasonOptions(DEFAULT_SEASON, now)).toEqual([['2026', '2026/27'], ['2025', '2025/26'], ['2024', '2024/25'], ['2023', '2023/24'], ['2022', '2022/23']])
  expect(yearOptions(now)[0]).toEqual(['2026', '2026'])
  expect(validRange('2026-01-01', '2026-01-01')).toBe(true)
  expect(validRange('2026-01-02', '2026-01-01')).toBe(false)
  expect(validRange('2025-01-01', '2026-02-05')).toBe(false) // 400 days is too long for a range.
  expect(validRange('2025-01-01', '2026-02-03')).toBe(true)
  expect(seasonLine(DEFAULT_SEASON, now)).toBe('Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.')
})

test('money with the Swiss apostrophe and the formula line', () => {
  expect(chf(3000)).toBe("3'000.00")
  expect(chf(605)).toBe('605.00')
  expect(chf(1234567.5)).toBe("1'234'567.50")
  expect(chf(0)).toBe('0.00')
  const r = { leiter: 30, hilfsleiter: 15, fahrt: 20 }
  expect(formula({ leiter: 18, hilfsleiter: 3, fahrten: 1 }, r, 605)).toBe('18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00')
  expect(formula({ leiter: 0, hilfsleiter: 22, fahrten: 2 }, r, 370)).toBe('22 × 15.00 + 2 Fahrten × 20.00 = CHF 370.00')
  expect(formula({ leiter: 0, hilfsleiter: 0, fahrten: 0 }, r, 0)).toBe('Keine Einsätze = CHF 0.00')
  expect(parseRate('30')).toBe(30)
  expect(parseRate(' 15,5 ')).toBe(15.5)
  expect(parseRate('1.005')).toBeNull()
  expect(parseRate('-1')).toBeNull()
  expect(parseRate('')).toBeNull()
  expect(parseRate('100000.01')).toBeNull()
})

test('one line per Einsatz: when, month groups newest first', () => {
  expect(einsatzWhen(E('2026-11-20'))).toBe('18:00–20:00')
  expect(einsatzWhen(E('2026-11-20', { time: '23:30', durationMin: 90 }))).toBe('23:30–01:00')
  expect(einsatzWhen(E('2026-11-20', { time: null, durationMin: null }))).toBe('ohne Zeit')
  expect(einsatzWhen(E('2026-11-21', { kind: 'Wettkampf', time: null, durationMin: 180 }))).toBe('180 Min.')
  expect(einsatzWhen(E('2026-10-04', { kind: 'Wettkampf', time: null, durationMin: null }))).toBe('ohne Dauer')
  expect(einsatzWhen(E('2026-10-04', { kind: 'Lagertag', time: null, durationMin: null }))).toBe('ganzer Tag')
  expect(einsatzDay('2026-11-21')).toBe('Sa, 21. Nov. 2026')
  const groups = byMonth([E('2026-10-16'), E('2026-11-13'), E('2026-11-18', { time: '17:15' }), E('2026-11-18'), E('2026-10-04')])
  expect(groups.map(([m, rows]) => [m, rows.map((r) => r.date + ' ' + r.time)])).toEqual([
    ['November 2026', ['2026-11-18 18:00', '2026-11-18 17:15', '2026-11-13 18:00']],
    ['Oktober 2026', ['2026-10-16 18:00', '2026-10-04 18:00']],
  ])
})
