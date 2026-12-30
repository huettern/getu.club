import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { openShot, PlatformSystem } from './PlatformSystem'
import { loadSodium, unhex } from './crypto/keys'

const settings = { backupEnabled: true, backupTime: '02:00', backupKeepDays: 14, sessionDays: 30, maxFailedLogins: 5, lockMinutes: 15, passwordMinLength: 10, inviteDays: 7, webmasterEmail: '', resetMinutes: 60, passwordResetEnabled: true, privacyUrl: '', privacyVersion: null, clubTermsVersion: null, registrationEnabled: false, androidTestGroupUrl: '', androidTestUrl: '', iosTestUrl: '' }

const html = (tab: string, feedback?: object[], patch?: object) => {
  const qc = new QueryClient()
  if (feedback) qc.setQueryData(['platform', 'feedback', {}], feedback)
  qc.setQueryData(['platform', 'settings'], { ...settings, ...patch })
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

describe('registration card', () => {
  it('says what is missing while a version is not set, and warns about the privacy gate', () => {
    const out = html('sicherheit')
    expect(out).toContain('fehlt noch: die Version der Datenschutzvereinbarung, die Version der Vereinsverträge.')
    expect(out).toContain('beim nächsten Zugriff annehmen')
    expect(out).toContain('Neue Vereine können sich registrieren')
  })
  it('says nothing once both versions are saved', () => expect(html('sicherheit', undefined, { privacyVersion: '1.0', clubTermsVersion: '1.0' })).not.toContain('fehlt noch'))
})

describe('platform feedback', () => {
  it('shows plaintext rows and locks sealed ones without the key', () => {
    const row = { at: '2026-03-01T10:00:00Z', clubName: 'TV Musterdorf', person: null, kind: 'bug', page: null, status: 'new', hasScreenshot: false }
    const out = html('feedback', [{ ...row, id: '1', text: 'Offene Nachricht', textSealed: null }, { ...row, id: '2', text: '', textSealed: 'AQ' }])
    expect(out).toContain('Offene Nachricht')
    expect(out).toContain('Gesperrt')
    expect(out).not.toContain('Bildschirmfoto ansehen')
    expect(html('feedback', [{ ...row, id: '3', clubId: 'c', text: 'x', hasScreenshot: true }])).toContain('Bildschirmfoto ansehen')
  })

  it('shows a plain screenshot as is and asks for the key for a sealed one', async () => {
    const png = new Blob(['x'], { type: 'image/png' })
    expect(await openShot(png, null)).toBe(png)
    expect(await openShot(new Blob(['x'], { type: 'application/octet-stream' }), null)).toBeNull()
  })

  it('opens a sealed screenshot with the feedback key', async () => {
    await loadSodium()
    const c = JSON.parse(readFileSync(new URL('../../../crypto/vectors/v1/support.json', import.meta.url), 'utf8')).feedback[1]
    const img = await openShot(new Blob([unhex(c.sealed) as BlobPart], { type: 'application/octet-stream' }), unhex(c.feedback_x_sk))
    expect(Buffer.from(await img!.arrayBuffer()).toString('hex')).toBe(c.plaintext)
  })
})
