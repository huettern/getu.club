import { expect, test } from 'vitest'
import type { AttendanceDay, AttendanceGroup, CalendarEntry } from './api'
import { absenceNote, allButton, dayEdits, entryKey, saveBar, dayFor, hasEdits, openLabel, saveSummary, groupStatus, relTime, logSentence, addMonths, attendanceDiff, changeCount, dayState, monthGrid, monthLabel, needsRecording, durationFor, durationLabel, fahrtRows, leaderStatus, presentIds, defaultDate, nearestTraining, openDays, calendarWindows, closedEntry, missingGroups, noTrainingEntries, openNote, undoEntries } from './attendance'

const grp = (id: string, ms: [string, boolean, boolean?][], empty = false, leaders: string[] = [], prefilled = false, openSlots = 0, startTime: string | null = '18:00') =>
  ({ group: { id, name: id }, empty, startTime, leaders: leaders.map((l) => ({ id: l, name: l, function: 'leiter' })), leadersPrefilled: prefilled, openSlots, members: ms.map(([id, present, moved]) => ({ id, name: id, present, moved })) }) as AttendanceGroup

const loaded = [grp('g1', [['a', true], ['b', false], ['c', false]]), grp('g2', [['d', true], ['e', false], ['m', true, true]])]

test('diff per group, unchanged groups omitted', () => {
  const p = presentIds(loaded)
  expect(attendanceDiff(loaded, p)).toEqual([])
  p.add('g1|b')
  p.delete('g1|a')
  expect(attendanceDiff(loaded, p)).toEqual([{ groupId: 'g1', added: ['b'], removed: ['a'] }])
  expect(changeCount(attendanceDiff(loaded, p))).toBe(2)
})

test('moved members are ignored', () => {
  const p = presentIds(loaded)
  p.delete('g2|m')
  expect(attendanceDiff(loaded, p)).toEqual([])
})

test('«Kein Training / niemand da» marks a group with nobody present, once', () => {
  const l = [grp('g1', [['a', false], ['b', false]]), grp('g2', [['d', false]], true), grp('g3', [['e', true]])]
  const p = presentIds(l)
  const empties = new Set(['g1', 'g2', 'g3'])
  expect(attendanceDiff(l, p, empties)).toEqual([{ groupId: 'g1', added: [], removed: [], empty: true }]) // g2 is already saved as empty, and g3 has someone present, so only g1 gets the mark.
  expect(changeCount(attendanceDiff(l, p, empties))).toBe(1)
  p.add('g1|a')
  expect(attendanceDiff(l, p, empties)).toEqual([{ groupId: 'g1', added: ['a'], removed: [] }]) // Names win over the mark.
  const q = presentIds(l)
  q.delete('g3|e')
  expect(attendanceDiff(l, q, empties)).toEqual([{ groupId: 'g1', added: [], removed: [], empty: true }, { groupId: 'g3', added: [], removed: ['e'], empty: true }])
})

test('Leitung: only an edited list or a per-group confirmed plan is sent, the plan alone never', () => {
  const l = [grp('g1', [['a', false]], false, ['x', 'y']), grp('g2', [['d', false]], false, ['p'], true), grp('g3', [['e', false]], false, ['q'], true)]
  const p = presentIds(l)
  expect(attendanceDiff(l.slice(0, 1), p, new Set(), { g1: ['y', 'x'] })).toEqual([]) // The same people in another order is not a change.
  expect(attendanceDiff(l.slice(0, 1), p, new Set(), { g1: ['x'] })).toEqual([{ groupId: 'g1', added: [], removed: [], leaders: ['x'] }])
  expect(attendanceDiff(l.slice(0, 1), p, new Set(), { g1: [] })).toEqual([{ groupId: 'g1', added: [], removed: [], leaders: [] }]) // Clearing a saved Leitung list counts as a change.
  p.add('g2|d')
  expect(attendanceDiff(l, p, new Set(), {})).toEqual([{ groupId: 'g2', added: ['d'], removed: [] }]) // g2 is prefilled, so only its names are sent, not its Leitung. g3 has nothing to send.
  expect(attendanceDiff([l[2]], new Set())).toEqual([])
  expect(attendanceDiff([l[2]], new Set(), new Set(), { g3: ['q'] })).toEqual([{ groupId: 'g3', added: [], removed: [], leaders: ['q'] }]) // Confirming the plan's Leitung («Leitung bestätigen») sends it.
  expect(changeCount(attendanceDiff(l, p, new Set(), { g3: ['q'] }))).toBe(2)
  expect(attendanceDiff([grp('g4', [['f', false]], false, [], true, 1)], new Set(['g4|f']))).toEqual([{ groupId: 'g4', added: ['f'], removed: [] }]) // Only open leader slots, so there is nothing to confirm.
})

