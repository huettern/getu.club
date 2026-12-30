import { expect, test } from 'vitest'
import type { PlanItem, PlanPreview } from './api'
import { buildPreview, subCells } from './previewTable'

const item = (date: string, training: string, start: string, groups: PlanItem['groups']): PlanItem =>
  ({ action: 'update', date, training, startTime: start, endTime: '20:00', facility: { id: 'h', name: 'H' }, groups })
const grp = (group: string, action: PlanItem['groups'][number]['action'], resources: ('BO' | 'SR' | 'SP')[], before: ('BO' | 'SR' | 'SP')[] | null = null) =>
  ({ group, action, resources, coaches: [{ name: null }], before: before && { resources: before, coaches: [{ name: 'Anna' }] } })
const p: PlanPreview = {
  token: 't',
  summary: { create: 0, update: 0, unchanged: 0, remove: 0, kept: 0, conflicts: 0, clashes: 0 },
  clashes: [],
  skipped: [{ date: '2026-11-17', training: null, label: 'Ferien' }, { date: '2026-11-18', training: 'B', label: 'Hallenfest' }],
  items: [item('2026-11-16', 'B', '18:00', [grp('B1', 'create', ['BO'])]), item('2026-11-16', 'A', '17:15', [grp('A1', 'update', ['SR'], ['BO'])])],
}

test('buildPreview: columns by start time, one row per date, skipped days', () => {
  const t = buildPreview(p, '2026-11-16', '2026-11-18')
  expect(t.columns.map((c) => c.name)).toEqual(['A', 'B'])
  expect(t.rows.map((r) => r.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18'])
  expect(buildPreview(p, '2026-11-15', '2026-11-19').rows.map((r) => r.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18']) // Dates without sessions are hidden.
  expect(t.rows[0].cells.get('A|A1')).toEqual({ action: 'update', now: ['SR'], before: ['BO'] })
  expect(t.rows[1]).toMatchObject({ closed: true, labels: ['Ferien'] })
  expect(t.rows[2]).toMatchObject({ closed: false, labels: ['Hallenfest'] }) // The row is limited to one training.
})

test('subCells: changed discipline carries the old one, remove shows old only', () => {
  expect(subCells({ action: 'update', now: ['SR', 'SP'], before: ['BO', 'SP'] })).toEqual([{ text: 'SR', old: 'BO' }, { text: 'SP', old: undefined }])
  expect(subCells({ action: 'remove', now: [], before: ['BO'] })).toEqual([{ text: '', old: 'BO' }])
  expect(subCells({ action: 'create', now: ['BO'], before: null })).toEqual([{ text: 'BO' }])
})

test('an entry for single groups names them and does not close the day', () => {
  const t = buildPreview({ ...p, items: [], skipped: [{ date: '2026-11-17', training: null, label: 'Ferien', groups: [{ id: '1', name: 'A1' }] }] }, '2026-11-16', '2026-11-18')
  expect(t.rows[0]).toMatchObject({ closed: false, labels: ['Ferien: kein Training für A1'] })
})
