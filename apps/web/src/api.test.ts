import { afterEach, expect, it, vi } from 'vitest'
import { api, ApiError } from './api'

const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body || null, { status })))
afterEach(() => vi.unstubAllGlobals())

it('bodiless 202 and 204 resolve to undefined', async () => {
  answer(202, ''); await expect(api.setEmail('a@b.ch')).resolves.toBeUndefined()
  answer(204, ''); await expect(api.logout()).resolves.toBeUndefined()
})
it('JSON bodies are parsed, errors still throw ApiError', async () => {
  answer(200, '{"removed":2}'); await expect(api.logoutAll()).resolves.toEqual({ removed: 2 })
  answer(429, '{"code":"rate_limited"}'); await expect(api.logout()).rejects.toBeInstanceOf(ApiError)
})

it('platform feedback asks only for the filters that are set', async () => {
  const f = vi.fn(async () => new Response('[]', { status: 200 }))
  vi.stubGlobal('fetch', f)
  await api.platformFeedback({})
  await api.platformFeedback({ clubId: 'c1', status: 'new' })
  expect(f.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(['/api/v1/platform/feedback?', '/api/v1/platform/feedback?clubId=c1&status=new'])
})
