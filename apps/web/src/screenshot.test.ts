import { describe, expect, it } from 'vitest'
import { fitSize } from './screenshot'

describe('fitSize', () => {
  it.each([
    [4000, 3000, 1600, 1200],
    [1000, 500, 1000, 500],
    [1200, 4000, 480, 1600],
    [1600, 1600, 1600, 1600],
  ])('%ix%i -> %ix%i', (w, h, ew, eh) => expect(fitSize(w, h)).toEqual({ width: ew, height: eh }))
})
