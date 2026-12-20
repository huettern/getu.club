import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { PlatformSystem } from './PlatformSystem'

const settings = { backupEnabled: true, backupTime: '02:00', backupKeepDays: 14, sessionDays: 30, maxFailedLogins: 5, lockMinutes: 15, passwordMinLength: 10, inviteDays: 7, webmasterEmail: '', resetMinutes: 60, passwordResetEnabled: true, privacyUrl: '' }

const html = (tab: string) => {
  const qc = new QueryClient()
  qc.setQueryData(['platform', 'settings'], settings)
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/plattform/system/${tab}`]}>
        <Routes><Route path="/plattform/system/:tab" element={<PlatformSystem />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('platform system settings cards', () => {
  it('keep all three forms mounted and hide the inactive ones, so edits survive a tab switch', () => {
    const out = html('sicherheit')
    for (const name of ['backupTime', 'sessionDays', 'webmasterEmail']) expect(out).toContain(`name="${name}"`)
    expect(out).toMatch(/<form class="card" hidden=""><h2>Datensicherung/)
    expect(out).toMatch(/<form class="card"><h2>Anmelden und Sicherheit/)
    expect(out).toMatch(/<form class="card" hidden=""><h2>E-Mail-Versand/)
  })
})
