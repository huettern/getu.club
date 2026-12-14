import { describe, expect, it } from 'vitest'
import { groupColor } from './groupColor'

describe('groupColor', () => {
  it('maps a key to its token', () => expect(groupColor('wood')).toBe('var(--group-wood)'))
  it('passes a strict hex colour', () => expect(groupColor('#a1b2c3')).toBe('#a1b2c3'))
  it.each([null, undefined, '', 'plum', 'Violet', '#A1B2C3', '#fff', '#a1b2c3\n', '#a1b2c3\r', ' #a1b2c3', '#a1b2c', '#a1b2c3d', '#g1b2c3', '#١٢٣٤٥٦', ['#a1b2c3'], 'red; background:url(x)'])('gives no dot for %j', (v) => expect(groupColor(v)).toBeNull())
})
