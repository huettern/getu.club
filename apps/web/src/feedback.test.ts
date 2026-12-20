import { describe, expect, it } from 'vitest'
import { ApiError } from './api'
import { buildBody, capturePage, emptyDraft, keepDraft, keptDraft, sendError, textError, validPath } from './feedback'

const client = { version: 'dev', userAgent: 'UA', viewportWidth: 390.4 }

describe('validPath', () => {
  it('accepts relative app paths', () => expect(validPath('/trainingsplan?woche=48')).toBe(true))
  it.each(['//evil.com', 'https://x', '/a:b', '/a\\b', '/a\nb', 'x', '/' + 'a'.repeat(500)])('rejects %j', (p) => expect(validPath(p)).toBe(false))
})

describe('capturePage', () => {
  it('joins path and query, tidies the title', () => expect(capturePage({ pathname: '/anwesenheit', search: '?d=1' }, '  Anwesenheit \n Fr ')).toEqual({ path: '/anwesenheit?d=1', title: 'Anwesenheit Fr' }))
  it('title may be missing, is cut at 200', () => {
    expect(capturePage({ pathname: '/', search: '' }, null)).toEqual({ path: '/', title: '' })
    expect(capturePage({ pathname: '/', search: '' }, 'x'.repeat(300))!.title).toHaveLength(200)
  })
  it('cuts a long path at 500 and drops one the API would refuse', () => {
    expect(capturePage({ pathname: '/', search: '?' + 'a'.repeat(600) }, '')!.path).toHaveLength(500)
    expect(capturePage({ pathname: '/', search: '?u=http://x' }, '')).toBeNull()
  })
})

describe('textError', () => {
  it('counts the trimmed text', () => {
    expect(textError('  abcd  ')).not.toBe('')
    expect(textError('  abcde ')).toBe('')
    expect(textError('a'.repeat(5001))).not.toBe('')
  })
})

describe('buildBody', () => {
  it('trims, rounds the width and adds the page only when ticked and available', () => {
    const page = { path: '/', title: 'Start' }
    const d = { ...emptyDraft(), text: ' Es geht nicht ' }
    expect(buildBody(d, page, client)).toEqual({ kind: 'bug', text: 'Es geht nicht', page, client: { version: 'dev', userAgent: 'UA', viewportWidth: 390 } })
    expect('page' in buildBody({ ...d, withPage: false }, page, client)).toBe(false)
    expect('page' in buildBody(d, null, client)).toBe(false)
  })
})

describe('sendError', () => {
  it('429 is calm and rounds up to minutes', () => expect(sendError(new ApiError(429, 'rate_limited', 90))).toContain('2 Min.'))
  it('other errors keep the draft', () => expect(sendError(new Error('x'))).toContain('bleibt erhalten'))
})

describe('kept draft', () => {
  it('returns for the same account, not another, and a reset replaces it', () => {
    const d = { ...emptyDraft(), text: 'Hallo Welt' }
    keepDraft('a', d)
    expect(keptDraft('a')).toEqual(d)
    expect(keptDraft('b')).toEqual(emptyDraft())
    expect(keptDraft(undefined)).toEqual(emptyDraft())
    keepDraft('a', emptyDraft())
    expect(keptDraft('a')).toEqual(emptyDraft())
  })
})
