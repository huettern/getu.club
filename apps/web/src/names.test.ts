import { describe, expect, it } from 'vitest'
import { byName, displayNames } from './names'

const shown = (...p: [string, string][]) => [...displayNames(p.map(([firstName, lastName], i) => ({ id: String(i), firstName, lastName }))).values()]
describe('display names', () => {
  it('shows the first name alone, or the shortest distinguishing start of the last name', () => {
    expect(shown(['Mia', 'Roth'])).toEqual(['Mia'])
    expect(shown(['Noa', 'Zimmer'], ['Noa', 'Meier'])).toEqual(['Noa Z.', 'Noa M.'])
    expect(shown(['Ida', 'Zimmer'], ['Ida', 'Zürcher'])).toEqual(['Ida Zi.', 'Ida Zü.'])
    expect(shown(['Ynes', 'Zi'], ['Ynes', 'Zimmer'])).toEqual(['Ynes Zi', 'Ynes Zim.'])
  })
  it('shows an empty last name as the first name alone, and identical full names in full', () => {
    expect(shown(['Evo', ''], ['Evo', 'Keller'])).toEqual(['Evo', 'Evo K.'])
    expect(shown(['Uma', 'Roth'], ['Uma', 'Roth'])).toEqual(['Uma Roth', 'Uma Roth'])
  })
  it('compares case-insensitively and by NFKC, and keeps the case of what it shows', () => {
    expect(shown(['ELI', 'Brandt'], ['eli', 'Bauer'])).toEqual(['ELI Br.', 'eli Ba.'])
    expect(shown(['Ａnja', 'Müller'], ['Anja', 'Meier'])).toEqual(['Ａnja Mü.', 'Anja Me.'])
  })
  it('shortens the other names when a person is gone', () => {
    expect(shown(['Kai', 'Berger'], ['Kai', 'Lang'])).toEqual(['Kai B.', 'Kai L.'])
    expect(shown(['Kai', 'Lang'])).toEqual(['Kai'])
  })
  it('sorts umlauts German', () => {
    expect(['Zoe', 'Ärni', 'Anna'].sort(byName)).toEqual(['Anna', 'Ärni', 'Zoe'])
  })
})
