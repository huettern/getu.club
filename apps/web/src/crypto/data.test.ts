import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceDay, ResealItem, ResealWrite } from '../api'
import { openCt, sealCt, type FieldKeys } from './fields'
import * as k from './keys'
import { resetKeys, setKeyState } from './store'

const srv = vi.hoisted(() => ({ items: [] as unknown[], puts: [] as unknown[][] }))
vi.mock('../api', async (orig) => ({
  ...(await orig<typeof import('../api')>()),
  api: {
    reseal: async () => ({ items: srv.items.splice(0, 100), remaining: srv.items.length }),
    putReseal: async (w: unknown[]) => (srv.puts.push(w), { written: w.length, skipped: 0 }),
  },
}))
vi.mock('./flow', () => ({ loadClub: async () => {} }))

const club = 'e143aff2-4d35-c4ef-e200-4494048af003'
const ck1 = new Uint8Array(32).fill(1)
const ck2 = new Uint8Array(32).fill(2)
const bk = new Uint8Array(32).fill(9)
// fresh copies: a key state that is dropped wipes its keys
const keys = (over: Partial<FieldKeys> = {}): FieldKeys => ({
  clubId: club,
  current: new Map([[1, { epoch: 2, ck: ck2.slice() }], [2, { epoch: 2, ck: ck2.slice() }], [3, { epoch: 2, ck: ck2.slice() }]]),
  held: new Map([['1.1', ck1.slice()], ['1.2', ck2.slice()], ['2.2', ck2.slice()], ['3.2', ck2.slice()]]),
  bk: bk.slice(), readOnly: [], keyedAdmins: 2, ...over,
})
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
beforeAll(() => k.loadSodium())
beforeEach(() => resetKeys())

