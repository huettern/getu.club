import { describe, expect, it } from 'vitest'
import { errText } from './act'
import { ApiError } from './api'
import { readFileSync } from 'node:fs'
import { appliedText, AttendancePeriod, buildAwk, buildSheet, formatAwk, formatSheet, importSummary, matchImport, parseTeilnehmende, participantCount, ImportEntry, PeriodEntry } from './ndsExport'

const e = (result: ImportEntry['result']): ImportEntry => ({ name: 'A B', jsNumber: '1234', personId: null, personName: null, current: null, result })

describe('NDS export sheet logic', () => {
  it('summarises an import', () => {
    expect(importSummary([e('set'), e('set'), e('same'), e('conflict'), e('taken'), e('unmatched'), e('ambiguous')])).toBe('2 Nummern werden gesetzt · 1 schon eingetragen · 1 mit anderer Nummer (bleiben unverändert) · 1 Nummer schon bei anderen Personen (bleiben unverändert) · 1 nicht gefunden · 1 nicht eindeutig')
    expect(importSummary([e('set')])).toBe('1 Nummer wird gesetzt')
    expect(importSummary([])).toBe('Die Datei enthält keine Personen mit Nummer.')
  })
  it('words a taken J+S number', () => expect(errText(new ApiError(409, 'js_number_taken'))).toBe('Diese J+S-Nummer gehört schon jemand anderem.'))
})

const SAMPLE = new Uint8Array(readFileSync(new URL('../../../docs/nds/sample-teilnehmende.csv', import.meta.url)))
const bytes = (t: string) => new TextEncoder().encode(t)
describe('NDS Teilnehmende file', () => {
  const expected = [['1000001', 'Noel', 'Muster'], ['1000002', 'Moritz', 'Beispiel'], ['1000003', 'Samuel', 'Probe'], ['1000004', 'Tina', 'Muster; Huber'], ['1000005', 'Chloé', 'Exempel']]
  const flat = (r: ReturnType<typeof parseTeilnehmende>) => r.map((e) => [e.jsNumber, e.first, e.last])
  it('reads the sample: quotes, duplicate and nameless-number lines dropped', () => expect(flat(parseTeilnehmende(SAMPLE))).toEqual(expected))
  it('reads a Windows-1252 file', () => {
    const text = new TextDecoder().decode(SAMPLE)
    const cp = Uint8Array.from(Array.from(text, (c) => c.charCodeAt(0)))
    expect(cp.includes(0xe9)).toBe(true)
    expect(flat(parseTeilnehmende(cp))).toEqual(expected)
  })
  it('strips a BOM and detects tab and comma', () => {
    const text = new TextDecoder().decode(SAMPLE)
    expect(flat(parseTeilnehmende(bytes('\uFEFF' + text)))).toEqual(expected)
    expect(flat(parseTeilnehmende(bytes(text.replace(/"Muster; Huber"/, 'Muster Huber').replace(/;/g, '\t'))))[3]).toEqual(['1000004', 'Tina', 'Muster Huber'])
    expect(parseTeilnehmende(bytes('PERSONENNUMMER,NAME,VORNAME\n1234,"A, B",C\n'))[0]).toMatchObject({ first: 'C', last: 'A, B' })
  })
  it('refuses a file without the three columns', () => expect(() => parseTeilnehmende(bytes('A;B\n1;2\n'))).toThrow('validation'))

  it('matches people, never overwrites a different number', () => {
    const p = (id: string, firstName: string, lastName: string, jsNumber: string | null = null) => ({ id, name: `${firstName} ${lastName.slice(0, 1)}.`, firstName, lastName, jsNumber })
    const club = [p('1', 'Noel', 'Muster', '1000001'), p('n', 'Nora', 'Holder', '1000001'), p('2', 'Moritz', 'Beispiel', '1999999'), p('3', 'Tina', 'Muster Huber'), p('4', 'Chloe', 'Exempel'), p('5', 'Samuel', 'Probe'), p('6', 'Probe', 'Samuel')]
    const by = (es: ImportEntry[]) => Object.fromEntries(es.map((e) => [e.name, e.result]))
    expect(by(matchImport(parseTeilnehmende(SAMPLE), club))).toEqual({ 'Noel Muster': 'same', 'Moritz Beispiel': 'conflict', 'Samuel Probe': 'ambiguous', 'Tina Muster; Huber': 'set', 'Chloé Exempel': 'set' })
    const other = club.map((x) => (x.id === '1' ? { ...x, jsNumber: null } : x))
    expect(by(matchImport(parseTeilnehmende(SAMPLE), other))['Noel Muster']).toBe('taken')
  })
  it('never matches or overwrites what does not open', () => {
    const club = [{ id: '1', name: '(nicht lesbar)', firstName: '(nicht lesbar)', lastName: 'Exempel', jsNumber: null }, { id: '2', name: 'Chloe', firstName: 'Chloe', lastName: 'Exempel', jsNumber: '(nicht lesbar)' }]
    expect(matchImport(parseTeilnehmende(SAMPLE), club).find((e) => e.jsNumber === '1000005')).toMatchObject({ personId: '2', result: 'conflict' })
  })
  it('takes a number only where the digits clash, as the blind index would', () => {
    const p = (id: string, firstName: string, lastName: string, jsNumber: string | null) => ({ id, name: firstName, firstName, lastName, jsNumber })
    const file = parseTeilnehmende(SAMPLE)
    const res = (holder: string) => matchImport(file, [p('4', 'Chloe', 'Exempel', null), p('h', 'Holder', 'X', holder)]).find((e) => e.jsNumber === '1000005')!.result
    expect(res('100 0005')).toBe('taken')
    expect(res('(nicht lesbar)')).toBe('set')
  })
})