test('Dauer follows the Tätigkeit', () => {
  expect(durationFor('Training', 90)).toBeNull()
  expect(durationFor('Lagertag', 240)).toBeNull()
  expect([durationFor('Trainingstag', null), durationFor('Trainingstag', 180), durationFor('Trainingstag', 300)]).toEqual([240, 240, 300])
  expect([durationFor('Wettkampf', null), durationFor('Wettkampf', 45), durationFor('Wettkampf', 180)]).toEqual([null, null, 180])
  expect([durationLabel(240), durationLabel(180), durationLabel(90)]).toEqual(['240 Min. · 4 Std.', '180 Min. · 3 Std.', '90 Min. · 1,5 Std.'])
})

test('line under Leitung', () => {
  expect(leaderStatus(grp('g', [], false, ['x'], true))).toBe('Aus Plan')
  expect(leaderStatus(grp('g', [], false, ['x'], true, 1))).toBe('Leitung offen')
  expect(leaderStatus(grp('g', [], false, [], false, 2))).toBe('2 Leitungen offen')
  expect(leaderStatus(grp('g', [], false, ['x']))).toBe('Gespeichert')
  expect(leaderStatus(grp('g', [], false, [], false, 0, null))).toBe('Kein Plan an diesem Tag')
  expect(leaderStatus(grp('g', []))).toBe('Noch keine Leitung')
})

test('Fahrten card: everybody who leads a group, once, with the groups', () => {
  const gs = [grp('Tu 3', []), grp('Ti 3', [], false, ['reto'])]
  const names = new Map([['marco', 'Marco'], ['timo', 'Timo'], ['reto', 'Reto']])
  expect(fahrtRows(gs, { 'Tu 3': ['timo', 'marco'], 'Ti 3': ['reto', 'marco'] }, names)).toEqual([
    { id: 'marco', name: 'Marco', groups: 'Tu 3, Ti 3' }, { id: 'reto', name: 'Reto', groups: 'Ti 3' }, { id: 'timo', name: 'Timo', groups: 'Tu 3' }])
  expect(fahrtRows(gs, {}, names).map((r) => r.id)).toEqual(['reto']) // Saved leaders count when nothing was edited.
})

test('groups still to record', () => {
  expect(needsRecording({ startTime: '18:00', recordedBy: null }, false)).toBe(true)
  expect(needsRecording({ startTime: '18:00', recordedBy: null }, true)).toBe(false) // A group edited here is not highlighted, even while unsaved.
  expect(needsRecording({ startTime: '18:00', recordedBy: { id: 'x', name: 'X' } }, false)).toBe(false)
  expect(needsRecording({ startTime: null, recordedBy: null }, false)).toBe(false) // A day without a plan has nothing to record.
})

