import { describe, expect, it } from 'vitest'
import type { Training } from './api'
import { selectedTraining, tabTarget } from './trainingTabs'

const t = (id: string, archived = false) => ({ id, archived }) as Training
const list = [t('a', true), t('b'), t('c')]

describe('selectedTraining', () => {
  it('takes the param when it is a live training', () => expect(selectedTraining(list, 'c')).toBe('c'))
  it('falls back to the first live one without or with an unknown or archived param', () => {
    for (const p of [null, 'zzz', 'a']) expect(selectedTraining(list, p)).toBe('b')
  })
  it('is null without trainings', () => expect(selectedTraining([t('a', true)], 'a')).toBeNull())
})

describe('tabTarget', () => {
  it('wraps and jumps', () => {
    expect(tabTarget('ArrowRight', 2, 3)).toBe(0)
    expect(tabTarget('ArrowLeft', 0, 3)).toBe(2)
    expect(tabTarget('Home', 2, 3)).toBe(0)
    expect(tabTarget('End', 0, 3)).toBe(2)
    expect(tabTarget('x', 0, 3)).toBeNull()
  })
})