describe('data layer', () => {
  it('a create sends the id, the envelopes and the plaintext; an update seals under the row id', async () => {
    const d = await import('./data')
    const b = d.createPerson(keys(), { firstName: 'Lea', lastName: 'Zürcher', roles: ['coach'] }) as any
    expect(b.firstName).toBe('Lea')
    expect(openCt(keys(), 'person', 'first_name', b.id, b.firstNameCt)).toBe('Lea')
    expect(openCt(keys(), 'person', 'last_name', b.id, b.lastNameCt)).toBe('Zürcher')
    const p = d.sealPerson(keys(), u(1), { jsNumber: '12 3456' }) as any
    expect(openCt(keys(), 'person', 'js_number', u(1), p.jsNumberCt)).toBe('12 3456')
    expect(p.jsNumberBidx).toBe(((d.sealJsNumber(keys(), u(1), { jsNumber: '123456' }) as any).jsNumberBidx))
    expect(d.sealPerson(keys(), u(1), { jsNumber: null })).toEqual({ jsNumber: null })
  })
  it('writes no ciphertext below the floor or without two keyed admins, and a bad open shows an error', async () => {
    const d = await import('./data')
    expect(() => d.sealTraining(keys({ readOnly: [1] }), u(1), { name: 'Mo' })).toThrow('read_only')
    expect(d.sealPerson(keys({ keyedAdmins: 1 }), u(1), { firstName: 'Lea' })).toEqual({ firstName: 'Lea' })
    const ct = sealCt(keys(), 'training', 'name', u(1), 'Mo')!
    expect(d.openTraining(keys(), { id: u(2), name: 'Mo', nameCt: ct }).name).toBe(d.UNREADABLE) // another row's `ad`
    expect(d.openTraining(keys(), { id: u(1), name: 'plain', nameCt: ct }).name).toBe('Mo')
    expect(d.openTraining(keys(), { id: u(1), name: 'plain', nameCt: null }).name).toBe('plain')
  })
  it('attendance: the lists of the saved card and of a card the move rule empties, with the rows as read', async () => {
    const d = await import('./data')
    const g = (id: number, session: string, from: string, to: string, present: string[], rowId: string | null): any => ({
      group: { id: u(id), name: 'G', level: '', training: { id: u(99), name: 'T' } }, sessionId: session, startTime: from, endTime: to, readOnly: false, mine: true,
      recordedBy: null, recordedAt: present.length ? '2027-01-01T10:00:00Z' : null, empty: false, leaders: [], leadersPrefilled: false, openSlots: 0, rowId,
      members: [u(50), u(51)].map((m) => ({ id: m, name: 'x', present: present.includes(m) })),
      presentCt: rowId && present.length ? sealCt(keys(), 'attendance_group', 'present', rowId, JSON.stringify([...present].sort()))! : null,
    })
    const day = { date: '2027-01-05', kind: 'Training', durationMin: null, recorded: true, drivers: [], log: [], groups: [g(1, u(11), '18:00', '19:30', [u(50), u(51)], u(21)), g(2, u(12), '19:00', '20:30', [], null), g(3, u(13), '19:30', '21:00', [], null)] } as unknown as AttendanceDay
    d.openAttendance(keys(), day)
    const out = d.sealAttendance(keys(), '2027-01-05', { kind: 'Training', durationMin: null, drivers: [], groups: [{ groupId: u(2), sessionId: u(12), added: [u(50)], removed: [] }] }) as any
    const [saved, moved] = out.groups
    expect(openCt(keys(), 'attendance_group', 'present', saved.rowId, saved.presentCt)).toBe(JSON.stringify([u(50)]))
    expect(saved.presentCount).toBe(1)
    expect(saved.recordedAt).toBeNull()
    expect(moved).toMatchObject({ groupId: u(1), sessionId: u(11), added: [], removed: [], rowId: u(21), presentCount: 1, recordedAt: '2027-01-01T10:00:00Z' })
    expect(openCt(keys(), 'attendance_group', 'present', u(21), moved.presentCt)).toBe(JSON.stringify([u(51)]))
    expect(out.groups).toHaveLength(2) // card 3 starts after card 1 ends and holds nobody
    expect(d.sealAttendance(keys(), '2027-01-06', { kind: 'Training', durationMin: null, drivers: [], groups: [] }).groups).toEqual([]) // not the day as read: unchanged
  })
  it('a plan item and a clash show the opened name by id; an open slot stays open', async () => {
    const d = await import('./data')
    d.openTraining(keys(), { id: u(1), name: 'old', nameCt: sealCt(keys(), 'training', 'name', u(1), 'Geräteturnen')! })
    d.openGroup(keys(), { id: u(2), name: 'old', nameCt: sealCt(keys(), 'training_group', 'name', u(2), 'Mädchen 1')! })
    const p = d.openPreview(keys(), {
      items: [{ trainingId: u(1), training: 'old', groups: [{ groupId: u(2), group: 'old', coaches: [{ personId: null, name: null }], before: null }] }],
      skipped: [], clashes: [{ facility: { id: u(7), name: 'x' }, groups: [{ trainingId: u(1), groupId: u(2), training: 'old', group: 'old' }] }],
    }) as any
    expect(p.items[0]).toMatchObject({ training: 'Geräteturnen', groups: [{ group: 'Mädchen 1', coaches: [{ name: null }] }] })
    expect(p.clashes[0].groups[0]).toMatchObject({ training: 'Geräteturnen', group: 'Mädchen 1' })
  })
  it('a new leader row seals the course function over the coach function', async () => {
    const d = await import('./data')
    const card: any = {
      group: { id: u(1), name: 'G', level: '', training: { id: u(99), name: 'T' } }, sessionId: u(11), startTime: '18:00', endTime: '19:00', readOnly: false, rowId: null, presentCt: null, recordedAt: null,
      leaders: [], members: [], courseFunctions: [{ personId: u(5), rowId: u(30), function: 'leiter', functionCt: sealCt(keys(), 'js_course_function', 'function', u(30), 'hilfsleiter')! }],
    }
    d.openPeople(keys(), [{ id: u(5), firstName: 'A', lastName: 'B', coachFunction: 'leiter' }, { id: u(6), firstName: 'C', lastName: 'D', coachFunction: 'leiter' }])
    d.openAttendance(keys(), { date: '2027-01-05', groups: [card] } as unknown as AttendanceDay)
    const out = d.sealAttendance(keys(), '2027-01-05', { kind: 'Training', durationMin: null, drivers: [], groups: [{ groupId: u(1), sessionId: u(11), added: [], removed: [], leaders: [u(5), u(6)] }] }) as any
    const [a, b] = out.groups[0].leaderFunctions
    expect(openCt(keys(), 'attendance_leader', 'function', a.rowId, a.functionCt)).toBe('hilfsleiter') // course, not the own 'leiter'
    expect(openCt(keys(), 'attendance_leader', 'function', b.rowId, b.functionCt)).toBe('leiter') // no course entry: the own function
  })
  it('attendance and board show the names of the owning lists by id', async () => {
    const d = await import('./data')
    d.openTraining(keys(), { id: u(1), name: 'old', nameCt: sealCt(keys(), 'training', 'name', u(1), 'Geräteturnen')! })
    d.openGroup(keys(), { id: u(2), name: 'old', nameCt: sealCt(keys(), 'training_group', 'name', u(2), 'Mädchen 1')! })
    d.openPeople(keys(), [{ id: u(5), firstName: 'Anna', lastName: 'Meier', coachFunction: 'leiter' }])
    const a = d.openAttendance(keys(), { date: '2027-01-05', drivers: [], groups: [{ group: { id: u(2), name: 'old', training: { id: u(1), name: 'old' } }, leaders: [{ id: u(5), name: 'old', function: 'leiter' }], members: [{ id: u(5), name: 'old', present: false }, { id: u(6), name: 'Fremd', present: false }], recordedBy: null }] } as unknown as AttendanceDay) as any
    expect(a.groups[0]).toMatchObject({ group: { name: 'Mädchen 1', training: { name: 'Geräteturnen' } }, leaders: [{ name: 'Anna' }], members: [{ name: 'Anna' }, { name: 'Fremd' }] }) // an id outside the list keeps the server name
    d.openFacility(keys(), { id: u(7), name: 'old', nameCt: sealCt(keys(), 'facility', 'name', u(7), 'Halle Nord')! })
    expect((d.openPlan(keys(), [{ absences: [], calendar: [], clashes: [{ facility: { id: u(7), name: 'old' }, groups: [] }], sessions: [] }])[0] as any).clashes[0].facility.name).toBe('Halle Nord')
    const [b] = d.openBoard(keys(), [{ slot: { person: null }, session: { training: { id: u(1), name: 'old' }, facility: { id: u(7), name: 'old' } }, groupSession: { group: { id: u(2), name: 'old' }, slots: [{ person: { id: u(5), name: 'old' } }] }, myConflict: { group: { id: u(2), name: 'old' } } }]) as any
    expect(b).toMatchObject({ slot: { person: null }, session: { training: { name: 'Geräteturnen' }, facility: { name: 'Halle Nord' } }, groupSession: { group: { name: 'Mädchen 1' }, slots: [{ person: { name: 'Anna' } }] }, myConflict: { group: { name: 'Mädchen 1' } } })
  })
})

