import { describe, expect, it } from 'vitest'
import { SLUG, slugify } from './slug'

describe('slugify', () => {
  it('lower-cases and joins words with a dash', () => {
    expect(slugify('TV Beispielberg')).toBe('tv-beispielberg')
    expect(slugify('Turnverein Testhausen')).toBe('turnverein-testhausen')
  })
  it('spells out umlauts', () => {
    expect(slugify('Gymnastik Bärenwäldli Zürich')).toBe('gymnastik-baerenwaeldli-zuerich')
    expect(slugify('Öpfel')).toBe('oepfel')
  })
  it('turns other runs into one dash and trims the ends', () => {
    expect(slugify('  TV   Muster -- dorf! ')).toBe('tv-muster-dorf')
    expect(slugify('---')).toBe('')
  })
  it('cuts at 40 characters without a trailing dash', () => {
    expect(slugify('a'.repeat(39) + ' bbbbb')).toBe('a'.repeat(39))
    expect(slugify('x'.repeat(60))).toHaveLength(40)
    expect(SLUG.test(slugify('TV Beispielberg'))).toBe(true)
  })
})