test('calendar: day state, month grid, month names', () => {
  const d = (open: number) => ({ date: '2026-11-10', planned: 2, open, recorded: 2 - open })
  expect([dayState(undefined, '2026-11-10', '2026-11-20'), dayState(d(1), '2026-11-10', '2026-11-20'), dayState(d(0), '2026-11-10', '2026-11-20'), dayState(d(2), '2026-11-25', '2026-11-20')]).toEqual(['none', 'open', 'tracked', 'planned'])
  const g = monthGrid('2026-11') // 1 November 2026 is a Sunday, so the grid starts with six blanks.
  expect([g.length, g.slice(0, 6).every((x) => x === null), g[6], g.at(-1)]).toEqual([36, true, '2026-11-01', '2026-11-30'])
  expect(addMonths('2026-12', 1)).toBe('2027-01')
  expect(addMonths('2026-01', -1)).toBe('2025-12')
  expect(monthLabel('2026-11')).toBe('November 2026')
})

test('save summary says what is written', () => {
  const l = [grp('Ti 4', [['a', false], ['b', true]], false, ['x', 'y'], true), grp('Tu 1', [['c', false]], false, ['z'])]
  const p = presentIds(l)
  expect(saveSummary(l, attendanceDiff(l, p), false, false)).toBe('Keine Änderungen') // The plan alone is nothing to save.
  expect(saveSummary(l, attendanceDiff(l, p, new Set(), { 'Ti 4': ['x', 'y'] }), false, false)).toBe('Ti 4: Leitung bei 1 Gruppe')
  p.add('Ti 4|a')
  p.add('Tu 1|c')
  expect(saveSummary(l, attendanceDiff(l, p), false, false)).toBe('2 anwesend')
  expect(saveSummary(l.slice(1), attendanceDiff(l.slice(1), p, new Set(), { 'Tu 1': [] }), true, true)).toBe('Tu 1: 1 anwesend · Leitung bei 1 Gruppe · Tätigkeit · Fahrten')
  expect(saveSummary(l, [], false, false)).toBe('Keine Änderungen')
  const q = presentIds(l)
  expect(hasEdits(attendanceDiff(l, q), false, false)).toBe(false) // The plan alone is not an edit.
  expect([hasEdits(attendanceDiff(l, q), true, false), hasEdits(attendanceDiff(l, q), false, true)]).toEqual([true, true])
  q.add('Ti 4|a')
  expect(hasEdits(attendanceDiff(l, q), false, false)).toBe(true)
  expect(hasEdits(attendanceDiff(l.slice(1), presentIds(l), new Set(), { 'Tu 1': [] }), false, false)).toBe(true) // An edited Leitung counts as an edit.
  expect(hasEdits(attendanceDiff(l, q, new Set(), { 'Ti 4': ['x', 'y'] }), false, false)).toBe(true) // A confirmed plan Leitung is the user's action, so it counts as an edit.
})

test('group status: one line, never next to the «Kein Training / niemand da» action', () => {
  expect(groupStatus(true, false, 5, 8, false, false)).toEqual({ tone: 'done', text: '✓ Erfasst: 5 von 8 da', action: false })
  expect(groupStatus(true, true, 0, 8, false, false)).toEqual({ tone: 'empty', text: 'Kein Training / niemand da', action: false })
  expect(groupStatus(true, false, 0, 8, false, false)).toEqual({ tone: 'none', text: '', action: true }) // Saved with nobody and not marked empty, so the action stays open.
  expect(groupStatus(false, false, 0, 8, false, true)).toEqual({ tone: 'need', text: '', action: true })
  expect(groupStatus(false, false, 0, 8, false, false)).toEqual({ tone: 'none', text: '', action: true })
  expect(groupStatus(true, true, 0, 8, true, false)).toEqual({ tone: 'empty', text: 'Kein Training / niemand da', action: false }) // An unsaved Leitung change does not hide the empty status.
  expect(groupStatus(true, false, 3, 8, true, false)).toEqual({ tone: 'changed', text: '3 von 8 da · noch nicht gespeichert', action: false })
})

const by = { id: 'u', name: 'Lea Muster' }
const g1 = { id: 'g1', name: 'Tu 1' }
const entry = (o: object) => ({ at: '2027-01-05T10:00:00Z', by, group: g1, entryKind: 'group' as const, ...o })
const who = (id: string) => ({ u: 'Lea Muster', m: 'Marco', t: 'Timo' })[id] ?? 'gelöschte Person'

