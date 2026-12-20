import { describe, expect, it } from 'vitest'
import { highlight, Item, search } from './search'

const gym = (name: string, sub: string): Item => ({ id: name, name, sub })
const people: Item[] = [
  gym('Pascal', 'Tu 1 · Rookies – K1'), gym('Rafael', 'Tu 2 · K1 – K2'), gym('Gregor', 'Tu 3 · K3 – K4'), gym('Hugo', 'Tu 3 · K3 – K4'),
  gym('Kelvin', 'Tu/Ti K5+ · Aktive'), gym('Amélin', 'Ti 2 · K2'), gym('Mona', 'Ti 1'),
  { id: 'a', name: 'Marco', sub: 'Leitung' }, { id: 'b', name: 'Ueli', sub: 'Leitung' }, { id: 'n', name: 'Lea', sub: 'Leitung · Admin' },
]
const first = (q: string) => search(people, q)[0]?.name

describe('search', () => {
  it.each([
    ['mar', 'Marco'], // A prefix matches.
    ['mraco', 'Marco'], // Swapped letters still match.
    ['amelin', 'Amélin'], // Accents are ignored.
    ['ueri', 'Ueli'], // One typo still matches after folding.
    ['kln', 'Kelvin'], // Letters match in order.
    ['zzz', undefined],
  ])('%s -> %s', (q, name) => expect(first(q)).toBe(name))

  it('tu 3: both words must match, the group line counts', () => {
    expect(search(people, 'tu 3').map((p) => p.name).sort()).toEqual(['Gregor', 'Hugo'])
  })
  it('folds ß and case', () => expect(search([gym('Strauß', '')], 'STRAUSS')).toHaveLength(1))
  it('orders by score, then name', () => {
    expect(search([gym('Zara', ''), gym('Anna', ''), gym('Hanna', '')], 'an').map((p) => p.name)).toEqual(['Anna', 'Hanna'])
    expect(search([gym('Bert', ''), gym('Bea', '')], 'be').map((p) => p.name)).toEqual(['Bea', 'Bert'])
  })
  it('empty query returns everything in order', () => expect(search(people, '  ')).toBe(people))
})

describe('highlight', () => {
  it('splits at the first hit, ignoring accents', () => expect(highlight('Amélin', 'mel')).toEqual(['A', 'mél', 'in']))
  it('no hit', () => expect(highlight('Rafael', 'xyz')).toEqual(['Rafael', '', '']))
})
