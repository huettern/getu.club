import { describe, expect, it } from 'vitest'
import { contrastRatio, groupColor } from './groupColor'

describe('groupColor', () => {
  it('maps a key to its token', () => expect(groupColor('wood')).toBe('var(--group-wood)'))
  it('passes a strict hex colour', () => expect(groupColor('#a1b2c3')).toBe('#a1b2c3'))
  it.each([null, undefined, '', 'plum', 'Violet', '#A1B2C3', '#fff', '#a1b2c3\n', '#a1b2c3\r', ' #a1b2c3', '#a1b2c', '#a1b2c3d', '#g1b2c3', '#١٢٣٤٥٦', ['#a1b2c3'], 'red; background:url(x)'])('gives no dot for %j', (v) => expect(groupColor(v)).toBeNull())
})

describe('contrastRatio', () => {
  it('is 1 for equal and 21 for black on white', () => {
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
  })
  it('knows the mid grey #767676 on white (4.54)', () => expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 1))
  it('does not depend on the argument order', () => expect(contrastRatio('#ffffff', '#5b3f99')).toBe(contrastRatio('#5b3f99', '#ffffff')))
})
