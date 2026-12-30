import { describe, expect, it, test } from 'vitest'
import type { Day, Session } from './api'
import { calendarText, apparatusName, buildRotated, buildTable, canTake, filterDays, hallSummary, myUpcoming, nextSet, lastHeld, nextClashes, nextTraining, previewOccurrences, nextTrainingDay, tableRange } from './planTable'

const g = (id: string, resources: ('BO' | 'SR')[], slotPerson?: string, status: 'planned' | 'cancelled' = 'planned') =>
  ({ id: 'gs' + id, group: { id, name: 'Tu ' + id, level: 'L' }, resources, status, slots: [{ id: 's' + id, groupSessionId: 'gs' + id, person: slotPerson ? { id: slotPerson, name: slotPerson } : null, origin: null }] })
const sess = (t: string, groups: Session['groups'], status: 'planned' | 'cancelled' = 'planned'): Session => ({
  id: 'x' + t, training: { id: t, name: 'T' + t }, date: '', startTime: '18:00', endTime: '20:00', facility: { id: 'h', name: 'H' }, status, groups,
})
const day = (date: string, sessions: Session[], calendar: Day['calendar'] = []): Day => ({ date, calendar, absences: [], sessions, clashes: [] })

const days = [
  day('2026-11-09', [sess('1', [g('1', ['BO', 'SR'], 'me'), g('2', [])]), sess('2', [g('3', ['SR'], undefined, 'cancelled')])]),
  day('2026-11-10', [], [{ label: 'Ferien', noTraining: true, trainingId: null, facilityId: null }]),
  day('2026-11-11', [], [{ label: 'Hinweis', noTraining: false, trainingId: null, facilityId: null }]),
  day('2026-11-16', [sess('1', [g('1', ['SR'])], 'cancelled')]),
]

test('buildTable: columns, cells, closed days, weeks', () => {
  const t = buildTable(days, '2026-11-12')
  expect(t.trainings.map((x) => [x.name, x.groups.map((y) => y.name)])).toEqual([['T1', ['Tu 1', 'Tu 2']], ['T2', ['Tu 3']]])
  expect(t.weeks.map((w) => w.label)).toEqual(['KW 46 · 9.–15. Nov. 2026', 'KW 47 · 16.–22. Nov. 2026'])
  const [mon, tue] = t.weeks[0].rows
  expect(t.weeks[0].rows).toHaveLength(2) // A day with only a note has no row.
  expect(mon.cells.get('1')).toEqual({ kind: 'ok', resources: ['BO', 'SR'] })
  expect(mon.cells.get('3')).toEqual({ kind: 'cancelled' })
  expect(tue.closed).toBe('Ferien')
  expect(t.weeks[1].rows[0].cells.get('1')).toEqual({ kind: 'cancelled' })
})

test('filterDays by training and by own slot', () => {
  expect(filterDays(days, '2', 'me')[0].sessions.map((s) => s.training.id)).toEqual(['2'])
  const mine = filterDays(days, 'mine', 'me')
  expect(mine[0].sessions[0].groups.map((x) => x.group.id)).toEqual(['1'])
  expect(mine[0].sessions).toHaveLength(1)
})

test('buildTable orders trainings by start time, then name', () => {
  const late = sess('2', [g('3', ['SR'])])
  const early = { ...sess('1', [g('1', ['BO'])]), startTime: '17:15' }
  expect(buildTable([day('2026-11-09', [late, early])], '2026-11-12').trainings.map((x) => x.name)).toEqual(['T1', 'T2'])
})

