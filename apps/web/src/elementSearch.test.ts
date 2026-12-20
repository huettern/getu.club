import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Element, ElementAbbreviation } from './api'
import { buildIndex, cleanTitle, fold, isHeld, levelName, NO_FILTERS, NO_SW, searchElements } from './elementSearch'

const el = (id: number, title: string, apparatus: Element['apparatus'], difficulty: string | null = null, levels: string[] = [], groups: string[] = []): Element =>
  ({ id, title, apparatus, difficulty, levels, groups, criteria: [], pictogram: null, withdrawn: false })

const ABBR: ElementAbbreviation[] = Object.entries({
  rw: 'rückwärts', vw: 'vorwärts', sw: 'seitwärts', vl: 'vorlings', rl: 'rücklings', geh: 'gehockt', geb: 'gebückt', gegr: 'gegrätscht', ggr: 'gegrätscht',
  gestr: 'gestreckt', gest: 'gestreckt', hst: 'handstand', hs: 'handstand', dr: 'drehung', nsp: 'niedersprung', ns: 'niedersprung', halb: '½', oah: 'oberarmhang', uschw: 'unterschwung',
}).map(([abbr, expansion]) => ({ abbr, expansion }))

const FIX = [
  el(125, 'Rolle rückwärts im Stand', 'BO', null, ['K1-W']),
  el(123, 'Rolle rückwärts im Kreis', 'BO', null, ['B', 'K1-W'], ['Walzen']),
  el(135, 'Rolle rückwärts mit gestreckter Haltung', 'BO', null, ['K1-W']),
  el(144, 'Rolle vorwärts ohne Hilfe der Arme', 'BO', null, ['B'], ['Walzen']),
  el(54, 'Wellenritt', 'BO', 'SW6', [], ['Sitzformen']),
  el(1, '2 ½ Salto vorwärts', 'BO', 'SW7', [], ['Flugfiguren']),
  el(115, 'Kreisrad mit ¼ Drehung', 'BO', null, ['K2-W']),
  el(474, 'Hangkippe', 'RE', 'SW6', [], ['Schwungformen']),
  el(735, 'Schwebekippe zum Reitsitz', 'BA', 'SW5', ['K4-W'], ['Schwungformen']),
  el(765, 'Spreizstütz --', 'BA', 'SW5', ['K3-W'], ['Stützformen']),
  el(379, 'Hechtsalto vorwärts', 'SP', 'SW6', [], ['Flugfiguren']),
]
const idx = buildIndex(FIX)
const ids = (q: string, f = NO_FILTERS) => searchElements(idx, q, ABBR, f).results.map((e) => e.id)