describe('unreadable values', () => {
  const bad = (table: string, column: string, id: string) => k.b64(k.sealField(ck2, club, table, id, column, 1, 2, 'x')) // sealed for another place: does not open
  it('pay rates show no number and refuse a save', async () => {
    const d = await import('./data')
    const r = d.openPayRates(keys(), { id: u(1), valueCt: bad('setting', 'value', u(9)), leiter: 5, hilfsleiter: 4, fahrt: 1 }) as any
    expect(r.leiter).toBeNaN()
    expect(() => d.sealPayRates(keys(), r)).toThrow('unreadable')
  })
  it('a present list that does not open is a read-only card, never nobody present, and no save touches it', async () => {
    const d = await import('./data')
    const card = (id: number, from: string, to: string, ct: string | null): any => ({ group: { id: u(id), name: 'G', level: '', training: { id: u(99), name: 'T' } }, sessionId: u(10 + id), startTime: from, endTime: to, readOnly: false, rowId: u(20 + id), presentCt: ct, recordedAt: null, leaders: [], members: [{ id: u(50), name: 'x', present: true }] })
    const day = { date: '2027-01-05', groups: [card(1, '18:00', '19:30', bad('attendance_group', 'present', u(1))), card(2, '19:00', '20:30', null), card(3, '21:00', '22:00', null)] } as unknown as AttendanceDay
    const o = d.openAttendance(keys(), day)
    expect(o.groups[0]).toMatchObject({ readOnly: true, unreadable: true })
    const save = (n: number, added: string[]) => d.sealAttendance(keys(), '2027-01-05', { kind: 'Training', durationMin: null, drivers: [], groups: [{ groupId: u(n), sessionId: u(10 + n), added, removed: [] }] })
    expect(() => save(1, [])).toThrow('unreadable')
    expect(() => save(2, [u(51)])).toThrow('unreadable') // would move people out of the unreadable card
    expect(() => save(3, [u(51)])).not.toThrow()
  })
  it('assignees that do not open show one unreadable person, and the list is not saved', async () => {
    const d = await import('./data')
    const l = d.openElementList(keys(), { id: u(1), name: 'n', nameCt: null, people: [{ id: u(5), name: 'p' }], groups: [], assigneesCt: bad('packet_getu_element_list', 'assignees', u(9)) }) as any
    expect(l.people[0].name).toBe(d.UNREADABLE)
    expect(() => d.sealElementList(keys(), u(1), { name: 'n', items: [], people: l.people.map((p: any) => p.id), groups: [] })).toThrow('unreadable')
    expect(() => d.sealHint(keys(), u(1), { body: d.UNREADABLE })).toThrow('unreadable')
  })
  it('two cards of the day without times do not move each other', async () => {
    const d = await import('./data')
    const card = (id: number, ids: string[]): any => ({ group: { id: u(id), name: 'G', level: '', training: { id: u(99), name: 'T' } }, sessionId: null, startTime: null, endTime: null, readOnly: false, rowId: u(20 + id), presentCt: null, recordedAt: null, leaders: [], members: [{ id: u(50), name: 'x', present: ids.includes(u(50)) }, { id: u(51), name: 'y', present: ids.includes(u(51)) }] })
    d.openAttendance(keys(), { date: '2027-01-05', groups: [card(1, [u(50), u(51)]), card(2, [])] } as unknown as AttendanceDay)
    const out = d.sealAttendance(keys(), '2027-01-05', { kind: 'Training', durationMin: null, drivers: [], groups: [{ groupId: u(2), added: [u(50)], removed: [] }] })
    expect(out.groups).toHaveLength(1)
  })
})

