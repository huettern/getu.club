import React from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './tokens.css'
import './app.css'
import { App } from './App'
import { isClubRequired, isClubSuspended, isFeatureOff } from './club'

// A 409 club_required means the session has no club: refetching /me makes the shell route to the selection.
// 409 club_suspended: the chosen club was suspended meanwhile, back to the selection. 403 feature_off: a stale tab, /me carries the current features.
const onError = (e: unknown) => {
  if (isClubRequired(e) || isFeatureOff(e)) client.invalidateQueries({ queryKey: ['me'] })
  else if (isClubSuspended(e) && location.pathname !== '/verein') location.assign('/verein')
}
const client: QueryClient = new QueryClient({ queryCache: new QueryCache({ onError }), mutationCache: new MutationCache({ onError }), defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })

// .stack tables show a label per cell on the phone (see app.css)
new MutationObserver(() => document.querySelectorAll<HTMLTableElement>('table.stack').forEach((t) => {
  const h = [...t.querySelectorAll('thead th')].map((x) => x.textContent ?? '')
  t.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((c, i) => c.tagName === 'TD' && (c as HTMLTableCellElement).colSpan === 1 && h[i] && c.getAttribute('data-l') !== h[i] && c.setAttribute('data-l', h[i])))
})).observe(document.body, { childList: true, subtree: true })

// A data router (not BrowserRouter) so pages can block navigation with useBlocker.
const router = createBrowserRouter([{ path: '*', element: <App /> }])

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
)
