import { describe, expect, it, test } from 'vitest'
import type { Einsatz } from './api'
import { einsaetze, buildPayCsv, byMonth, computePay, count, total, type PersonEinsatz, chf, DEFAULT_SEASON, einsatzDay, einsatzWhen, formula, initialPeriod, parseRate, resolve, seasonLine, seasonOf, seasonOptions, seasonStarting, validRange, withKind, yearOptions } from './pay'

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
  expect(seasonLine({ startMonth: 2, startDay: 14 }, now)).toMatch(/^Endet am Tag davor: 13\. Feb\. Aktuelle/)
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

const e = (o: Partial<PersonEinsatz>): PersonEinsatz => ({ personId: 'p1', name: 'Marco', date: '2026-11-02', kind: 'Training', time: '17:15', durationMin: 90, groups: [{ id: 'g1', name: 'Tu 1' }], function: 'leiter', drove: false, ...o })
describe('pay computed in the web', () => {
  const RATES = { leiter: 30, hilfsleiter: 20, fahrt: 15 }
  it('rounds in cents and sums the rows', () => {
    const es = [e({}), e({ date: '2026-11-09' }), e({ date: '2026-11-16' })]
    expect(total(count(es), { leiter: 0.07, hilfsleiter: 0, fahrt: 0 })).toBe(0.21)
    const { rows, sum } = computePay([...es, e({ personId: 'p2', name: 'Anna', function: 'hilfsleiter' })], RATES)
    expect(rows.map((r) => [r.person.name, r.leiter, r.hilfsleiter, r.total])).toEqual([['Anna', 0, 1, 20], ['Marco', 3, 0, 90]])
    expect(sum).toEqual({ leiter: 3, hilfsleiter: 1, fahrten: 0, total: 110 })
  })
  it('counts a Fahrt where the Einsatz says so', () => {
    expect(count([e({}), e({ kind: 'Wettkampf', drove: true })])).toEqual({ leiter: 2, hilfsleiter: 0, fahrten: 1 })
  })
  it('writes a CSV with BOM, CRLF, plain amounts and quoted fields', () => {
    const csv = buildPayCsv([e({ name: 'Marco; "M"' }), e({ name: 'Marco; "M"', kind: 'Wettkampf', date: '2026-11-21', time: null, drove: true })], { leiter: 1000, hilfsleiter: 20, fahrt: 2000.5 }, '2026-08-01', '2026-11-27')
    const lines = csv.split('\r\n')
    expect(csv.startsWith('\uFEFFAbrechnung 2026-08-01 bis 2026-11-27\r\n\r\nName;Einsätze Leiter/in;')).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    expect(lines[3]).toBe('"Marco; ""M""";2;1000.00;0;20.00;1;2000.50;4000.50')
    expect(lines[4]).toBe('Total;2;1000.00;0;20.00;1;2000.50;4000.50')
    expect(lines.slice(6, 9)).toEqual(['Name;Datum;Tätigkeit;Gruppen;Zeit;Dauer;Als;Fahrt', '"Marco; ""M""";2026-11-02;Training;Tu 1;17:15;90;Leiter/in;', '"Marco; ""M""";2026-11-21;Wettkampf;Tu 1;;90;Leiter/in;ja'])
  })
  it('shows full names in both tables when given', () => {
    const lines = buildPayCsv([e({ name: 'Anna M.' })], RATES, 'a', 'b', new Map([['p1', 'Anna Meier']])).split('\r\n')
    expect(lines.filter((l) => l.startsWith('Anna Meier;'))).toHaveLength(2)
  })
})

describe('Einsätze from the leader rows', () => {
  const row = (o: object = {}) => ({ date: '2026-11-02', personId: 'p1', groupId: 'g1', rowId: 'r', function: 'hilfsleiter' as const, time: '17:15', kind: 'Training' as const, durationMin: 90, ...o })
  const run = (leaders: ReturnType<typeof row>[], drivers: { date: string; personId: string }[] = []) => einsaetze({ leaders, drivers }, () => 'Marco', (id) => `Tu ${id}`)
  it('merges groups of one start time, splits another, and leiter wins', () => {
    expect(run([row(), row({ groupId: 'g2', function: 'leiter' })])).toMatchObject([{ groups: [{ name: 'Tu g1' }, { name: 'Tu g2' }], function: 'leiter' }])
    expect(run([row(), row({ groupId: 'g2', time: '18:00' })])).toHaveLength(2)
  })
  it('counts one Einsatz per day on another kind of day and a Fahrt only on a Wettkampf', () => {
    expect(run([row({ kind: 'Lagertag', time: null }), row({ kind: 'Lagertag', time: '09:00', groupId: 'g2' })])).toHaveLength(1)
    const d = [{ date: '2026-11-02', personId: 'p1' }]
    expect(run([row({ kind: 'Wettkampf' })], d)[0].drove).toBe(true)
    expect(run([row()], d)[0].drove).toBe(false)
  })
})