test('buildRotated: groups with a cell per date, own groups, time label', () => {
  const r = buildRotated(days, '2026-11-12', 'me')
  expect(r.weeks).toEqual([{ label: 'KW 46', span: 2 }, { label: 'KW 47', span: 1 }])
  expect(r.dates.map((x) => x.date)).toEqual(['2026-11-09', '2026-11-10', '2026-11-16'])
  expect(r.dates[1].closed).toBe('Ferien')
  expect(r.trainings.map((x) => [x.name, x.time, x.groups.map((y) => y.name)])).toEqual([['T1', 'Mo 18:00–20:00', ['Tu 1', 'Tu 2']], ['T2', 'Mo 18:00–20:00', ['Tu 3']]])
  const tu1 = r.trainings[0].groups[0].cells
  expect(tu1.map((c) => c.cell.kind)).toEqual(['ok', 'none', 'cancelled'])
  expect(tu1[0]).toMatchObject({ gsId: 'gs1', mine: true })
  expect(buildRotated(days, '2026-11-12', 'me', true).trainings.map((x) => x.groups.map((y) => y.id))).toEqual([['1']])
})

test('buildRotated: differing weekdays show the weekday', () => {
  const fri = { ...sess('1', [g('1', ['BO'])]), startTime: '17:15', endTime: '18:45' }
  const r = buildRotated([day('2026-11-09', [sess('1', [g('1', ['BO'])])]), day('2026-11-13', [fri])], '2026-11-12', 'me')
  expect(r.trainings[0].time).toBe('Mo 18:00–20:00 · Fr 17:15–18:45')
})

test('nextTraining: first own planned session from today', () => {
  const d = [day('2026-11-09', [sess('1', [g('1', [], 'me')])]), day('2026-11-16', [sess('1', [g('1', [], 'me', 'cancelled')])]), day('2026-11-20', [sess('1', [g('1', [], 'me')])])]
  expect(nextTraining(d, '2026-11-12', 'me')?.day.date).toBe('2026-11-20')
  expect(nextTraining(d, '2026-11-09', 'me')?.day.date).toBe('2026-11-09')
  expect(nextTraining(d, '2026-11-12', 'other')).toBeNull()
})

test('canTake: open slot, no own slot in an overlapping session that day', () => {
  const open = sess('1', [g('1', [])])
  const own = sess('2', [g('2', [], 'me')])
  const later = { ...sess('3', [g('3', [], 'me')]), startTime: '20:00', endTime: '21:00' } // Touching at the end is not an overlap.
  const gs = open.groups[0]
  expect(canTake(day('d', [open]), open, gs, 'me')).toBe(true)
  expect(canTake(day('d', [open, later]), open, gs, 'me')).toBe(true)
  expect(canTake(day('d', [open, own]), open, gs, 'me')).toBe(false)
  expect(canTake(day('d', [sess('1', [g('1', [], 'me')])]), open, gs, 'me')).toBe(false) // The user already holds a slot in this same session.
  expect(canTake(day('d', [sess('1', [g('1', [], 'x')])]), open, open.groups[0], 'me')).toBe(true)
  expect(canTake(day('d', [open]), open, { ...gs, slots: [{ ...gs.slots[0], person: { id: 'x', name: 'x' } }] }, 'me')).toBe(false) // Nothing is open, because the only slot has a person.
})

test('nextTrainingDay: first date from today with a planned group, not cancelled, even without own slot', () => {
  const r = nextTrainingDay(days, '2026-11-10')
  expect(r).toBeNull() // The 16 November session is cancelled, so there is no result.
  const r2 = nextTrainingDay(days, '2026-11-09')!
  expect(r2.day.date).toBe('2026-11-09')
  expect(r2.rows.map((x) => x.group.group.name)).toEqual(['Tu 1', 'Tu 2'])
  expect(nextTrainingDay(days, '2026-11-17')).toBeNull()
})

test('myUpcoming: only own sessions from now on', () => {
  expect(myUpcoming(days, '2026-11-09', 'me').length).toBe(1)
  expect(myUpcoming(days, '2026-11-10', 'me')).toEqual([])
})