// The period of apps/api/test/nds.test.ts (2026-03-02): A and B share date, start and hall; C is a second activity; D is recorded empty; E is cancelled. Nils is in the roster of A and did not come; Urs and Marco lead A.
const golden = (f: string) => readFileSync(new URL(`../../api/test/golden/${f}`, import.meta.url), 'utf8')
const people = [['noel', 'Noel', 'Muster; "Jr"', '1000001'], ['moritz', 'Moritz', '', '1000002'], ['samuel', 'Samuel', '', null], ['livio', 'Livio', '', '1000003'], ['nils', 'Nils', '', null], ['marco', 'Marco', '', '2000001'], ['urs', 'Urs', '', '2000002'], ['lea', 'Lea', '', '2000003']]
  .map(([id, firstName, lastName, jsNumber]) => ({ id: id!, name: firstName!, firstName: firstName!, lastName: lastName!, jsNumber }))
const entry = (g: string, start: string, end: string, minutes: number, o: Partial<PeriodEntry> = {}): PeriodEntry => ({
  date: '2026-03-02', groupId: `g${g}`, sessionId: `s${g}`, trainingId: `t${g}`, dayKind: 'Training', empty: false, skipped: false, cancelled: false,
  groupSessionId: `gs${g}`, facilityId: 'hall', start, end, plannedMinutes: minutes, courseIds: [], presentIds: [], leaders: [], ...o,
})
const lead = (...ids: string[]) => ids.map((personId) => ({ personId }))
const period: AttendancePeriod = {
  from: '2026-03-02', to: '2026-03-02',
  roster: [{ groupId: 'gA', personId: 'noel' }, { groupId: 'gA', personId: 'nils' }, { groupId: 'gB', personId: 'moritz' }],
  entries: [
    entry('A', '18:30', '20:00', 90, { presentIds: ['noel', 'urs'], leaders: lead('marco', 'urs'), courseIds: ['c1'] }),
    entry('B', '18:30', '20:00', 90, { presentIds: ['moritz', 'samuel'], courseIds: ['c1'] }),
    entry('C', '20:30', '21:15', 45, { presentIds: ['livio'], leaders: lead('lea') }),
    entry('D', '21:30', '22:30', 60, { empty: true }),
    entry('E', '22:30', '23:30', 60, { cancelled: true }),
  ],
}
const names = {
  people, facilities: new Map([['hall', 'H']]),
  groups: new Map(['A', 'B', 'C', 'D', 'E'].map((x) => [`g${x}`, `Gruppe ${x}`])), trainings: new Map(['A', 'B', 'C', 'D', 'E'].map((x) => [`t${x}`, `Training ${x}`])),
}

describe('AWK and sheet built from the period', () => {
  it('match the golden files of the server byte for byte', () => {
    expect(formatAwk(buildAwk(period, names).lines)).toBe(golden('awk-2026-03-02.csv'))
    expect(formatSheet(buildSheet(period, names))).toBe(golden('sheet-2026-03-02.csv'))
  })
  it('warn about a person without a number, and leave them out', () => {
    expect(buildAwk(period, names).warnings).toEqual([{ personId: 'samuel', name: 'Samuel', issue: 'missing' }])
  })
  it('filter by group and by course', () => {
    expect(buildAwk(period, names, { groupId: 'gC' }).lines.map((l) => l.split(';').slice(0, 2).join(';'))).toEqual(['2000003;Leiter/in', '1000003;Teilnehmer/in'])
    expect(buildSheet(period, names, { groupId: 'gC' }).map((r) => r[5])).toEqual(['Gruppe C', 'Gruppe C'])
    expect(buildAwk(period, names, { course: { id: 'c1', place: 'Turnhalle' } }).lines).toHaveLength(4)
    expect(buildAwk(period, names, { course: { id: 'c1', place: 'Turnhalle' } }).lines[0].endsWith(';Turnhalle')).toBe(true)
  })
  it('drop a day of another kind and an activity with nobody there; the sheet keeps the day', () => {
    const p = { ...period, entries: period.entries.map((e) => ({ ...e, dayKind: 'Wettkampf' })) }
    expect(buildAwk(p, names).lines).toEqual([])
    expect(buildSheet(p, names)).toHaveLength(10)
    expect(buildAwk({ ...period, entries: [entry('A', '18:30', '20:00', 90, { leaders: lead('marco') })] }, names).lines).toEqual([])
  })
})

it('the preview counts distinct gymnasts on the course’s Training days, without whoever led', () => {
  const e = (o: object) => ({ sessionId: 's', groupSessionId: 'g', dayKind: 'Training', cancelled: false, courseIds: ['c'], presentIds: ['a', 'b'], leaders: [], ...o }) as unknown as PeriodEntry
  const p = { entries: [e({}), e({ presentIds: ['a', 'l'], leaders: [{ personId: 'l' }] }), e({ dayKind: 'Wettkampf', presentIds: ['w'] }), e({ courseIds: [], presentIds: ['x'] }), e({ cancelled: true, presentIds: ['y'] })] } as AttendancePeriod
  expect(participantCount(p, 'c')).toBe(2)
})

it('appliedText reports what the server did', () => {
  expect(appliedText({ set: 3, skipped: 0 })).toBe('3 Nummern gesetzt')
  expect(appliedText({ set: 1, skipped: 2 })).toBe('1 Nummer gesetzt · 2 übersprungen, inzwischen schon eingetragen')
})
