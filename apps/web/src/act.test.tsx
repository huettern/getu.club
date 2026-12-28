import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { errText, Live, queued, queueSave, single } from './act'
import { ApiError } from './api'
import { contestError } from './contestUi'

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

describe('queueSave', () => {
  it('builds each change on the ones still on their way, and sends one request after another', async () => {
    const sent: string[][] = []
    let release = () => {}
    const slow = new Promise<void>((r) => (release = r))
    const send = async (v: string[]) => {
      sent.push(v)
      if (sent.length === 1) await slow
    }
    const a = queueSave('k', ['x'], (l) => [...l, 'a'], send)
    const b = queueSave('k', ['x'], (l) => [...l, 'b'], send) // the server value is still the old one
    expect(queued('k', ['x'])).toEqual(['x', 'a', 'b'])
    await Promise.resolve()
    expect(sent).toEqual([['x', 'a']])
    release()
    await Promise.all([a, b])
    expect(sent).toEqual([['x', 'a'], ['x', 'a', 'b']])
    expect(queued('k', ['server'])).toEqual(['server'])
  })

  it('drops a refused change from the later saves and from the shown value', async () => {
    const sent: string[][] = []
    let release = () => {}
    const slow = new Promise<void>((r) => (release = r))
    const send = async (v: string[]) => {
      sent.push(v)
      if (sent.length === 1) throw new Error('refused')
      await slow
    }
    const a = queueSave('r', ['x'], (l) => [...l, 'a'], send)
    const b = queueSave('r', ['x'], (l) => [...l, 'b'], send)
    await expect(a).rejects.toThrow('refused')
    expect(queued('r', ['x'])).toEqual(['x', 'b'])
    release()
    await b
    expect(sent).toEqual([['x', 'a'], ['x', 'b']])
    expect(queued('r', ['server'])).toEqual(['server'])
  })
})

it('announces a contest error as an error', () => {
  const html = renderToStaticMarkup(<Live msg={contestError(new ApiError(409, 'contest_not_live'))} />)
  expect(html).toMatch(/role="alert"[^>]*>Der Wettkampf ist nicht live/)
})
