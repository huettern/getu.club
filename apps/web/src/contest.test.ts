import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClubKeys } from './api'
import { focusBelow } from './contestUi'
import { average, fmt, agoText, toggled, bestLabel, gymnastBests, topGrades, keyProblem, missing, nextDown, parseGrade, progress, rankContest, rankSeason, type Contest , entryChanges, rebase, gradesOn, settle } from './contest'

// The same cases run on Android and iOS (ADR 0019 decision 3).
const golden = JSON.parse(readFileSync(new URL('../../../packets/getu/golden/contest.json', import.meta.url), 'utf8'))

describe('golden cases', () => {
  for (const c of golden.contest) it(`contest: ${c.name}`, () => expect(rankContest(c.input.contest)).toEqual(c.output))
  for (const c of golden.season) it(`season: ${c.name}`, () => expect(rankSeason(c.input.contests, c.input.season)).toEqual(c.output))
  for (const c of golden.gymnast) it(`gymnast: ${c.name}`, () => expect(gymnastBests(c.input.contests, c.input.personId, c.input.season)).toEqual(c.output))
})

describe('grades', () => {
  it('reads 935, 9.35 and 9,35 as 9.35', () => {
    for (const t of ['935', '9.35', '9,35', ' 9,35 ']) expect(parseGrade(t)).toEqual({ value: 935 })
  })
  it('reads short and padded forms', () => {
    expect(parseGrade('9')).toEqual({ value: 900 })
    expect(parseGrade('9.5')).toEqual({ value: 950 })
    expect(parseGrade('10')).toEqual({ value: 1000 })
    expect(parseGrade('1000')).toEqual({ value: 1000 })
    expect(parseGrade('0.05')).toEqual({ value: 5 })
    expect(parseGrade('')).toEqual({ clear: true })
  })
  it('refuses out of range and nonsense', () => {
    for (const t of ['1001', '10.01', '11']) expect(parseGrade(t)).toEqual({ error: 'Noten gehen von 0.00 bis 10.00.' })
    for (const t of ['abc', '9.355', '-1', '12345', '9..3']) expect(parseGrade(t)).toHaveProperty('error')
  })
  it('shows hundredths with two decimals', () => {
    expect([fmt(935), fmt(1000), fmt(5), fmt(0)]).toEqual(['9.35', '10.00', '0.05', '0.00'])
  })
  it('rounds the average half up in integers', () => {
    expect(average(3741, 4)).toBe(935)
    expect(average(3742, 4)).toBe(936)
    expect(average(1, 2)).toBe(1)
  })
})

const c: Contest = {
  id: 'c', date: '2027-03-20', status: 'live', disciplines: ['RE', 'BO', 'SR'],
  entries: [
    { personId: 'a', category: 'K3', disciplines: ['RE', 'BO', 'SR'], scores: [{ discipline: 'RE', value: 900 }] },
    { personId: 'b', category: 'K3', disciplines: ['RE', 'BO'], scores: [{ discipline: 'RE', value: 910 }, { discipline: 'BO', value: 920 }] },
  ],
}
describe('contest helpers', () => {
  it('counts progress over the entries own disciplines and lists what is missing', () => {
    expect(progress(c)).toEqual({ done: 3, all: 5 })
    expect(missing(c)).toEqual([{ personId: 'a', discipline: 'BO' }, { personId: 'a', discipline: 'SR' }])
  })
  it('moves down past people who do not compete on the apparatus', () => {
    const avail = [[true, true], [true, false], [true, true]]
    expect(nextDown(avail, 0, 1)).toEqual([2, 1])
    expect(nextDown(avail, 2, 0)).toBeNull()
  })
})

describe('key problem', () => {
  const k = (scopes: number[], keyedAdmins: number): ClubKeys => ({ scopes: scopes.map((scope) => ({ scope, epoch: 1, rotate: false })), wraps: [], keyedAdmins })
  it('names what is missing, in this order', () => {
    expect(keyProblem(undefined, true)).toBe('')
    expect(keyProblem(k([], 0), true)).toMatch(/noch nicht eingerichtet/)
    expect(keyProblem(k([1], 1), true)).toMatch(/zwei Admins/)
    expect(keyProblem(k([1, 2], 1), true)).toMatch(/zwei Admins/)
    expect(keyProblem(k([1, 2], 2), false)).toBe('locked')
    expect(keyProblem(k([1, 2], 2), true)).toBe('')
  })
})

describe('best label', () => {
  const season = { from: '2026-08-01', to: '2027-07-31' }
  const mk = (id: string, date: string, v: number): Contest => ({ id, date, status: 'closed', disciplines: ['RE'], entries: [{ personId: 'a', category: 'K3', disciplines: ['RE'], scores: [{ discipline: 'RE', value: v }] }] })
  const all = [mk('1', '2025-05-01', 900), mk('2', '2026-09-01', 880), mk('3', '2026-11-01', 890), mk('4', '2027-03-01', 950), mk('5', '2027-04-01', 950)]
  it('tells first start, personal best, season best and nothing', () => {
    expect(bestLabel(all, all[0], 'a', season)).toBe('Erster Start')
    expect(bestLabel(all, all[1], 'a', season)).toBe('')
    expect(bestLabel(all, all[2], 'a', season)).toBe('Saisonbest')
    expect(bestLabel(all, all[3], 'a', season)).toBe('Bestleistung')
    expect(bestLabel(all, all[4], 'a', season)).toBe('')
  })
})