test('attendance log in plain language, from the structured fields', () => {
  expect(logSentence(entry({ present: 12 }), who)).toBe('Lea Muster hat Tu 1 erfasst: 12 anwesend')
  expect(logSentence(entry({ present: 0, empty: false, skipped: false }), who)).toBe('Lea Muster hat die Erfassung von Tu 1 aufgehoben')
  expect(logSentence(entry({ present: 0, empty: true, leaderIds: ['t', 'm'] }), who)).toBe('Lea Muster hat Tu 1 als «Kein Training» erfasst; Lea Muster hat die Leitung von Tu 1 auf Marco, Timo gesetzt')
  expect(logSentence(entry({ leaderIds: [] }), who)).toBe('Lea Muster hat die Leitung von Tu 1 entfernt')
  expect(logSentence(entry({ entryKind: 'drivers', group: null, driverIds: [] }), who)).toBe('Fahrt: keine Fahrt erfasst')
  expect(logSentence(entry({ entryKind: 'drivers', group: null, driverIds: ['t', 'gone'] }), who)).toBe('Fahrt: gelöschte Person, Timo')
  expect(logSentence(entry({ group: null, present: 1 }), who)).toBe('Lea Muster hat gelöschte Gruppe erfasst: 1 anwesend')
  expect(logSentence(entry({}), who)).toBe('Lea Muster hat Tu 1 gespeichert')
  expect(logSentence(entry({ present: 3, actingPersonId: 'm' }), who)).toBe('Lea Muster als Marco hat Tu 1 erfasst: 3 anwesend')
})

test('calendar day with «Nur meine Gruppen» uses openMine, an older server keeps open', () => {
  const d = { date: 'd', planned: 8, open: 5, recorded: 3, openMine: 1, plannedMine: 2 }
  expect(dayFor(d, false)?.planned).toBe(8)
  expect(dayFor(d, true)?.planned).toBe(2)
  expect(dayFor(d, false)?.open).toBe(5)
  expect(dayFor(d, true)?.open).toBe(1)
  expect(dayFor({ date: 'd', planned: 8, open: 5, recorded: 3 }, true)?.open).toBe(5)
  expect(dayFor(undefined, true)).toBeUndefined()
  expect(dayFor({ date: 'd', planned: 8, open: 5, recorded: 3, openMine: 0, plannedMine: 0 }, true)).toBeUndefined()
})

test('relative time and open count of a day', () => {
  expect([relTime(10_000), relTime(5 * 60_000), relTime(6 * 3_600_000), relTime(50 * 3_600_000)]).toEqual(['gerade eben', 'vor 5 Min.', 'vor 6 Std.', 'vor 2 Tg.'])
  expect([openLabel(undefined), openLabel({ date: 'd', planned: 8, open: 2, recorded: 6 }), openLabel({ date: 'd', planned: 8, open: 0, recorded: 8 })]).toEqual(['', '2 offen', ''])
})

test('defaultDate: today with training, else latest open day, else today', () => {
  const d = (date: string, planned: number, open: number) => ({ date, planned, open, recorded: planned - open })
  expect(defaultDate([d('2026-11-26', 2, 0), d('2026-11-28', 2, 2)], '2026-11-28')).toBe('2026-11-28')
  expect(defaultDate([d('2026-11-24', 2, 1), d('2026-11-26', 2, 2), d('2026-11-25', 2, 0)], '2026-11-28')).toBe('2026-11-26')
  expect(defaultDate([d('2026-11-26', 2, 0)], '2026-11-28')).toBe('2026-11-28')
  expect(defaultDate([], '2026-11-28')).toBe('2026-11-28')
})

