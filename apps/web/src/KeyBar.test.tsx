import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Me } from './api'
import { KeyBar, unlockError } from './KeyBar'

// renderToStaticMarkup has no snapshot for useSyncExternalStore; a fresh tab (nothing unlocked) is `{}`.
vi.mock('./crypto/store', async (orig) => ({ ...(await orig<object>()), useKeyState: () => ({}) }))

const me = (roles: Me['roles']) => ({ id: 'p', accountId: 'a', name: 'Test', roles, club: { id: 'c' } }) as unknown as Me
const html = (roles: Me['roles']) => renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={new QueryClient()}><KeyBar me={me(roles)} /></QueryClientProvider></MemoryRouter>)

describe('locked key banner', () => {
  it.each([['coach'], ['club_admin']] as const)('shows to a non-admin (%s) and an admin', (role) => {
    const h = html([role])
    expect(h).toContain('Mit Passwort entsperren')
    expect(h).toContain('/hilfe/schluessel/')
  })
})

describe('unlock error text', () => {
  it('tells a legacy password user that a reset mail was sent', () => {
    expect(unlockError(new Error('upgrade'))).toContain('E-Mail mit einem Link')
    expect(unlockError(new Error('wrong'))).toBe('Das hat nicht geklappt. Prüfe dein Passwort oder dein Blatt.')
  })
})
