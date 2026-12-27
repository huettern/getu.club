import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Me } from './api'
import { useSwitchView } from './ActingSwitch'
import { NotActing } from './App'
import { actingNotice, watchIdentity } from './club'
import { settleKeys } from './crypto/flow'
import { resetKeys, setKeyState } from './crypto/store'
import { addDraft, dropDrafts, hasDrafts } from './drafts'

const nora = { id: 'nora', name: 'Nora Keller', roles: ['club_admin'] } as Me
const lea = { id: 'lea', name: 'Lea Brunner', roles: ['coach'], actingBy: { id: 'nora', name: 'Nora Keller' } } as Me

afterEach(() => {
  dropDrafts()
  resetKeys()
  vi.unstubAllGlobals()
})

describe('unsaved work when the view changes by itself', () => {
  it('counts in the notice after `acting_ended` on a read', () => {
    expect(actingNotice({ me: nora, lost: false }, lea, true)).toEqual({ name: 'Lea Brunner', me: 'Nora Keller', still: false, stuck: false, lost: true })
    expect(actingNotice({ me: nora, lost: false }, lea, false).lost).toBe(false)
  })
  it('is reported when another tab switched', () => {
    const seen = vi.fn()
    vi.stubGlobal('dispatchEvent', seen)
    const qc = new QueryClient()
    watchIdentity(qc)
    qc.setQueryData(['me'], lea)
    const drop = vi.fn()
    addDraft({ drop })
    qc.setQueryData(['me'], nora)
    expect(drop).toHaveBeenCalled()
    expect(hasDrafts()).toBe(false)
    expect(seen.mock.calls[0][0].detail).toEqual({ me: nora, was: lea, lost: true })
  })
})

it('sets up no key while acting as a person', async () => {
  const f = vi.fn()
  vi.stubGlobal('fetch', f)
  setKeyState({ pending: {} as never })
  await settleKeys({ ...lea, accountId: 'a' })
  expect(f).not.toHaveBeenCalled()
})

it('closes the pages of one’s own account while acting as a person', () => {
  const page = (me: Me) => {
    const qc = new QueryClient()
    qc.setQueryData(['me'], me)
    // A static render follows no redirect: the page is simply not there.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={['/x']}><Routes><Route element={<NotActing />}><Route path="/x" element={<p>Blatt</p>} /></Route></Routes></MemoryRouter></QueryClientProvider>,
    )
  }
  expect(page(nora)).toContain('Blatt')
  expect(page(lea)).toBe('')
})

describe('typed grades before a switch', () => {
  const run = async (saved: boolean) => {
    const f = vi.fn(async () => new Response(JSON.stringify(nora), { status: 200 }))
    vi.stubGlobal('fetch', f)
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    const qc = new QueryClient()
    new QueryObserver(qc, { queryKey: ['me'], enabled: false })
    const order: string[] = []
    addDraft({ flush: async () => (order.push(`flush ${f.mock.calls.length}`), saved) })
    const fail = vi.fn()
    let go!: ReturnType<typeof useSwitchView>
    const Probe = () => ((go = useSwitchView(lea, fail)), null)
    renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><Probe /></MemoryRouter></QueryClientProvider>)
    go(null)
    await vi.waitFor(() => expect(fail).toHaveBeenCalled())
    return { f, fail, order }
  }
  it('sends them first', async () => {
    const { f, order } = await run(true)
    expect(order).toEqual(['flush 0'])
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('stops when one does not save, and keeps the draft', async () => {
    const { f, fail } = await run(false)
    expect(fail).toHaveBeenCalledWith('Eine Note ist nicht gespeichert.')
    expect(f).not.toHaveBeenCalled()
    expect(hasDrafts()).toBe(true)
  })
})
