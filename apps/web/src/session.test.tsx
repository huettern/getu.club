import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { NotActing } from './App'
import { ChangePassword } from './changePassword'
import { DeleteAccount } from './deleteAccount'
import { addDraft, dropDrafts, leave } from './drafts'
import { EmailStep } from './email'
import { Register } from './register'
import { NoSession, logout } from './session'
import { useLeaveGuard } from './useLeaveGuard'

afterEach(() => {
  dropDrafts()
  leave.confirmed = false
  vi.unstubAllGlobals()
})

/** Mounts for real, effects and queries included, on just enough of a DOM for react-dom; there is no jsdom here. */
function mount(ui: ReactNode) {
  const text: string[] = []
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, ...(globalThis as { window?: object }).window })
  const doc: any = { nodeType: 9, addEventListener() {} }
  const node = (name: string): any => ({
    nodeType: 1, nodeName: name.toUpperCase(), tagName: name.toUpperCase(), namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, style: {},
    addEventListener() {}, removeEventListener() {}, focus() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, insertBefore() {}, removeChild() {},
    set textContent(v: string) { text.push(v) },
  })
  Object.assign(doc, { createElement: node, createElementNS: (_: string, n: string) => node(n), createTextNode: (v: string) => (text.push(v), { nodeType: 3 }), documentElement: node('html') })
  const root = createRoot(node('div'))
  root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>)
  return { text: () => text.join(' '), unmount: () => root.unmount() }
}
const settle = () => new Promise((r) => setTimeout(r, 200))

const ownPages = [['/passwort-aendern', ChangePassword], ['/konto-loeschen', DeleteAccount], ['/email-hinterlegen', EmailStep]] as const

it.each(ownPages)('%s without a session asks for `me` once and goes to the login', async (path, Page) => {
  const fetch = vi.fn(async (_url: string) => Response.json({ error: { code: 'unauthenticated' } }, { status: 401 }))
  vi.stubGlobal('fetch', fetch)
  const seen = vi.fn()
  const Login = () => (seen(), null)
  const app = mount(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<NotActing />}><Route path={path} element={<Page />} /></Route>
        <Route path="/login" element={<Login />} />
      </Routes>
    </MemoryRouter>,
  )
  await settle()
  app.unmount()
  expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/me'))).toHaveLength(1)
  expect(seen).toHaveBeenCalled()
})

it.each(ownPages)('%s offers the retry when `me` cannot be reached', async (path, Page) => {
  const fetch = vi.fn(async (_url: string) => { throw new TypeError('Failed to fetch') })
  vi.stubGlobal('fetch', fetch)
  const app = mount(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route element={<NotActing />}><Route path={path} element={<Page />} /></Route></Routes>
    </MemoryRouter>,
  )
  await settle()
  app.unmount()
  expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/me'))).toHaveLength(1)
  expect(app.text()).toContain('Nochmals versuchen')
})

it('does not repeat the request of /registrieren without end when it fails', async () => {
  const fetch = vi.fn(async () => { throw new TypeError('Failed to fetch') })
  vi.stubGlobal('fetch', fetch)
  const app = mount(<MemoryRouter><Register /></MemoryRouter>)
  await settle()
  app.unmount()
  // Once by the page, once more by `Shell`, which mounts its own reader of the same answer.
  expect(fetch.mock.calls.length).toBeLessThanOrEqual(2)
})

it('asks before a logout that would lose unsaved work, and the browser does not ask again', async () => {
  const assign = vi.fn()
  const confirm = vi.fn(() => false)
  const fetch = vi.fn(async (): Promise<Response> => { throw new TypeError('Failed to fetch') })
  let unload: (e: { preventDefault: () => void }) => void = () => {}
  vi.stubGlobal('location', { assign })
  vi.stubGlobal('window', { confirm, alert: vi.fn() })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('addEventListener', (type: string, f: typeof unload) => type === 'beforeunload' && (unload = f))
  vi.stubGlobal('removeEventListener', () => {})
  const Form = () => (useLeaveGuard({ dirty: true, summary: '' }), null)
  const app = mount(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Form /> }])} />)
  await settle()
  const asked = () => {
    const preventDefault = vi.fn()
    unload({ preventDefault })
    return preventDefault.mock.calls.length > 0
  }
  await logout() // «Abbrechen»
  expect(confirm).toHaveBeenCalledOnce()
  expect(fetch).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await logout() // The server cannot be reached: the page stays and still guards the text.
  expect(assign).not.toHaveBeenCalled()
  expect(asked()).toBe(true)
  fetch.mockImplementation(async () => new Response(null, { status: 204 }))
  await logout()
  expect(assign).toHaveBeenCalledWith('/login')
  expect(asked()).toBe(false)
  app.unmount()
})

it('logs out without a question when nothing is unsaved', async () => {
  const assign = vi.fn()
  const confirm = vi.fn()
  vi.stubGlobal('location', { assign })
  vi.stubGlobal('window', { confirm })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
  addDraft({})()
  await logout()
  expect(confirm).not.toHaveBeenCalled()
  expect(assign).toHaveBeenCalledWith('/login')
})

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
