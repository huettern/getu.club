import { describe, expect, it } from 'vitest'
import { abbrErrors, changeText, fileProblem, massWithdrawal } from './importRules'

describe('abbreviation validation', () => {
  it('accepts good rows and rejects the contract cases', () => {
    const rows = [['rw', 'rückwärts'], ['sw', 'seitwärts'], ['sw4', 'x'], ['123', 'x'], ['Rw', 'x'], ['', 'x'], ['kb', ''], ['rw', 'dup'], ['abcdefghijk', 'x']].map(([abbr, expansion]) => ({ abbr, expansion }))
    expect(abbrErrors(rows).map((e: string) => e !== '')).toEqual([false, false, true, true, true, true, true, true, true])
  })
})

describe('withdrawal threshold', () => {
  it('is max(10, 10 %) and strictly greater', () => {
    expect(massWithdrawal(10, 100)).toBe(false)
    expect(massWithdrawal(11, 100)).toBe(true)
    expect(massWithdrawal(88, 888)).toBe(false)
    expect(massWithdrawal(89, 888)).toBe(true)
  })
})

describe('preview text', () => {
  it('formats changes', () => {
    expect(changeText({ field: 'levels', from: ['K3-W'], to: ['K2-W', 'K3-W'] })).toBe('Stufen: K3-W → K2-W, K3-W')
    expect(changeText({ field: 'criteria', from: ['a'], to: ['a', 'b'] })).toBe('Kriterien: 1 → 2 Zeilen')
    expect(changeText({ field: 'apparatus', from: null, to: 'BA' })).toBe('Gerät: – → BA')
  })
  it('names the problem of a refused file and its place', () => {
    expect(fileProblem('', 'json')).toBe('Die Datei ist keine lesbare JSON-Datei.')
    expect(fileProblem('/elements/12/apparatus', 'enum')).toBe('Die Datei ist ungültig. Ein Wert in der Datei ist ungültig. Stelle: /elements/12/apparatus')
    expect(fileProblem('/elements/3', 'required')).toContain('fehlt etwas')
    expect(fileProblem()).toBe('Die Datei ist ungültig. Ein Wert in der Datei ist ungültig.')
  })
})
