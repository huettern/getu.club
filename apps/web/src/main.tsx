import React from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './tokens.css'
import './app.css'
import { App } from './App'
import { Crashed } from './session'
import { isClubRequired, isClubSuspended, isFeatureOff, watchIdentity } from './club'

// A 409 club_required means the session has no club. Refetching /me makes the shell route to the club selection.
// A 409 club_suspended means the chosen club was suspended in the meantime, so the app goes back to the selection. A 403 feature_off means a stale tab, and /me carries the current features.
const onError = (e: unknown) => {
  if (isClubRequired(e) || isFeatureOff(e)) client.invalidateQueries({ queryKey: ['me'] })
  else if (isClubSuspended(e) && location.pathname !== '/verein') location.assign('/verein')
}
const client: QueryClient = new QueryClient({ queryCache: new QueryCache({ onError }), mutationCache: new MutationCache({ onError }), defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })

watchIdentity(client)
// Another tab may have switched the view. React Query only watches the tab's visibility, not the window focus.
for (const e of ['focus', 'visibilitychange']) addEventListener(e, () => void client.refetchQueries({ queryKey: ['me'], type: 'active' }, { cancelRefetch: false }))

// On the phone, .stack tables show a label per cell (see app.css).
new MutationObserver(() => document.querySelectorAll<HTMLTableElement>('table.stack').forEach((t) => {
  const h = [...t.querySelectorAll('thead th')].map((x) => x.textContent ?? '')
  t.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((c, i) => c.tagName === 'TD' && (c as HTMLTableCellElement).colSpan === 1 && h[i] && c.getAttribute('data-l') !== h[i] && c.setAttribute('data-l', h[i])))
})).observe(document.body, { childList: true, subtree: true })

// A data router, not BrowserRouter, so pages can block navigation with useBlocker.
const router = createBrowserRouter([{ path: '*', element: <App />, errorElement: <Crashed /> }])

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      {/* In a React transition a text field bound to the URL (the element search) would lose its cursor position. */}
      <RouterProvider router={router} useTransitions={false} />
    </QueryClientProvider>
  </React.StrictMode>,
)
