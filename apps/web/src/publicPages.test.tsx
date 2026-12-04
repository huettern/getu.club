import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { Forgot } from './email'
import { InvalidLink, Invite, Login } from './auth'

// The club name the login-page endpoint hands out: it must never reach a public page.
const CLUB = 'TV Musterdorf'

function page(el: JSX.Element) {
  const qc = new QueryClient()
  qc.setQueryData(['login-page'], { privacyUrl: '', env: 'dev', passwordResetEnabled: true, usernameLoginUntil: null })
  qc.setQueryData(['invite', 't1'], { purpose: 'invite', name: 'Anna Muster', email: 'anna@example.ch', passwordMinLength: 10, expiresAt: '2026-12-01T10:00:00Z' })
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={['/einladung/t1']}><Routes><Route path="/einladung/:token" element={el} /></Routes></MemoryRouter></QueryClientProvider>,
  )
}

describe('public pages show only GeTu.club', () => {
  const pages: [string, JSX.Element][] = [
    ['login', <Login />],
    ['forgot password', <Forgot />],
    ['invalid link', <InvalidLink />],
    ['invite', <Invite />],
  ]
  it.each(pages)('%s has no club name', (_n, el) => {
    const html = page(el)
    expect(html).toMatch(/GeTu\.club/)
    if (_n === 'invite') expect(html).toContain('Hoi Anna')
    expect(html).not.toMatch(/Musterdorf/i)
    expect(html).not.toContain(CLUB)
  })
  it('index.html names no club', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    expect(html).toContain('<title>GeTu.club</title>')
    expect(html).not.toMatch(/Musterdorf/i)
  })
})