test('nearestTraining: closest training day up to max, tie goes earlier', () => {
  const d = (date: string, planned = 1) => ({ date, planned, open: 0, recorded: 0 })
  expect(nearestTraining([d('2026-11-24'), d('2026-11-26')], '2026-11-28', '2026-11-28')).toBe('2026-11-26')
  expect(nearestTraining([d('2026-11-26'), d('2026-11-30')], '2026-11-28', '2026-11-28')).toBe('2026-11-26')
  expect(nearestTraining([d('2026-11-24'), d('2026-11-28', 0), d('2026-11-30')], '2026-11-28', '2026-11-29')).toBe('2026-11-24')
  expect(nearestTraining([], '2026-11-28', '2026-11-28')).toBeUndefined()
})

test('«Nicht erfasst»: sent only with nobody present and not again once saved; a log line and its own status', () => {
  const g = (o: object) => ({ group: { id: 'g1', name: 'Tu 1', level: '', training: { id: 't', name: 'T' } }, startTime: '18:00', endTime: '19:00', mine: true, recordedBy: null, recordedAt: null, empty: false, leaders: [], leadersPrefilled: false, openSlots: 0, members: [{ id: 'a', name: 'Anna', present: false }], ...o })
  const skip = new Set(['g1'])
  expect(attendanceDiff([g({})], new Set(), new Set(), {}, skip)).toEqual([{ groupId: 'g1', added: [], removed: [], skipped: true }])
  expect(attendanceDiff([g({})], new Set(['g1|a']), new Set(), {}, skip)).toEqual([{ groupId: 'g1', added: ['a'], removed: [] }])
  expect(attendanceDiff([g({ skipped: true, recordedBy: { id: 'u', name: 'Lea' } })], new Set(), new Set(), {}, skip)).toEqual([])
  expect(changeCount([{ groupId: 'g1', added: [], removed: [], skipped: true }])).toBe(1)
  expect(saveSummary([g({})] as never, [{ groupId: 'g1', added: [], removed: [], skipped: true }], false, false)).toBe('Tu 1: Nicht erfasst')
  expect(groupStatus(true, false, 0, 8, false, false, true)).toEqual({ tone: 'skipped', text: 'Nicht erfasst: Training fand statt', action: true })
  expect(groupStatus(true, true, 0, 8, false, false, false).tone).toBe('empty') // Not skipped, so the group stays «Kein Training» and does not become «Nicht erfasst».
  expect(logSentence(entry({ present: 0, skipped: true }), who)).toBe('Lea Muster hat Tu 1 als «Nicht erfasst» markiert')
})

test('open list: per date in server order, «Nur meine Gruppen» keeps own groups', () => {
  const e = (date: string, id: string, mine?: boolean) => ({ date, group: { id, name: id }, training: { id: 't', name: 'T' }, sessionId: id, startTime: '17:30', mine })
  const all = [e('2026-03-02', 'a', true), e('2026-03-02', 'b'), e('2026-02-27', 'c'), e('2026-02-20', 'd', true)]
  expect(openDays(all, false).map((d) => [d.date, d.items.map((i) => i.group.id)])).toEqual([['2026-03-02', ['a', 'b']], ['2026-02-27', ['c']], ['2026-02-20', ['d']]])
  expect(openDays(all, true).map((d) => [d.date, d.items.length])).toEqual([['2026-03-02', 1], ['2026-02-20', 1]])
  expect(openDays([], true)).toEqual([])
})

const off = { edited: false, busy: false, saved: false, error: '' }
test('is hidden without edits or a result', () => expect(saveBar(off, 'x')).toBeNull())
test('offers Speichern for edits', () => expect(saveBar({ ...off, edited: true }, 'sum')).toEqual({ kind: 'status', text: 'sum', button: 'Speichern' }))
test('shows saving and then saved', () => {
  expect(saveBar({ ...off, edited: true, busy: true }, 's')?.text).toBe('Wird gespeichert …')
  expect(saveBar({ ...off, saved: true }, 's')).toEqual({ kind: 'status', text: '✓ Gespeichert', button: '' })
})
test('keeps the edits and offers a retry on failure', () => expect(saveBar({ ...off, edited: true, error: 'Offline.' }, 's')).toMatchObject({ kind: 'error', button: 'Erneut versuchen' }))

