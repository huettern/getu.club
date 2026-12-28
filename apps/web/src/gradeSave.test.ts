import { afterEach, describe, expect, it } from 'vitest'
import { dropDrafts, flushDrafts, hasDrafts } from './drafts'
import { gradeSaver } from './gradeSave'

/** A server whose answers the test gives one by one. */
function setup(stored: number | null = null) {
  const calls: { value: number | null; id: string; ok: () => void; fail: () => void }[] = []
  const s = gradeSaver()
  s.io = { stored, why: () => '', save: (value, id) => new Promise<void>((ok, fail) => calls.push({ value, id, ok, fail: () => fail(new Error('offline')) })) }
  return { s, calls, type: (t: string) => s.type(t, '') }
}
const tick = () => new Promise((r) => setTimeout(r))
afterEach(dropDrafts)

describe('grade saves', () => {
  it('sends a correction after the save in flight, under the same id, and keeps the newer text', async () => {
    const { s, calls, type } = setup()
    type('935'); s.blur(); await tick()
    type('945'); s.blur(); await tick()
    expect(calls.length).toBe(1)
    calls[0].ok(); await tick()
    expect(s.get().text).toBe('945')
    expect(calls[1]).toMatchObject({ value: 945, id: calls[0].id })
    calls[1].ok(); await tick()
    expect(s.get()).toMatchObject({ text: null, state: 'idle' })
    expect(hasDrafts()).toBe(false)
  })
  it('keeps a failed grade as a draft and retries what was typed, never an empty value', async () => {
    const { s, calls, type } = setup()
    type('935'); s.blur(); await tick()
    calls[0].fail(); await tick()
    expect(s.get()).toMatchObject({ text: '935', state: 'failed' })
    s.blur(); await tick()
    expect(calls.length).toBe(1) // leaving the field again does not resend
    const flushed = flushDrafts(); await tick()
    calls[1].ok()
    expect(await flushed).toBe(true)
    expect(calls[1]).toMatchObject({ value: 935, id: calls[0].id })
    s.retry(); await tick()
    expect(calls.length).toBe(2)
  })
  it('sends nothing that was discarded', async () => {
    const { s, calls, type } = setup()
    type('935'); s.blur(); await tick()
    type('945'); s.blur()
    dropDrafts()
    calls[0].ok(); await tick()
    expect(calls.length).toBe(1)
  })
  it('registers a grade typed after a discard as a draft again', async () => {
    const { s, calls, type } = setup()
    type('935'); dropDrafts()
    type('945')
    expect(hasDrafts()).toBe(true)
    const flushed = flushDrafts(); await tick()
    calls[0].ok()
    expect(await flushed).toBe(true)
    expect(calls[0]).toMatchObject({ value: 945 })
  })
  it('sends nothing when an unedited field is left after a refresh brought a newer grade', async () => {
    const { s, calls } = setup(9)
    s.focus('9.00')
    s.io = { ...s.io!, stored: 9.5 }
    s.blur(); await tick()
    expect(calls.length).toBe(0)
    expect(s.get().text).toBeNull()
  })
})
