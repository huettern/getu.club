import { expect, test } from 'vitest'
import type { GroupSession } from './api'
import { canUndo, coachParts, groupGaps, groupLabel, nextLabel, phaseOf, slotGroups } from './startLogic'

const slot = (person?: string, until?: string) => ({ id: 's', groupSessionId: 'gs', person: person ? { id: person, name: person } : null, origin: null, until })
const g = (id: string, ...slots: ReturnType<typeof slot>[]) => ({ id: 'gs' + id, group: { id, name: 'Tu ' + id, level: 'L' }, resources: [], status: 'planned', slots }) as GroupSession

test('phaseOf: start runs, end is over, other days', () => {
  const p = (d: string, t: string) => phaseOf('2026-11-12', '18:00', '20:00', d, t)
  expect(p('2026-11-12', '17:59')).toBe('upcoming')
  expect(p('2026-11-12', '18:00')).toBe('running')
  expect(p('2026-11-12', '19:59')).toBe('running')
  expect(p('2026-11-12', '20:00')).toBe('over')
  expect(p('2026-11-11', '23:00')).toBe('upcoming')
  expect(p('2026-11-13', '00:00')).toBe('over')
})

test('nextLabel by phase', () => {
  expect(nextLabel('upcoming', true, true)).toBe('Nächstes Training · heute')
  expect(nextLabel('upcoming', false, true)).toBe('Nächstes Training')
  expect(nextLabel('running', true, true)).toBe('Läuft gerade')
  expect(nextLabel('over', true, true)).toBe('Vorbei – Anwesenheit erfassen')
  expect(nextLabel('over', true, false)).toBe('Vorbei')
})

test('groupGaps: mine first within a date, onlyMine filters, a missing flag counts as not mine', () => {
  const t = (date: string, id: string, mine?: boolean) => ({ date, group: { id, name: id }, training: { id: 't', name: 't' }, sessionId: `${date}${id}`, startTime: '17:30', ...(mine !== undefined && { mine }) })
  const gaps = [t('2026-11-17', '2', false), t('2026-11-17', '1', true), t('2026-11-16', '2'), t('2026-11-16', '3', false)]
  expect(groupGaps(gaps, false).map(([d, l]) => [d, l.map((x) => x.group.id)])).toEqual([['2026-11-17', ['1', '2']], ['2026-11-16', ['2', '3']]])
  expect(groupGaps(gaps, true).map(([d, l]) => [d, l.length])).toEqual([['2026-11-17', 1]])
})

test('coachParts: Du, names, open count, none, early leave', () => {
  expect(coachParts(g('1', slot('me'), slot('Marco'), slot()), 'me')).toEqual({ names: ['Du', 'Marco'], untils: [], open: 1 })
  expect(coachParts(g('1'), 'me')).toEqual({ names: [], untils: [], open: 0 })
  expect(coachParts(g('1', slot('Marco', '19:15'), slot('Lea', '20:00')), 'me', '20:00').untils).toEqual(['Marco nur bis 19:15'])
})

test('groupLabel: name and level', () => {
  expect(groupLabel({ name: 'Tu 1', level: 'K5' })).toBe('Tu 1 – K5')
  expect(groupLabel({ name: 'Tu 1', level: '' })).toBe('Tu 1')
})

test('slotGroups: one entry per consecutive time slot', () => {
  const r = (startTime: string, endTime: string, n: string) => ({ session: { startTime, endTime }, n })
  const out = slotGroups([r('18:00', '20:00', 'a'), r('18:00', '20:00', 'b'), r('20:00', '21:00', 'c')])
  expect(out.map((s) => [s.time, s.rows.map((x) => x.n)])).toEqual([['18:00–20:00', ['a', 'b']], ['20:00–21:00', ['c']]])
})

test('canUndo: only more than 48 h before the start', () => {
  const now = new Date('2026-11-10T18:00:00+01:00')
  expect(canUndo('2026-11-12', '18:01', now)).toBe(true)
  expect(canUndo('2026-11-12', '18:00', now)).toBe(false)
  expect(canUndo('2026-11-11', '10:00', now)).toBe(false)
})
