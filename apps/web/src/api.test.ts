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
  expect(f.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(['/api/v2/platform/feedback?', '/api/v2/platform/feedback?clubId=c1&status=new'])
})

it('every request carries X-Client and a 426 raises the outdated event', async () => {
  const f = vi.fn(async () => new Response('{"code":"client_outdated"}', { status: 426 }))
  vi.stubGlobal('fetch', f)
  const seen = vi.fn()
  vi.stubGlobal('dispatchEvent', seen)
  await expect(api.me()).rejects.toMatchObject({ status: 426, code: 'client_outdated' })
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toBe('/api/v2/me')
  expect((init.headers as Record<string, string>)['X-Client']).toMatch(/^web\/\d+\.\d+\.\d+/)
  expect(seen).toHaveBeenCalled()
})

it('X-Client keeps only the dotted part of the build version', async () => {
  vi.stubEnv('VITE_APP_VERSION', '0.1.31-abc')
  vi.resetModules()
  const { api: fresh } = await import('./api')
  const f = vi.fn(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', f)
  await fresh.me()
  expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)['X-Client']).toBe('web/0.1.31')
  vi.unstubAllEnvs()
})
