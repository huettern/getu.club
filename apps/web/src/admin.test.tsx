import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { Admin } from './admin'
import { Me } from './api'

// The tab links the admin shell shows for a user with these roles.
const tabs = (roles: string[]) => {
  const me = { roles, club: { features: ['trainingsplan', 'attendance', 'elements'] } } as unknown as Me
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/admin/trainingsplan']}>
        {/* The same nesting as main.tsx and App.tsx, because the router resolves relative tab links by it. */}
        <Routes><Route path="*" element={
          <Routes><Route element={<Outlet context={me} />}><Route path="/admin" element={<Admin />}><Route path="trainingsplan" element={null} /></Route></Route></Routes>
        } /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return [...html.matchAll(/href="\/admin\/([^"]+)"/g)].map((m) => m[1])
}

describe('admin tabs', () => {
  it('club admins get the key tab', () => expect(tabs(['club_admin'])).toContain('schluessel'))
  it('head coaches do not', () => expect(tabs(['head_coach'])).not.toContain('schluessel'))
})
