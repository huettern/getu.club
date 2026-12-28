import { afterEach, expect, it, vi } from 'vitest'
import { api, endActing, ApiError, SESSION_ENDED } from './api'
import { resetKeys, setKeyState } from './crypto/store'

const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body || null, { status })))
afterEach(() => (vi.unstubAllGlobals(), resetKeys()))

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

it('a feedback screenshot resolves to its bytes, not to parsed JSON', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'Content-Type': 'application/octet-stream' } })))
  const shot = await api.platformFeedbackScreenshot('c1', 'f1')
  expect([shot.type, await shot.text()]).toEqual(['application/octet-stream', 'x'])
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

it('parallel `acting_ended` answers end acting once, and a failed change is reported', async () => {
  const f = vi.fn(async (url: string, init: RequestInit) =>
    init.method === 'DELETE' ? new Response('{"id":"nora"}', { status: 200 }) : new Response('{"code":"acting_ended"}', { status: 409 }))
  vi.stubGlobal('fetch', f)
  const seen = vi.fn()
  vi.stubGlobal('dispatchEvent', seen)
  const [me] = await Promise.all([api.me(), expect(api.setEmail('a@b.ch')).rejects.toMatchObject({ code: 'acting_ended' })])
  expect(me).toEqual({ id: 'nora' }) // `/me` answers with the real person
  expect(f.mock.calls.filter(([, i]) => i.method === 'DELETE').map(([u]) => u)).toEqual(['/api/v2/me/acting-person'])
  expect(seen).toHaveBeenCalledTimes(1)
  expect(seen.mock.calls[0][0].detail).toEqual({ me: { id: 'nora' }, lost: true })
})

it('a failed end of acting is reported, holds back changes meanwhile and can be retried', async () => {
  let down = true
  const sent: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    sent.push(`${init.method} ${url}`)
    if (init.method !== 'DELETE') return new Response('{"code":"acting_ended"}', { status: 409 })
    // A change made while the DELETE is under way must not be sent: it could arrive as the real person.
    await expect(api.setEmail('a@b.ch')).rejects.toMatchObject({ code: 'acting_ended' })
    if (down) throw new TypeError('offline')
    return new Response('{"id":"nora"}', { status: 200 })
  }))
  const seen = vi.fn()
  vi.stubGlobal('dispatchEvent', seen)
  await expect(api.me()).rejects.toMatchObject({ code: 'acting_ended' })
  expect(seen.mock.calls[0][0].detail).toEqual({ lost: true })
  down = false
  await expect(endActing()).resolves.toEqual({ id: 'nora' })
  expect(seen.mock.calls[1][0].detail.me).toEqual({ id: 'nora' })
  expect(sent.filter((s) => s.startsWith('POST'))).toEqual([])
})

it('an `acting_ended` for the view before a switch does not end the new one', async () => {
  let release!: (r: Response) => void
  const f = vi.fn((_url: string, init: RequestInit) => (init.method === 'GET' ? new Promise<Response>((r) => (release = r)) : Promise.resolve(new Response('{"id":"ueli"}', { status: 200 }))))
  vi.stubGlobal('fetch', f)
  const seen = vi.fn()
  vi.stubGlobal('dispatchEvent', seen)
  const old = api.people()
  await api.setActingPerson('ueli')
  release(new Response('{"code":"acting_ended"}', { status: 409 }))
  await expect(old).rejects.toMatchObject({ code: 'acting_ended' })
  expect(f.mock.calls.map(([, i]) => i.method)).toEqual(['GET', 'PUT'])
  expect(seen).not.toHaveBeenCalled()
})

it('choosing the person’s own function in a course sends the DELETE', async () => {
  const sent: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => (sent.push(`${init.method} ${url}`), new Response(url.endsWith('/people') ? '[{"id":"p","coachFunction":"hilfsleiter"}]' : null, { status: 200 }))))
  await api.setJsCourseFunction('c', 'p', 'hilfsleiter', 'row')
  await api.setJsCourseFunction('c', 'p', 'leiter', 'row')
  expect(sent.filter((s) => !s.startsWith('GET'))).toEqual(['DELETE /api/v2/js/courses/c/functions/p', 'PUT /api/v2/js/courses/c/functions/p'])
})

it('a club without the calendar still opens its lists, and asks for the calendar once', async () => {
  const sent: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (sent.push(url.split('?')[0]), url.includes('/calendar')
    ? new Response('{"code":"feature_off"}', { status: 403 })
    : new Response('[]', { status: 200 }))))
  setKeyState({ fields: { clubId: 'no-calendar', held: new Map() } as never })
  await api.elementLists()
  await api.elementLists()
  expect(sent.filter((u) => u.endsWith('/calendar'))).toHaveLength(1)
})

it('a lost session is announced, a wrong password is not', async () => {
  const seen: string[] = []
  vi.stubGlobal('dispatchEvent', (e: Event) => (seen.push(e.type), true))
  answer(401, '{"code":"invalid_credentials"}'); await expect(api.logoutAll()).rejects.toBeInstanceOf(ApiError)
  expect(seen).toEqual([])
  answer(401, '{"code":"unauthenticated"}'); await expect(api.logoutAll()).rejects.toBeInstanceOf(ApiError)
  expect(seen).toEqual([SESSION_ENDED])
})