test('buildTable keeps groups without any apparatus plan (the Ti groups)', () => {
  const t = buildTable(days, '2026-11-12')
  expect(t.trainings[0].groups.map((x) => x.name)).toEqual(['Tu 1', 'Tu 2'])
  expect(buildTable([day('2026-11-09', [sess('1', [g('2', [])])])], '2026-11-12').trainings[0].groups.map((x) => x.name)).toEqual(['Tu 2'])
  expect(buildRotated([day('2026-11-09', [sess('1', [g('2', [])])])], '2026-11-12', 'me').trainings[0].groups.map((x) => x.name)).toEqual(['Tu 2'])
})

test('tableRange spans this and next week', () => {
  expect(tableRange('2026-11-27')).toBe('KW 48–49 · 23. Nov.–6. Dez.')
})

test('apparatusName knows the six codes in any case and nothing else', () => {
  expect(['BA', 'RE', 'bo', 'SR', 'SP', 'SSB'].map(apparatusName)).toEqual(['Barren', 'Reck', 'Boden', 'Schaukelringe', 'Sprung', 'Schulstufenbarren'])
  expect(apparatusName('K1-P')).toBeUndefined()
})

test('nextSet continues after the last set, clamped', () => {
  expect(nextSet(['a', 'b', 'c', 'd', 'e'], 3)).toEqual(['a', 'b', 'c'])
  expect(nextSet(['a', 'b', 'c', 'd', 'e'], 3, ['a', 'b', 'c'])).toEqual(['d', 'e', 'a'])
  expect(nextSet(['a', 'b', 'c'], 2, ['x'])).toEqual(['a', 'b'])
  expect(nextSet(['a', 'b'], 5)).toEqual(['a', 'b'])
  expect(nextSet([], 3)).toEqual([])
})

describe('lastHeld and nextClashes', () => {
  const dd = (date: string, status: 'planned' | 'cancelled', res: ('BO' | 'SR')[], clashes: Day['clashes'] = []) => ({ ...day(date, [sess('1', [g('1', res, undefined, status)])]), clashes })
  const clash = { date: '', facility: { id: 'h', name: 'H' }, resource: 'bo', from: '18:00', to: '20:00', capacity: 1, groups: [{ training: 'T1', group: 'a' }] } as unknown as Day['clashes'][number]
  const all = [dd('2026-11-02', 'planned', ['BO']), dd('2026-11-09', 'planned', ['SR']), dd('2026-11-16', 'cancelled', ['BO']), dd('2026-11-23', 'planned', ['BO'], [clash, clash])]
  it('takes the latest planned set before today', () => expect(lastHeld(all, '2026-11-20').get('1')).toEqual(['SR']))
  it('skips a cancelled session', () => expect(lastHeld([dd('2026-11-02', 'planned', ['BO']), day('2026-11-09', [sess('1', [g('1', ['SR'])], 'cancelled')])], '2026-11-20').get('1')).toEqual(['BO']))
  it('skips a cancelled group', () => expect(lastHeld([dd('2026-11-02', 'planned', ['BO']), dd('2026-11-09', 'cancelled', ['SR'])], '2026-11-20').get('1')).toEqual(['BO']))
  it('ignores today and later', () => expect(lastHeld(all, '2026-11-09').get('1')).toEqual(['BO']))
  it('counts clashes of the next training', () => {
    expect(nextClashes(all, '2026-11-20', '1', 'T1')).toBe(2)
    expect(nextClashes(all, '2026-11-20', '1', 'Other')).toBe(0)
    expect(nextClashes(all, '2026-12-01', '1', 'T1')).toBeNull()
  })
})

