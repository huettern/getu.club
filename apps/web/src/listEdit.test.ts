import { describe, expect, it } from 'vitest'
import { duplicates, move, validate, when } from './listEdit'
import type { Element } from './api'

const it_ = (id: number) => ({ element: { id } as Element, note: '' })

describe('listEdit', () => {
  it('moves and stays put at the edges', () => {
    expect(move([1, 2, 3], 1, -1)).toEqual([2, 1, 3])
    expect(move([1, 2, 3], 1, 1)).toEqual([1, 3, 2])
    const a = [1, 2]
    expect(move(a, 0, -1)).toBe(a)
    expect(move(a, 1, 1)).toBe(a)
  })
  it('marks the second occurrence only', () => {
    expect([...duplicates([it_(5), it_(7), it_(5), it_(5)])]).toEqual([2, 3])
  })
  it('validates', () => {
    expect(validate({ kind: 'routine', name: 'x', apparatus: null, items: [] })).toMatch('Gerät')
    expect(validate({ kind: 'list', name: ' ', apparatus: null, items: [] })).toMatch('Namen')
    expect(validate({ kind: 'list', name: 'x', apparatus: null, items: new Array(61) })).toMatch('60')
    expect(validate({ kind: 'list', name: 'x', apparatus: null, items: [] })).toBeNull()
  })
  it('formats time', () => {
    const now = new Date('2026-11-16T20:00:00+01:00')
    expect(when('2026-11-16T19:12:00+01:00', now)).toMatch(/^heute /)
    expect(when('2026-11-15T08:05:00+01:00', now)).toMatch(/^gestern /)
    expect(when('2026-08-01T08:05:00+02:00', now)).toBe('01.08.2026 08:05')
  })
})
