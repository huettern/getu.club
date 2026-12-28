import { afterEach, describe, expect, it } from 'vitest'
import { dropDrafts, flushDrafts, hasDrafts } from './drafts'
import { gradeSaver } from './gradeSave'
import { GradeConflict } from './api'

/** A grade row as read; `ct` stands for its envelope. */
const row = (value: number, ct = `ct${value}`, id = 'row') => ({ id, discipline: 'BA' as const, value, valueCt: ct, updatedAt: '' })
/** A server whose answers the test gives one by one. */
function setup(stored: number | null = null) {
  const calls: { value: number | null; id: string | undefined; ct: string | undefined; expected: string | null; ok: () => void; fail: (e?: Error) => void }[] = []
  const s = gradeSaver()
  let sealed = 0
  s.io = {
    stored, base: stored === null ? null : row(stored), why: () => '',
    save: (env, base) => new Promise((ok, fail) => {
      if (env) env.valueCt ??= `sealed${++sealed}`
      const id = env?.id ?? base?.id
      calls.push({ value: env?.value ?? null, id, ct: env?.valueCt, expected: base?.valueCt ?? null, ok: () => ok(env && row(env.value, env.valueCt, id)), fail: (e = new Error('offline')) => fail(e) })
    }),
  }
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
  it('sends the envelope the user saw, not one of a later refresh, and the same envelope on a retry', async () => {
    const { s, calls } = setup(9)
    s.focus('9.00')
    s.io = { ...s.io!, stored: 9.5, base: row(9.5) }
    s.type('8.00', '9.50'); s.blur(); await tick()
    calls[0].fail(); await tick()
    s.retry(); await tick()
    expect(calls.map((c) => [c.expected, c.ct])).toEqual([['ct9', 'sealed1'], ['ct9', 'sealed1']])
  })
  it('shows a newer grade and overwrites it only when the user says so', async () => {
    const { s, calls, type } = setup(9)
    type('8.00'); s.blur(); await tick()
    calls[0].fail(new GradeConflict(row(9.5))); await tick()
    expect(s.get()).toMatchObject({ text: '8.00', state: 'failed', theirs: { score: { value: 9.5 } } })
    s.blur(); await tick()
    const flushed = flushDrafts(); await tick()
    calls[1].fail(new GradeConflict(row(9.5))); await tick()
    expect(await flushed).toBe(false) // leaving the page sends nothing over theirs
    expect(calls[1].expected).toBe('ct9')
    s.keepMine(); await tick()
    expect(calls[2]).toMatchObject({ value: 800, expected: 'ct9.5' })
    calls[2].ok(); await tick()
    expect(s.get()).toMatchObject({ text: null, state: 'idle' })
    type('7.00'); s.blur(); await tick()
    calls[3].fail(new GradeConflict(null)); await tick()
    s.keepTheirs()
    expect(s.get().text).toBeNull()
    expect(hasDrafts()).toBe(false)
  })
  it('takes its own save, whose answer was lost, for its own', async () => {
    const { s, calls, type } = setup()
    type('935'); s.blur(); await tick()
    calls[0].fail(); await tick()
    type('945'); s.blur(); await tick()
    calls[1].fail(new GradeConflict(row(935, calls[0].ct, calls[0].id))); await tick()
    expect(calls[2]).toMatchObject({ value: 945, expected: calls[0].ct })
    calls[2].ok(); await tick()
    expect(s.get().theirs).toBeUndefined()
  })
  it('clears a first grade whose answer was lost, under its own envelope', async () => {
    const { s, calls, type } = setup()
    type('935'); s.blur(); await tick()
    calls[0].fail(); await tick()
    type(''); s.blur(); await tick()
    expect(calls[1]).toMatchObject({ value: null, id: calls[0].id, expected: calls[0].ct })
    calls[1].ok(); await tick()
    expect(s.get()).toMatchObject({ text: null, state: 'idle' })
    type(''); s.blur(); await tick()
    expect(calls.length).toBe(2)
  })
})