describe('previewOccurrences', () => {
  const rot = ['bo', 'sr', 'sp', 'ba', 're']
  // 11 January 2026 is a Sunday.
  it('lists two times a week in date order and wraps the rotation', () => {
    const r = previewOccurrences([{ weekday: 5, startTime: '18:00' }, { weekday: 1, startTime: '18:00' }], rot, 3, '2026-01-11')
    expect(r.map((x) => x.date)).toEqual(['2026-01-12', '2026-01-16', '2026-01-19', '2026-01-23'])
    expect(r.map((x) => x.codes.join(''))).toEqual(['bosrsp', 'bare' + 'bo', 'srspba', 'rebosr'])
  })
  it('includes today and orders same-day times by start', () => {
    const r = previewOccurrences([{ weekday: 1, startTime: '19:00' }, { weekday: 1, startTime: '17:00' }], rot, 1, '2026-01-12', undefined, 2)
    expect(r.map((x) => x.startTime)).toEqual(['17:00', '19:00'])
  })
  it('continues after the last held set, and restarts when it is not in the ring', () => {
    const t = [{ weekday: 1, startTime: '18:00' }]
    expect(previewOccurrences(t, rot, 3, '2026-01-12', ['bo', 'sr', 'sp'], 1)[0].codes).toEqual(['ba', 're', 'bo'])
    expect(previewOccurrences(t, rot, 3, '2026-01-12', ['zz'], 1)[0].codes).toEqual(['bo', 'sr', 'sp'])
  })
  it('clamps perSession to the rotation length and handles no rotation or no times', () => {
    expect(previewOccurrences([{ weekday: 1, startTime: '18:00' }], ['bo', 'sr'], 5, '2026-01-12', undefined, 1)[0].codes).toEqual(['bo', 'sr'])
    expect(previewOccurrences([{ weekday: 1, startTime: '18:00' }], [], 3, '2026-01-12', undefined, 1)[0].codes).toEqual([])
    expect(previewOccurrences([], rot, 3, '2026-01-12')).toEqual([])
  })
})

describe('hallSummary', () => {
  const codes = ['ba', 're', 'bo', 'ssb']
  const name = (c: string) => ({ ba: 'Barren', re: 'Reck', bo: 'Boden', ssb: 'Schulstufenbarren' })[c]!
  it('groups equal counts and lists the missing ones', () =>
    expect(hallSummary({ ba: 1, re: 1, bo: 1, ssb: 0 }, codes, name)).toEqual({ text: 'Je 1× Barren, Reck, Boden · kein SSB', none: ['ssb'] }))
  it('keeps mixed counts apart, most first', () =>
    expect(hallSummary({ ba: 1, re: 2, bo: 2, ssb: 0 }, codes, name).text).toBe('2× Reck, Boden · 1× Barren · kein SSB'))
  it('says so when there is no apparatus', () =>
    expect(hallSummary({ ba: 0, re: 0, bo: 0, ssb: 0 }, codes, name).text).toBe('Keine Geräte'))
})

test('calendarText: the label alone, the skipped groups, or the groups of a note', () => {
  const groups = [{ name: 'A' }, { name: 'B' }]
  expect(calendarText({ label: 'Ferien', noTraining: true, groups: [] })).toBe('Ferien')
  expect(calendarText({ label: 'Ferien', noTraining: true, groups })).toBe('Ferien: kein Training für A, B')
  expect(calendarText({ label: 'Besuch', noTraining: false, groups })).toBe('Besuch (A, B)')
})

test('buildTable: an entry for single groups is a note on a day with training, and names the groups on a day without', () => {
  const c = { label: 'Ferien', noTraining: true, trainingId: null, facilityId: null, groups: [{ id: '2', name: 'Tu 2' }] }
  const rows = buildTable([day('2026-11-09', [sess('1', [g('1', ['BO'])])], [c]), day('2026-11-10', [], [c])], '2026-11-12').weeks[0].rows
  expect(rows[0]).toMatchObject({ notes: ['Ferien: kein Training für Tu 2'], closed: null })
  expect(rows[1].closed).toBe('Ferien: kein Training für Tu 2')
})

test('closed day prefers the whole-day entry', () => {
  const c = { label: 'Lager', noTraining: true, trainingId: null, facilityId: null, groups: [{ id: '1', name: 'A1' }] }
  const all = { label: 'Schulferien', noTraining: true, trainingId: null, facilityId: null, groups: [] }
  const rows = buildTable([day('2026-11-10', [], [c, all])], '2026-11-12').weeks[0].rows
  expect(rows[0].closed).toBe('Schulferien')
})
