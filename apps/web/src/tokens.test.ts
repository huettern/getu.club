import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs without types
import { tokensCss } from '../../../brand/scripts/tokens.mjs'

describe('tokens.css', () => {
  it('equals the output of brand/scripts/tokens.mjs', () => {
    const t = JSON.parse(readFileSync(new URL('../../../brand/tokens.json', import.meta.url), 'utf8'))
    expect(readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')).toBe(tokensCss(t))
  })
})