test('per session: cards of one group are told apart, the diff names the session, a readOnly card is never sent', () => {
  const m = (present: boolean) => ({ id: 'p', name: 'P', present })
  const base = { group: { id: 'g', name: 'G', level: '1', training: { id: 't', name: 'T' } }, startTime: '17:30', endTime: '18:30', mine: true, recordedBy: null, recordedAt: null, empty: false, leaders: [], leadersPrefilled: false, openSlots: 0 }
  const a = { ...base, sessionId: 's1', members: [m(false)] }
  const b = { ...base, sessionId: 's2', startTime: '19:00', members: [m(false)] }
  const day = { ...base, sessionId: null, startTime: null, endTime: null, members: [m(false)] }
  expect([entryKey(a), entryKey(b), entryKey(day)]).toEqual(['g:s1', 'g:s2', 'g'])
  expect(attendanceDiff([a, b], new Set(['g:s1|p', 'g:s2|p']), new Set(), {})).toEqual([{ groupId: 'g', sessionId: 's1', added: ['p'], removed: [] }, { groupId: 'g', sessionId: 's2', added: ['p'], removed: [] }])
  expect(attendanceDiff([day], new Set(['g|p']))).toEqual([{ groupId: 'g', added: ['p'], removed: [] }])
  expect(attendanceDiff([{ ...a, readOnly: true }], new Set(['g:s1|p']))).toEqual([])
  expect(attendanceDiff([a, b], new Set(), new Set(['g:s2']))).toEqual([{ groupId: 'g', sessionId: 's2', added: [], removed: [], empty: true }])  // A person recorded only in the first session is not present in the second: no diff.
  const rec = [{ ...a, members: [m(true)] }, b]
  expect(presentIds(rec)).toEqual(new Set(['g:s1|p']))
  expect(attendanceDiff(rec, presentIds(rec))).toEqual([])
  expect(attendanceDiff(rec, new Set(['g:s1|p', 'g:s2|p']))).toEqual([{ groupId: 'g', sessionId: 's2', added: ['p'], removed: [] }])
})

test('a save sends only the day fields that differ from the day as loaded', () => {
  const day = { kind: 'Wettkampf' as const, durationMin: 120, drivers: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }
  expect(dayEdits(day, 'Wettkampf', 120, ['b', 'a'])).toEqual({})
  expect(dayEdits(day, 'Wettkampf', 150, ['a', 'b'])).toEqual({ kind: 'Wettkampf', durationMin: 150 })
  expect(dayEdits(day, 'Wettkampf', 120, ['a'])).toEqual({ drivers: ['a'] }) // Also a driver whose Leitung was removed.
  expect(dayEdits(day, 'Training', null, ['a', 'b'])).toEqual({ kind: 'Training', durationMin: null, drivers: [] })
  expect(dayEdits({ kind: 'Training', durationMin: null, drivers: [] }, 'Lagertag', null, [])).toEqual({ kind: 'Lagertag', durationMin: null })
})

const announced = [{ id: 'a', name: 'a', present: false }, { id: 'b', name: 'b', present: false, absence: 'A' as const }, { id: 'c', name: 'c', present: false, absence: 'E' as const }, { id: 'd', name: 'd', present: false, moved: true, absence: 'A' as const }]

test('allButton: «Alle» leaves out announced absences and turns into «Keine» once all others are there', () => {
  expect(allButton(announced, () => false)).toEqual({ all: false, ids: ['a', 'c'] })
  expect(allButton(announced, (id) => id !== 'b')).toEqual({ all: true, ids: ['a', 'b', 'c'] })
  expect(allButton([announced[1]], () => false)).toEqual({ all: false, ids: [] })
  expect(allButton([announced[1]], () => true)).toEqual({ all: true, ids: ['b'] })
})

