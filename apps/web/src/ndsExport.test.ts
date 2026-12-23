import { describe, expect, it } from 'vitest'
import { errText } from './act'
import { ApiError } from './api'
import { readFileSync } from 'node:fs'
import { importSummary, matchImport, parseTeilnehmende, ImportEntry } from './ndsExport'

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
