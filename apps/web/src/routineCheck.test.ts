import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ResourceCode, Element } from './api'
import { checkRoutine, type Cat } from './routineCheck'

// The real catalogue is STV content kept out of git, so these tests are skipped without it.
const CATALOGUE = fileURLToPath(new URL('../../../seed/stv-elements/elements.json', import.meta.url))
const have = existsSync(CATALOGUE)
const file = have ? JSON.parse(readFileSync(CATALOGUE, 'utf8')) : { elements: [] }
const all = new Map<number, Element>(file.elements.map((e: Element) => [e.id, { ...e, apparatus: e.apparatus?.toUpperCase() ?? null, withdrawn: false }]))
const run = (app: ResourceCode, cat: Cat, ids: number[]) => checkRoutine(app, cat, ids.map((elementId) => ({ elementId })), all)
const find = (r: ReturnType<typeof run>, re: RegExp) => r.checks.find((c) => re.test(c.label))!

describe.skipIf(!have)('routineCheck', () => {
  it('Boden K5 is all met', () => {
    const r = run('BO', 'K5', [2, 16, 38, 5, 12, 70])
    expect(r.checks.filter((c) => c.status !== 'ok' && c.status !== 'check')).toEqual([])
    expect(r.totalDeduction).toBe(0)
  })
  it('Boden K6 with a Basiselement', () => {
    const r = run('BO', 'K6', [2, 16, 38, 5, 12, 70, 123])
    expect(find(r, /Basiselement/)).toMatchObject({ status: 'miss', deduction: 1.2, section: '3.1.1' })
    expect(find(r, /4× SW5–7/)).toMatchObject({ status: 'miss', deduction: 0.6 })
  })
  it('Boden K4 counts Pflicht and Wahl', () => {
    const r = run('BO', 'K4', [85, 16, 38, 15, 67, 70])
    expect(find(r, /Pflichtelemente/)).toMatchObject({ status: 'miss', label: 'Pflichtelemente: 0 von 2', deduction: 2.4 })
    expect(find(r, /Wahlelemente/).status).toBe('ok')
  })
  it('Barren K5 has Halteelement and Abgang', () => {
    const r = run('BA', 'K5', [611, 612, 614, 735, 765, 657])
    expect(find(r, /Halteelement/).status).toBe('ok')
    expect(find(r, /Abgang/).status).toBe('ok')
  })
  it('Sprung K6 with the same jump twice', () => {
    const r = run('SP', 'K6', [379, 379])
    expect(find(r, /doppelt/).status).toBe('miss') // A repeated element, STV Weisungen 2.11.1.3.
    expect(find(r, /Beide Sprünge gleich/)).toMatchObject({ status: 'miss', deduction: 3 })
    expect(r.totalDeduction).toBe(3)
  })
  it('Ringe K2 is only a Pflichtübung, SSB is not regulated', () => {
    const r = run('SR', 'K2', [])
    expect(r.format).toBe('Pflichtübung')
    expect(r.checks).toHaveLength(1)
    expect(run('SSB', 'K5', []).format).toBe('Nicht geregelt')
    expect(run('SSB', 'K5', []).checks[0].label).toMatch(/nicht geregelt/)
  })
})