test('absenceNote: counts per answer, the hint about «Alle» only with somebody absent', () => {
  expect(absenceNote(announced)).toBe('1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.')
  expect(absenceNote([announced[2]])).toBe('1 eventuell.')
  expect(absenceNote([announced[0]])).toBe('')
})

const item = (group: string, sessionId: string, startTime = '18:00') => ({ date: '2026-12-21', group: { id: group, name: group.toUpperCase() }, training: { id: 't', name: 'T' }, sessionId, startTime })
const holiday = { id: 'h', from: '2026-12-21', to: '2027-01-03', label: 'Weihnachtsferien', noTraining: true, trainingId: null, facilityId: null, kind: 'holiday' } as unknown as CalendarEntry
const calDay = (planned: number, open: number) => ({ date: '2026-12-18', planned, open, recorded: planned - open })

test('the open line: missing groups, then the holiday or the recorded ones', () => {
  expect(missingGroups([item('a', '1'), item('b', '2')])).toBe('A, B')
  expect(missingGroups([item('a', '1'), item('a', '2', '20:00')])).toBe('A 18:00, A 20:00')
  expect(openNote(holiday, calDay(5, 5))).toBe('Liegt in den Weihnachtsferien')
  expect(openNote({ ...holiday, label: 'Berchtoldstag' }, undefined)).toBe('Berchtoldstag')
  expect(openNote(undefined, calDay(5, 1))).toBe('4 andere Gruppen sind erfasst')
  expect(openNote(undefined, calDay(2, 1))).toBe('1 andere Gruppe ist erfasst')
  expect(openNote(undefined, calDay(2, 2))).toBe('')
  expect(openNote(undefined, undefined)).toBe('')
})

test('a «Kein Training» entry counts only when it covers the day and every listed group', () => {
  const items = [item('a', '1'), item('b', '2')]
  expect(closedEntry([holiday], '2026-12-21', items)).toBe(holiday)
  expect(closedEntry([holiday], '2026-12-20', items)).toBeUndefined()
  expect(closedEntry([{ ...holiday, noTraining: false }], '2026-12-21', items)).toBeUndefined()
  expect(closedEntry([{ ...holiday, groupIds: ['a'] }], '2026-12-21', items)).toBeUndefined()
  expect(closedEntry([{ ...holiday, trainingId: 'x' }], '2026-12-21', items)).toBeUndefined()
  expect(closedEntry([{ ...holiday, facilityId: 'f' }], '2026-12-21', items)).toBeUndefined()
})

test('calendar ranges hold at most 62 days', () => {
  expect(calendarWindows(['2026-03-03', '2026-01-01', '2026-03-04'])).toEqual([['2026-01-01', '2026-03-03'], ['2026-03-04', '2026-03-04']])
  expect(calendarWindows([])).toEqual([])
})

test('«Kein Training» writes only the listed groups, never one recorded meanwhile; the undo names the stored rows', () => {
  const card = (group: string, sessionId: string, o: object = {}) => ({ group: { id: group }, sessionId, readOnly: false, recordedAt: null, recordedBy: null, ...o }) as unknown as AttendanceDay['groups'][number]
  const listed = [item('a', '1')]
  expect(noTrainingEntries({ groups: [card('a', '1'), card('b', '2')] }, listed)).toEqual([{ groupId: 'a', sessionId: '1', added: [], removed: [], empty: true }])
  expect(noTrainingEntries({ groups: [card('a', '1', { recordedAt: '2026-12-21T19:00:00Z' })] }, listed)).toBeNull()
  expect(noTrainingEntries({ groups: [card('a', '1', { readOnly: true })] }, listed)).toBeNull()
  expect(noTrainingEntries({ groups: [card('b', '2')] }, listed)).toBeNull()
  expect(undoEntries({ groups: [card('a', '1', { rowId: 'r', recordedAt: 'x' })] }, [{ groupId: 'a', sessionId: '1' }])).toEqual([{ groupId: 'a', sessionId: '1', added: [], removed: [], presentCount: 0, rowId: 'r', recordedAt: 'x' }])
})
