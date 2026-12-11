import { expect, test } from 'vitest'
import type { Training } from './api'
import { trainingSummary } from './rules'

const time = (weekday: number, facility: string) => ({ id: '', trainingId: '', weekday, startTime: '18:00', endTime: '20:00', facility: { id: facility, name: facility } })
const t = (times: Training['times'], groups = 3): Training => ({
  id: 't', name: 'T', color: 'petrol', pos: 0, archived: false, times,
  groups: Array.from({ length: groups }, () => ({ archived: false }) as Training['groups'][number]),
})

test('trainingSummary', () => {
  expect(trainingSummary(t([time(5, 'Turnhalle'), time(1, 'Turnhalle')]))).toBe('Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen')
  expect(trainingSummary(t([], 1))).toBe('Keine Trainingszeiten · 1 Gruppe')
})