describe('reseal', () => {
  it('seals plain values and re-seals an old epoch, with the index for a J+S number; counts a value that does not open', async () => {
    const { reseal } = await import('./reseal')
    setKeyState({ fields: keys() })
    const old = k.b64(k.sealField(ck1, club, 'training', u(2), 'name', 1, 1, 'Alt'))
    srv.items = [
      { field: 'training.name', rowId: u(1), plain: 'Neu', ct: null, token: 't1' },
      { field: 'training.name', rowId: u(2), plain: null, ct: old, token: 't2' },
      { field: 'person.js_number', rowId: u(3), plain: '12 3456', ct: null, token: 't3' },
      { field: 'training.name', rowId: u(4), plain: null, ct: old, token: 't4' }, // sealed for row 2
      { field: 'attendance_group.present', rowId: u(5), plain: '["B"]', ct: null, token: 't5' }, // breaks the list rule
    ] satisfies ResealItem[]
    const r = await reseal({} as never)
    expect(r).toMatchObject({ written: 3, failed: 2, remaining: 0 })
    const w = srv.puts[0] as ResealWrite[]
    expect(w.map((x) => x.rowId)).toEqual([u(1), u(2), u(3)])
    expect(openCt(keys(), 'training', 'name', u(2), w[1].ct)).toBe('Alt')
    expect(k.b64(k.unb64(w[1].ct).subarray(2, 6))).toBe(k.b64(Uint8Array.of(0, 0, 0, 2))) // epoch 2
    expect(w[2].bidx).toBeTruthy()
    expect(w[0].bidx).toBeUndefined()
  })
  it('stops when the scope is below the floor', async () => {
    const { reseal } = await import('./reseal')
    setKeyState({ fields: keys({ readOnly: [1] }) })
    srv.items = [{ field: 'training.name', rowId: u(1), plain: 'Neu', ct: null, token: 't1' }]
    await expect(reseal({} as never)).rejects.toThrow('read_only')
  })
})

describe('names computed from the opened lists', () => {
  it('opens the people, sets the display names, orders by them, and resolves the names embedded in a course', async () => {
    const d = await import('./data')
    const sealed = [['Noa', 'Zimmer'], ['Noa', 'Meier'], ['Ada', 'Roth']].map(([f, l], i) => ({ ...(d.createPerson(keys(), { firstName: f, lastName: l, roles: [] }) as any), name: `server${i}` }))
    expect((d.openPeople(keys(), sealed) as any[]).map((p) => p.name)).toEqual(['Ada', 'Noa M.', 'Noa Z.'])
    const g = d.createGroup(keys(), { name: 'Gruppe A', level: 'L1' }) as any
    d.openGroup(keys(), { id: g.id, nameCt: g.nameCt, name: 'x' })
    const ppl = [sealed[0], sealed[1]].map((p) => ({ personId: p.id, name: 'server', jsNumber: null, groups: [{ id: g.id, name: 'x' }] }))
    const out = d.openCoursePeople(keys(), ppl) as any[]
    expect(out.map((p) => p.name)).toEqual(['Noa M.', 'Noa Z.'])
    expect(out[0].groups[0].name).toBe('Gruppe A')
  })
  it('shows an unreadable part as unreadable', async () => {
    const d = await import('./data')
    const b = d.createPerson(keys(), { firstName: 'Ida', lastName: 'Roth', roles: [] }) as any
    expect((d.openPeople(keys(), [{ ...b, name: 'server', firstNameCt: b.lastNameCt }]) as any[])[0].name).toBe(d.UNREADABLE)
  })
})