describe('live note', () => {
  it('words the age of the last refresh', () => {
    expect([agoText(0), agoText(1), agoText(8), agoText(75), agoText(300), agoText(7200)]).toEqual(['vor 0 Sekunden', 'vor 1 Sekunde', 'vor 8 Sekunden', 'vor 1 Minute', 'vor 5 Minuten', 'vor über einer Stunde'])
  })
  it('finds the top grade per apparatus', () => {
    expect([...topGrades([[{ code: 'RE', value: 920 }, { code: 'BO' }], [{ code: 'RE', value: 935 }, { code: 'BO', value: 900 }]])]).toEqual([['RE', 935], ['BO', 900]])
  })
})

describe('person apparatus', () => {
  const order = ['RE', 'BO', 'SR', 'SP', 'BA']
  it('drops and re-adds one apparatus in order and keeps the last', () => {
    expect(toggled(order, 'BA', order)).toEqual(['RE', 'BO', 'SR', 'SP'])
    expect(toggled(['RE', 'SP'], 'BO', order)).toEqual(['RE', 'BO', 'SP'])
    expect(toggled(['RE'], 'RE', order)).toEqual(['RE'])
  })
})

describe('Enter in the grade grid', () => {
  afterEach(() => { delete (globalThis as { document?: unknown }).document })
  const stub = () => {
    const focused: string[] = []
    ;(globalThis as { document?: unknown }).document = { querySelector: (q: string) => ({ focus: () => focused.push(q) }), activeElement: { blur: () => focused.push('blur') } }
    return focused
  }
  it('focuses the next person with that apparatus in the same column and skips one without it', () => {
    const f = stub()
    focusBelow([[true, true], [true, false], [true, true]], 0, 1)
    focusBelow([[true, true], [true, false], [true, true]], 0, 0)
    expect(f).toEqual(['[data-cell="2:1"]', '[data-cell="1:0"]'])
  })
  it('leaves the grid after the last cell of a column', () => {
    const f = stub()
    focusBelow([[true], [true]], 1, 0)
    expect(f).toEqual(['blur'])
  })
})

describe('the entries a contest form saves', () => {
  const loaded = { a: { id: 'ea', category: 'K1', disciplines: ['BA', 'RE'] }, b: { id: 'eb', category: 'K2', disciplines: ['BA'] }, c: { id: 'ec', category: 'K3', disciplines: ['BA'] } }
  const mine = { a: { category: 'K4', disciplines: ['RE', 'BA'] }, b: { category: 'K2', disciplines: ['BA'] }, d: { category: 'K1', disciplines: ['BA'] } }

  it('are only the added, changed and removed ones', () => {
    expect(entryChanges(loaded, mine, ['BA', 'RE'], () => 'new')).toEqual({
      upsert: [{ id: 'ea', personId: 'a', category: 'K4' }, { id: 'new', personId: 'd', category: 'K1', disciplines: ['BA'], added: true }],
      remove: ['c'],
    })
  })
  it('stay on top of a list somebody else changed', () => {
    // Meanwhile: «a» was removed, «b» got another category, «e» was added.
    const fresh = { b: { id: 'eb', category: 'K5', disciplines: ['BA'] }, c: loaded.c, e: { id: 'ee', category: 'K1', disciplines: ['RE'] } }
    expect(rebase(loaded, mine, fresh)).toEqual({
      starts: { b: { category: 'K5', disciplines: ['BA'] }, d: mine.d, e: { category: 'K1', disciplines: ['RE'] } },
      gone: ['a'],
    })
  })
})

describe('the contest form', () => {
  it('counts the grades of an apparatus over every stored entry', () => {
    expect(gradesOn([{ scores: [{ discipline: 'BA' }, { discipline: 'RE' }] }, { scores: [{ discipline: 'BA' }] }], 'BA')).toBe(2)
  })
  it('removes a person again whose adding got no answer', () => {
    const loaded = { a: { id: 'ea', category: 'K1', disciplines: ['BA'] } }
    const added = { d: { category: 'K2', disciplines: ['BA'] } }
    const sent = entryChanges(loaded, { a: loaded.a, ...added }, ['BA'], () => 'new')
    const fresh = { ...loaded, d: { id: 'new', ...added.d } }
    const mine = { a: { category: 'K1', disciplines: ['BA'] } } // «d» removed again
    const r = settle(loaded, sent, mine, fresh, ['BA'])
    expect(r.theirs).toBe(false)
    expect(entryChanges(fresh, r.starts, ['BA'], () => '').remove).toEqual(['d'])
    // Somebody else changed «a» as well: the user is told, and «d» still goes.
    const other = settle(loaded, sent, mine, { ...fresh, a: { ...loaded.a, category: 'K5' } }, ['BA'])
    expect([other.theirs, Object.keys(other.starts)]).toEqual([true, ['a']])
    // The save never arrived.
    expect(settle(loaded, sent, mine, loaded, ['BA']).theirs).toBe(false)
  })
})

