import { expect, test } from 'vitest'
import type { Day, GroupSession, Session } from './api'
import { coachOverview } from './coachOverviewLogic'

const gs = (id: string, persons: (string | null)[]): GroupSession => ({
  id: 'gs' + id, group: { id, name: 'Ti ' + id, level: '' }, resources: [], status: 'planned',
  slots: persons.map((p, i) => ({ id: `${id}-${i}`, groupSessionId: 'gs' + id, person: p ? { id: p, name: p } : null, origin: null })),
})
const sess = (date: string, groups: GroupSession[], status: Session['status'] = 'planned'): Session => ({ id: date, training: { id: 't', name: 'T' }, date, startTime: '18:00', endTime: '20:00', facility: { id: 'h', name: 'Halle' }, status, groups })
const day = (date: string, sessions: Session[], absences: Day['absences'] = []): Day => ({ date, calendar: [], absences, sessions, clashes: [] })
const people = [{ id: 'Mia', name: 'Mia', roles: ['coach' as const] }, { id: 'Ben', name: 'Ben', roles: ['coach' as const] }, { id: 'Ada', name: 'Ada', roles: ['participant' as const] }]
const now = new Date('2027-01-06T12:00:00Z')

test('columns are coaches and slot holders by name, rows are days with a planned session', () => {
  const o = coachOverview([
    day('2027-01-08', [sess('2027-01-08', [gs('1', ['Zed']), gs('2', ['Mia'])])], [{ person: { id: 'Ben', name: 'Ben' }, kind: 'E' }]),
    day('2027-01-09', [sess('2027-01-09', [gs('1', [null])], 'cancelled')]),
  ], people, now)
  expect(o.columns.map((c) => c.name)).toEqual(['Ben', 'Mia', 'Zed'])
  expect(o.rows.map((r) => r.date)).toEqual(['2027-01-08'])
  expect(o.rows[0].cells.get('Ben')).toEqual({ groups: [], absence: 'E' })
  expect(o.rows[0].cells.get('Mia')!.groups.map((g) => g.name)).toEqual(['Ti 2'])
  expect(o.summary).toBe('Keine offenen Plätze')
})

test('open places are counted, but a group session is offered once and not after it ended', () => {
  const o = coachOverview([day('2027-01-05', [sess('2027-01-05', [gs('1', [null])])]), day('2027-01-08', [sess('2027-01-08', [gs('1', [null, null])])])], people, now)
  expect(o.rows.map((r) => [r.open, r.assignable.map((x) => x.slotId)])).toEqual([[1, []], [2, ['1-0']]])
  expect(o.summary).toBe('3 offene Plätze an 2 Tagen')
})
