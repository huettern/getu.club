import { expect, test } from 'vitest'
import type { Day, GroupSession, Session } from './api'
import { candidates, coachOverview } from './coachOverviewLogic'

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

const coaches = ['Ada', 'Ben', 'Cem', 'Dia', 'Eli', 'Fay', 'Gil'].map((n) => ({ id: n, name: n, roles: ['coach' as const] }))
const at = (s: Session, id: string, startTime: string, endTime: string): Session => ({ ...s, id, startTime, endTime })

test('who can lead: no entry before Eventuell, fewest slots then name; absent and overlapping cannot', () => {
  const days = [
    day('2027-01-08', [
      sess('2027-01-08', [gs('1', ['Ben', null]), gs('2', ['Cem'])]),
      at(sess('2027-01-08', [gs('3', ['Dia'])]), 'late', '20:00', '21:00'), // Starts when the first ends: no overlap.
      at(sess('2027-01-08', [gs('4', ['Gil'])]), 'early', '17:00', '18:30'),
      sess('2027-01-08', [gs('5', ['Ada'])], 'cancelled'),
    ], [{ person: { id: 'Eli', name: 'Eli' }, kind: 'A' }, { person: { id: 'Fay', name: 'Fay' }, kind: 'E' }]),
    day('2027-01-15', [sess('2027-01-15', [gs('6', ['Ada'])])]),
  ]
  const c = candidates(days, coaches, 'gs1', 'Januar')
  expect(c.free).toEqual([
    { id: 'Ada', name: 'Ada', text: '1 Einsatz im Januar' },
    { id: 'Dia', name: 'Dia', text: '1 Einsatz im Januar, leitet danach Ti 3' },
    { id: 'Fay', name: 'Fay', text: 'Eventuell, 0 Einsätze im Januar' },
  ])
  // Ben already holds the other slot of the same group.
  expect(c.cannot).toEqual({ summary: '4 weitere können nicht', reasons: 'Cem und Gil leiten zur selben Zeit eine andere Gruppe. Ben ist hier schon eingeteilt. Eli ist abwesend.' })
})

test('group view: names and open places per group session, a closed day is one line', () => {
  const o = coachOverview([
    day('2027-01-08', [sess('2027-01-08', [gs('1', ['Mia', null]), gs('2', ['Ben'])])]),
    { ...day('2027-01-29', []), calendar: [{ label: 'Generalversammlung', noTraining: true, trainingId: null, facilityId: null }] },
  ], people, now)
  expect(o.groups.map((g) => g.name)).toEqual(['Ti 1', 'Ti 2'])
  expect(o.rows[0].byGroup.get('1')!.map((e) => [e.names, e.open, e.slot?.slotId])).toEqual([[['Mia'], 1, '1-1']])
  expect(o.closed).toEqual([{ date: '2027-01-29', text: 'Generalversammlung, kein Training' }])
})
