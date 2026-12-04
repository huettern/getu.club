import { describe, expect, it } from 'vitest'
import { mailRows, newCount, safePath, shorten } from './mail'

describe('feedback page link safety', () => {
  it('links only plain relative paths', () => {
    for (const p of ['/', '/ok?x=1', '/admin/verein']) expect(safePath(p)).toBe(true)
    for (const p of ['//evil.example', 'javascript:x', '/a:b', '/a\\b', 'https://x.ch/', '', null, undefined, '/a\nb']) expect(safePath(p)).toBe(false)
  })
})

describe('feedback helpers', () => {
  it('shortens long text only', () => {
    expect(shorten('kurz', 10)).toBe('kurz')
    expect(shorten('abcdefghij', 10)).toBe('abcdefghij')
    expect(shorten('abcdefghijk', 10)).toBe('abcdefghi…')
  })
  it('counts new items', () => {
    expect(newCount([{ status: 'new' }, { status: 'done' }, { status: 'new' }])).toBe(2)
    expect(newCount([])).toBe(0)
  })
})

describe('mail card rows', () => {
  const fmt = (s: string) => `<${s}>`
  it('shows dashes when nothing is known', () => {
    expect(mailRows({ state: 'off', host: null, from: null, sentToday: 0, dailyLimit: 300, lastError: null }, fmt)).toEqual([
      ['Anbieter', '–'], ['Absender', '–'], ['Heute versendet', '0 von 300'], ['Letzter Fehler', '–'],
    ])
  })
  it('shows host and last error', () => {
    const r = mailRows({ state: 'error', host: 'smtp.x', from: 'a@b.ch', sentToday: 12, dailyLimit: 300, lastError: { at: 'T', text: 'boom' } }, fmt)
    expect(r[0][1]).toBe('SMTP · smtp.x')
    expect(r[3][1]).toBe('<T> · boom')
  })
})
