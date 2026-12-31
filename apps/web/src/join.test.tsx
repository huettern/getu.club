import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, JoinRequest } from './api'
import { scopesOf } from './apiScopes'
import { Join, JoinConfirm, joinOutcome } from './join'
import { approveRequest, JoinLinks } from './JoinAdmin'
import { CopyLink } from './platformUi'

afterEach(() => (vi.unstubAllGlobals(), vi.restoreAllMocks()))

const render = (el: ReactElement, qc = new QueryClient(), path = '/', route = '/') =>
  renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={el} /></Routes></MemoryRouter></QueryClientProvider>)

describe('join pages', () => {
  it('opening the code page sends nothing and asks for both names', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const html = render(<JoinConfirm />, undefined, '/beitreten/t/c', '/beitreten/:token/:code')
    for (const s of ['Vorname', 'Nachname', 'Beitreten']) expect(html).toContain(s)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('shows club, role and approval', () => {
    const qc = new QueryClient()
    qc.setQueryData(['join', 't'], { clubName: 'TV Musterdorf', role: 'head_coach', approval: true, expiresAt: '2027-01-01T00:00:00Z' })
    const html = render(<Join />, qc, '/beitreten/t', '/beitreten/:token')
    for (const s of ['TV Musterdorf', 'Hauptleitung', 'muss dich freigeben', 'type="email"']) expect(html).toContain(s)
  })
  it('the three confirm results', () => {
    expect(joinOutcome({ state: 'joined', inviteUrl: 'https://elsewhere.example/einladung/abc' })).toEqual({ go: '/einladung/abc' })
    expect(joinOutcome({ state: 'joined', inviteUrl: 'https://elsewhere.example/x' })).toBe('login')
    expect(joinOutcome({ state: 'joined' })).toBe('login')
    expect(joinOutcome({ state: 'requested' })).toBe('requested')
  })
})

describe('join administration', () => {
  const request: JoinRequest = { id: 'r', firstName: 'Lea', lastName: 'Muster', email: 'lea@example.ch', role: 'coach', requestedAt: '2027-01-01T00:00:00Z' }
  it('approves, then sends the name again', async () => {
    const calls: unknown[] = []
    vi.spyOn(api, 'approveJoinRequest').mockImplementation(async (id) => (calls.push(id), { personId: 'p' }))
    const patch = vi.spyOn(api, 'patchPerson').mockImplementation(async (id, body) => (calls.push(id, body), {} as never))
    expect(await (await approveRequest(request)).sealed).toBe(true)
    expect(calls).toEqual(['r', 'p', { firstName: 'Lea', lastName: 'Muster' }])
    patch.mockRejectedValue(new Error('no_key'))
    expect(await (await approveRequest(request)).sealed).toBe(false)
    vi.spyOn(api, 'approveJoinRequest').mockRejectedValue(new ApiError(409, 'already_member'))
    await expect(approveRequest(request)).rejects.toBeInstanceOf(ApiError)
  })
  it('counts the approval as done while the sealing waits for the key', async () => {
    vi.spyOn(api, 'approveJoinRequest').mockResolvedValue({ personId: 'p' })
    vi.spyOn(api, 'patchPerson').mockReturnValue(new Promise(() => {}))
    await expect(approveRequest(request)).resolves.toHaveProperty('sealed')
  })
  it('the list has no URL; a new one is in a copy field', () => {
    const qc = new QueryClient()
    qc.setQueryData(['join-links'], [{ id: 'l', role: 'coach', singleUse: true, approval: false, createdAt: '2027-01-01T00:00:00Z', expiresAt: '2027-01-08T00:00:00Z' }])
    const html = render(<JoinLinks mail="ready" />, qc)
    for (const s of ['Einmal', 'Ohne Freigabe', 'value="7"']) expect(html).toContain(s)
    expect(html).not.toContain('/beitreten/')
    expect(render(<CopyLink url="https://example.org/beitreten/abc" label="Beitrittslink" />)).toContain('value="https://example.org/beitreten/abc"')
  })
  it('without mail the sentence replaces the button', () => {
    const html = render(<JoinLinks mail="off" />)
    expect(html).toContain('ist auf diesem Server ausgeschaltet')
    expect(html).not.toContain('Beitrittslink erstellen')
  })
})

it('scopes come from the area choices', () => {
  expect(scopesOf({ people: 'read', js: 'none', attendance: 'write' })).toEqual(['people:read', 'attendance:write'])
  expect(scopesOf({})).toEqual([])
})
