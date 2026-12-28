import { afterEach, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { NoSession, logout } from './session'

afterEach(() => vi.unstubAllGlobals())

it('sends only a missing session to the login, a failed request gets a retry', () => {
  const to = (error: unknown) => (NoSession({ q: { error, refetch: () => {} } }).props as { to?: string }).to
  expect(to(null)).toBe('/login')
  expect(to(new ApiError(401, 'unauthenticated'))).toBe('/login')
  expect(to(new ApiError(502, 'unknown'))).toBeUndefined()
  expect(to(new TypeError('Failed to fetch'))).toBeUndefined()
})

it('stays on the page when the logout request fails', async () => {
  const assign = vi.fn()
  const alert = vi.fn()
  vi.stubGlobal('location', { assign })
  vi.stubGlobal('window', { alert })
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  await logout()
  expect(assign).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledOnce()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
  await logout()
  expect(assign).toHaveBeenCalledWith('/login')
})
