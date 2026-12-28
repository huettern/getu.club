import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, PRIVACY_REQUIRED } from './api'
import { Login } from './auth'
import { allChosen, deletionFailure } from './deletionLogic'
import { Register, Steps } from './register'
import { registerFailure, RegisterValues, stepProblem } from './registerLogic'

afterEach(() => vi.unstubAllGlobals())

const page = (el: JSX.Element, registrationEnabled: boolean) => {
  const qc = new QueryClient()
  qc.setQueryData(['login-page'], { privacyUrl: '', env: 'dev', passwordResetEnabled: true, usernameLoginUntil: null, registrationEnabled })
  return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><Routes><Route path="/" element={el} /></Routes></MemoryRouter></QueryClientProvider>)
}

describe('registration', () => {
  it('login links to it only while open', () => {
    expect(page(<Login />, true)).toContain('href="/registrieren"')
    expect(page(<Login />, false)).not.toContain('href="/registrieren"')
  })
  it('says when it is closed', () => {
    expect(page(<Register />, false)).toContain('Registrierung geschlossen')
    expect(page(<Register />, true)).toContain('Link senden')
  })
  it('starts with both ticks empty and links the legal texts', () => {
    const html = page(<Steps token="t" info={{ email: 'anna@example.ch', expiresAt: '2026-12-01T10:00:00Z', passwordMinLength: 10, privacyVersion: '1', clubTermsVersion: '1' }} reread={() => {}} />, true)
    expect(html).not.toMatch(/checked=""/)
    for (const p of ['datenschutzvereinbarung', 'auftragsbearbeitung', 'nutzungsbedingungen']) expect(html).toContain(`/hilfe/rechtliches/${p}/`)
  })
  const ok: RegisterValues = { firstName: 'Anna', lastName: 'Muster', password: 'x'.repeat(12), again: 'x'.repeat(12), privacy: true, clubName: 'TV Musterdorf', clubSlug: 'tv-musterdorf', terms: true }
  it('each step asks for its own fields', () => {
    for (const s of [0, 1, 2]) expect(stepProblem(s, ok, 10)).toBe('')
    expect(stepProblem(0, { ...ok, again: 'y' }, 10)).not.toBe('')
    expect(stepProblem(0, { ...ok, firstName: ' ' }, 10)).not.toBe('')
    expect(stepProblem(1, { ...ok, privacy: false }, 10)).not.toBe('')
    expect(stepProblem(2, { ...ok, clubSlug: 'A' }, 10)).not.toBe('')
    expect(stepProblem(2, { ...ok, terms: false }, 10)).not.toBe('')
  })
  it('maps the answers of the link', () => {
    expect(registerFailure(new ApiError(404, 'invite_invalid'))).toBe('invalid')
    expect(registerFailure(new ApiError(403, 'registration_closed'))).toBe('closed')
    expect(registerFailure(new ApiError(409, 'slug_taken'))).toMatchObject({ step: 2 })
    expect(registerFailure(new ApiError(409, 'email_taken'))).toMatchObject({ text: expect.stringContaining('schon ein Login') })
    expect(registerFailure(new ApiError(409, 'privacy_version_stale'))).toMatchObject({ step: 1, reread: true })
    expect(registerFailure(new ApiError(429, 'rate_limited', 120))).toMatchObject({ text: expect.stringContaining('Zu viele Anfragen') })
  })
})

it('a 403 privacy_acceptance_required raises the event for the agreement screen', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":"privacy_acceptance_required"}', { status: 403 })))
  const seen = vi.fn()
  vi.stubGlobal('dispatchEvent', seen)
  await expect(api.clubs()).rejects.toBeInstanceOf(ApiError)
  expect(seen.mock.calls.map((c) => c[0].type)).toEqual([PRIVACY_REQUIRED])
})

describe('account deletion', () => {
  const clubs = [{ id: 'a', name: 'TV Musterdorf' }]
  it('the only admin gets the clubs and must choose all of them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'last_admin', clubs }), { status: 409 })))
    const err = await api.deleteAccount({ currentAuthKey: 'k' }).catch((e) => e)
    expect(deletionFailure(err).clubs).toEqual(clubs)
    expect(allChosen(clubs, [])).toBe(false)
    expect(allChosen(clubs, ['a'])).toBe(true)
    expect(allChosen([], [])).toBe(true)
  })
  it('names the other failures', () => {
    expect(deletionFailure(new ApiError(401, 'invalid_credentials')).text).toBe('Das Passwort stimmt nicht.')
    expect(deletionFailure(new ApiError(409, 'password_upgrade_required')).text).toContain('altes Passwort')
    expect(deletionFailure(new ApiError(409, 'last_platform_admin')).text).toContain('Plattform-Admin')
    expect(deletionFailure(new ApiError(400, 'validation')).clubs).toEqual([])
  })
})
