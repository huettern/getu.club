import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Me } from './api'
import { KeyBar, unlockError } from './KeyBar'

// renderToStaticMarkup has no snapshot for useSyncExternalStore; a fresh tab (nothing unlocked) is `{}`.
const tab = vi.hoisted(() => ({ state: {} as object }))
vi.mock('./crypto/store', async (orig) => ({ ...(await orig<object>()), useKeyState: () => tab.state }))

vi.mock('./crypto/flow', async (orig) => ({ ...(await orig<object>()), ownKeyWarning: () => false }))

const me = (roles: Me['roles']) => ({ id: 'p', accountId: 'a', name: 'Test', roles, club: { id: 'c' } }) as unknown as Me
const html = (roles: Me['roles'], qc = new QueryClient(), path = '/', locked = false) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={qc}><KeyBar me={me(roles)} locked={locked} /></QueryClientProvider></MemoryRouter>)

describe('locked key banner', () => {
  it.each([['coach'], ['club_admin']] as const)('shows to a non-admin (%s) and an admin', (role) => {
    const h = html([role])
    expect(h).toContain('Lesen geht, beim Speichern fragen wir nach dem Passwort.')
    expect(h).toContain('aria-label="Hinweis ausblenden"')
  })
  it.each(['/admin/schluessel', '/wettkaempfe', '/wettkaempfe/x'])('is not on %s, which asks in the page', (path) => expect(html(['club_admin'], undefined, path)).toBe(''))
  it('is not there when the key notice stands in for the page', () => expect(html(['coach'], undefined, '/', true)).toBe(''))
  it('stays hidden in a tab that closed it', () => {
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => (k === 'key-line-hidden:a' ? '1' : null) })
    expect(html(['coach'])).toBe('')
    vi.unstubAllGlobals()
  })
})

describe('a member without the club keys', () => {
  it('is told that an admin has to release them', () => {
    const qc = new QueryClient()
    qc.setQueryData(['club-keys', 'c', 'a'], { roster: { head: { seq: 1, hash: 'h' }, members: new Map() }, todo: [], keys: { scopes: [] }, readOnly: [] })
    tab.state = { acct: { accountId: 'a' }, fields: { held: new Map(), readOnly: [] } }
    expect(html(['coach'], qc)).toContain('Ein Admin muss dich noch freigeben')
    tab.state = {}
  })
})

describe('unlock error text', () => {
  it('tells a legacy password user that a reset mail was sent', () => {
    expect(unlockError(new Error('upgrade'))).toContain('E-Mail mit einem Link')
    expect(unlockError(new Error('wrong'))).toBe('Das hat nicht geklappt. Prüfe dein Passwort oder dein Blatt.')
  })
})
