import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { errText, Live, single } from './act'
import { ApiError } from './api'

describe('double tap', () => {
  it('runs a key once until the data is read again, then allows it again', async () => {
    const flying = new Map<string, Promise<void>>()
    const act = vi.fn(async () => {})
    let read = () => {}
    const after = () => new Promise<void>((r) => (read = r))
    const first = single(flying, 'slot', act, after)
    expect(single(flying, 'slot', act, after)).toBe(first)
    await first
    single(flying, 'slot', act, after) // The button is still shown until the new data is there.
    expect(act).toHaveBeenCalledTimes(1)
    read()
    await new Promise((r) => setTimeout(r))
    single(flying, 'slot', act, after)
    expect(act).toHaveBeenCalledTimes(2)
  })
})

describe('messages', () => {
  it('names errors thrown before the request', () => {
    expect(errText(new Error('read_only'))).toContain('nichts Verschlüsseltes speichern')
    expect(errText(new Error('bad_value'))).toBe(errText(new ApiError(400, 'validation')))
    expect(errText(new TypeError('Failed to fetch'))).toBe(errText('x'))
  })
  it('announces a failure as an alert and a success as a status', () => {
    expect(renderToStaticMarkup(<Live msg="Gespeichert." />)).toContain('<p role="status" class="toast">Gespeichert.</p>')
    expect(renderToStaticMarkup(<Live msg={errText('x')} />)).toMatch(/<p role="alert" class="toast error">Das hat nicht geklappt/)
    expect(renderToStaticMarkup(<Live msg="" />)).toContain('role="alert"')
  })
})