describe('elementSearch', () => {
  it('expands abbreviations and says so', () => {
    const r = searchElements(idx, 'rolle rw', ABBR, NO_FILTERS)
    expect(r.results.map((e) => e.id).slice(0, 3)).toEqual([123, 125, 135])
    expect(r.results.map((e) => e.id)).not.toContain(144)
    expect(r.exps).toEqual([{ from: 'rw', to: 'rückwärts' }])
  })
  it('folds case, umlauts and ss', () => {
    expect(ids('RÜCKWÄRTS')).toEqual(ids('rueckwaerts'))
    expect(ids('rueckwaerts')).toEqual(ids('ruckwarts'))
    expect(ids('ruckwarts').length).toBe(3)
    expect(fold('Grätsch')).toBe(fold('graetsch'))
  })
  it('finds inside compound words', () => expect(ids('kippe')).toEqual([474, 735]))
  it('sw6 filters the difficulty', () => expect(ids('sw6').sort()).toEqual([474, 54, 379].sort()))
  it('#123 and a bare number match the STV number first', () => {
    expect(ids('#123')[0]).toBe(123)
    expect(ids('123')).toEqual([123])
    expect(ids('#12')).toEqual([123, 125])
  })
  it('½ = 1/2 = halb', () => {
    expect(ids('½')).toEqual([1])
    expect(ids('1/2')).toEqual([1])
    expect(ids('halb')).toEqual([1])
  })
  it('ANDs tokens in any order', () => {
    expect(ids('rw rolle')).toEqual(ids('rolle rw'))
    expect(ids('rolle gestr')).toEqual([135])
    expect(ids('rolle salto')).toEqual([])
  })
  it('matches the Elementgruppe', () => expect(ids('sitzformen')).toEqual([54]))
  it('Gerät counts ignore the Gerät filter, the group list needs the Gerät', () => {
    const r = searchElements(idx, 'salto', ABBR, { ...NO_FILTERS, app: 'SP' })
    expect(r.results.map((e) => e.id)).toEqual([379])
    expect(r.counts).toEqual({ BO: 1, SP: 1 })
    expect(searchElements(idx, '', ABBR, { ...NO_FILTERS, app: 'BO', group: 'Walzen' }).results.map((e) => e.id)).toEqual([123, 144])
  })
  it('difficulty chips are multi and «Ohne SW» works', () => {
    expect(ids('', { ...NO_FILTERS, sw: ['SW5', 'SW7'] }).sort((a, b) => a - b)).toEqual([1, 735, 765])
    expect(ids('', { ...NO_FILTERS, sw: [NO_SW], app: 'BO' })).toEqual([115, 123, 125, 135, 144])
  })
  it('level filter', () => expect(ids('', { ...NO_FILTERS, level: 'K4-W' })).toEqual([735]))
  it('without a query sorts by Gerät, SW, title', () => expect(ids('')[0]).toBe(115))
})

// The real catalogue is STV content kept out of git, so these tests are skipped without it.
const CATALOGUE = fileURLToPath(new URL('../../../seed/stv-elements/elements.json', import.meta.url))
const have = existsSync(CATALOGUE)
describe.skipIf(!have)('real catalogue', () => {
  const file = have ? JSON.parse(readFileSync(CATALOGUE, 'utf8')) : { elements: [] }
  const all: Element[] = file.elements.map((e: Element) => ({ ...e, withdrawn: false }))
  const big = buildIndex(all)
  it('has 888 elements and a 3-token query is fast', () => {
    expect(all.length).toBe(888)
    const t = performance.now()
    const r = searchElements(big, 'salto vw geh', ABBR, NO_FILTERS)
    const ms = performance.now() - t
    console.log(`3-token query over ${all.length} elements: ${ms.toFixed(2)} ms, ${r.results.length} hits`)
    expect(r.results.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(200) // The 20 ms soft bound is logged, not asserted, because CI machines vary in speed.
  })
  it('finds 123 for «rolle rw» and «#123»', () => {
    expect(searchElements(big, 'rolle rw', ABBR, NO_FILTERS).results.map((e) => e.id)).toContain(123)
    expect(searchElements(big, '#123', ABBR, NO_FILTERS).results[0].id).toBe(123)
  })
})

describe('cleanTitle', () => {
  it('drops the held-element dashes only', () => {
    expect(cleanTitle('Spreizstütz --')).toBe('Spreizstütz')
    expect(cleanTitle('Kerze -- (Halten), Stand')).toBe('Kerze (Halten), Stand')
    expect(cleanTitle('Rolle - vorwärts')).toBe('Rolle - vorwärts')
  })
  it('marks held elements', () => {
    expect(isHeld('Spreizstütz --')).toBe(true)
    expect(isHeld('Kerze -- (Halten), Stand')).toBe(true)
    expect(isHeld('Rolle - vorwärts')).toBe(false)
  })
})

describe('levelName', () => {
  it('names the catalogue level tags', () => {
    expect(levelName('B')).toBe('Basiselement')
    expect(levelName('K1-W')).toBe('Wahlelement im K1')
    expect(levelName('K4-P')).toBe('Pflichtelement im K4')
    expect(levelName('L')).toBeNull()
  })
})
