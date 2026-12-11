import { expect, test } from 'vitest'
import type { Participant, Training } from './api'
import { also, generateLabel, groupLabel, groupRefs, initialFilter, movedText, visible } from './gymnasts'

const g = (id: string, groupId: string | null, archived = false, roles: Participant['roles'] = ['participant']): Participant => ({ id, name: id, roles, groupIds: groupId ? [groupId] : [], archived, hasLogin: false, jsNumber: null })

test('visible filters by group and archived', () => {
  const l = [g('a', 'x'), g('b', 'y'), g('c', 'x', true)]
  expect(visible(l, 'x', false).map((p) => p.id)).toEqual(['a'])
  expect(visible(l, 'x', true).map((p) => p.id)).toEqual(['a', 'c'])
  expect(visible(l, null, false).map((p) => p.id)).toEqual(['a', 'b'])
})

test('labels', () => {
  expect(groupLabel({ name: 'Tu 1', level: 'Rookies – K1' })).toBe('Tu 1 · Rookies – K1')
  expect(groupLabel({ name: 'Tu 1', level: '' })).toBe('Tu 1')
  expect(also(g('a', 'x'))).toBe('')
  expect(also(g('a', 'x', false, ['coach', 'participant']))).toBe('Leitung · Login')
  expect(movedText('Pascal', 'Tu 2')).toBe('Pascal nach Tu 2 verschoben')
})

test('groupRefs skips archived trainings and groups', () => {
  const grp = (id: string, archived = false) => ({ id, name: id, level: '', archived }) as Training['groups'][number]
  const t = (id: string, archived: boolean, groups: Training['groups']) => ({ id, name: 'T' + id, archived, groups }) as Training
  const r = groupRefs([t('1', false, [grp('a'), grp('b', true)]), t('2', true, [grp('c')])], () => 'Mo')
  expect(r).toEqual([{ id: 'a', name: 'a', level: '', sub: 'T1 · Mo' }])
})

test('initialFilter keeps a remembered group that still exists', () => {
  expect(initialFilter(null, ['a'])).toBe('all')
  expect(initialFilter('a', ['a', 'b'])).toBe('a')
  expect(initialFilter('gone', ['a'])).toBe('all')
  expect(initialFilter('all', ['a'])).toBe('all')
})

test('generateLabel counts dates', () => {
  expect(generateLabel(42)).toBe('42 Termine erzeugen')
  expect(generateLabel(1)).toBe('1 Termin erzeugen')
})
