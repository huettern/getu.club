import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { AppLinks, Me } from './api'
import { AppTest, platforms } from './AppTest'
import { setKeyState } from './crypto/store'
import { Options } from './Optionen'
import { OptionenShell } from './OptionenShell'
import { AccountMenu } from './shell'

const person = (roles: string[], more: object = {}) => ({ name: 'Kim Muster', roles, club: { features: ['trainingsplan', 'attendance', 'elements'] }, ...more }) as unknown as Me
const render = (path: string, el: ReactElement) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}>{el}</MemoryRouter></QueryClientProvider>,
)
// The same nesting as App.tsx: one shell around «Optionen» and the admin pages.
const shell = (me: Me, path = '/optionen') => render(path,
  <Routes><Route element={<Outlet context={me} />}><Route element={<OptionenShell />}>
    <Route path="/optionen" element={<Options />} />
    <Route path="/admin"><Route path="trainingsplan" element={null} /></Route>
  </Route></Route></Routes>,
)
const tabs = (me: Me) => {
  const nav = shell(me).match(/<nav[\s\S]*?<\/nav>/)![0]
  return [...nav.matchAll(/href="\/([^"]+)"/g)].map((m) => m[1].replace('admin/', ''))
}
describe('«Optionen» nav', () => {
  it('a plain coach gets only «Mein Konto»', () => expect(tabs(person(['coach']))).toEqual(['optionen']))
  it('a head coach gets the club pages without the admin-only ones', () => expect(tabs(person(['head_coach']))).toEqual(['optionen', 'trainingsplan', 'kalender', 'gruppen', 'turnerinnen']))
  it('a club admin gets every club page', () => {
    expect(tabs(person(['club_admin']))).toEqual(['optionen', 'trainingsplan', 'kalender', 'gruppen', 'turnerinnen', 'personen', 'entschaedigung', 'schluessel', 'verein', 'elemente'])
    expect(shell(person(['club_admin']))).toContain('>Name, Logo, Protokoll<')
  })
})

describe('«Mein Konto»', () => {
  it('has the own rows: password, sheet, fingerprint, API keys and notifications', () => {
    const html = shell(person(['coach'], { email: 'kim@example.ch' }))
    expect(html).toContain('kim@example.ch')
    expect(html).toContain('href="/passwort-aendern"')
    expect(html).toContain('Zum Anzeigen entsperren')
    expect(html).toContain('href="/optionen/api-schluessel"')
    expect(html).toContain('id="benachrichtigungen"')
    expect(html).toContain('class="link quiet" href="/konto-loeschen"')
  })
  it('an acting session keeps the page, explained, without password, key or deletion', () => {
    const html = shell(person(['coach'], { actingBy: { name: 'Alex' } }))
    expect(html).toContain('nur Kim selbst')
    expect(html).toContain('Nur Kim kann das ändern')
    for (const gone of ['passwort-aendern', 'konto-loeschen', 'api-schluessel', 'Prüfsumme deines', 'Zum Anzeigen entsperren']) expect(html).not.toContain(gone)
  })
  it('has no API keys while acting with fewer roles', () => expect(shell(person(['head_coach'], { actingRole: 'coach' }))).not.toContain('api-schluessel'))
  it('offers nothing to change in support mode', () => {
    setKeyState({ support: { clubName: 'TV Musterdorf' } as never })
    try {
      const html = shell(person(['club_admin']))
      for (const gone of ['passwort-aendern', 'konto-loeschen', 'api-schluessel', 'id="benachrichtigungen"', 'Zum Anzeigen entsperren', 'href="/admin/schluessel"']) expect(html).not.toContain(gone)
    } finally {
      setKeyState({ support: undefined })
    }
  })
})

describe('«Optionen › App»', () => {
  const none = { androidTestGroupUrl: '', androidTestUrl: '', iosTestUrl: '' }
  const android = { ...none, androidTestGroupUrl: 'https://example.org/group', androidTestUrl: 'https://example.org/play' }
  const ios = { ...none, iosTestUrl: 'https://example.org/flight' }
  const page = (links: AppLinks, qc = new QueryClient()) => {
    if (links) qc.setQueryData(['app-links'], links)
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={['/optionen/app']}><Routes><Route element={<Outlet context={person(['coach'])} />}><Route element={<OptionenShell />}>
        <Route path="/optionen/app" element={<AppTest />} />
      </Route></Route></Routes></MemoryRouter></QueryClientProvider>,
    )
  }
  const shown = (links: AppLinks) => {
    const qc = new QueryClient()
    qc.setQueryData(['app-links'], links)
    return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><Routes><Route element={<Outlet context={person(['coach'])} />}><Route path="*" element={<Options />} /></Route></Routes></MemoryRouter></QueryClientProvider>).includes('href="/optionen/app"')
  }

  it('offers the page only for a complete platform, and Android needs both links', () => {
    expect(shown(none)).toBe(false)
    expect(shown({ ...android, androidTestUrl: '' })).toBe(false)
    expect(shown({ ...android, androidTestGroupUrl: '' })).toBe(false)
    expect(shown(android)).toBe(true)
    expect(shown(ios)).toBe(true)
  })
  it('has its own entry between «Benachrichtigungen» and «Ansicht»', () => {
    const qc = new QueryClient()
    qc.setQueryData(['app-links'], ios)
    const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><Routes><Route element={<Outlet context={person(['coach'], { platformAdmin: true })} />}><Route path="*" element={<Options />} /></Route></Routes></MemoryRouter></QueryClientProvider>)
    expect(html.split('href="/optionen/app"')).toHaveLength(2)
    const at = ['>Benachrichtigungen</h2>', '>App</h2>', '>Ansicht</h2>'].map((h) => html.indexOf(h))
    expect(at[0]).toBeGreaterThan(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
  it('offers nothing in support mode, even with links still cached', () => {
    setKeyState({ support: { clubName: 'TV Musterdorf' } as never })
    try {
      expect(shown(ios)).toBe(false)
    } finally {
      setKeyState({ support: undefined })
    }
  })
  it('says so when the links cannot be loaded', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } })
    qc.getQueryCache().build(qc, { queryKey: ['app-links'] }).setState({ status: 'error', error: new Error() })
    expect(page(undefined as never, qc)).toContain('role="alert" class="error">Die Links konnten nicht geladen werden.')
  })
  it('belongs to «Mein Konto» in the nav', () => expect(page(ios)).toMatch(/class="tab active" aria-current="page" href="\/optionen"/))
  it('says so on a direct visit with nothing set', () => expect(page(none)).toContain('Zurzeit gibt es keinen offenen Test.'))
  it('shows the phone its own platform, else all that are set', () => {
    const both = { ...android, iosTestUrl: ios.iosTestUrl }
    expect(platforms(both, 'Mozilla/5.0 (Linux; Android 14)', 5)).toEqual(['android'])
    expect(platforms(both, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 5)).toEqual(['ios'])
    expect(platforms(both, 'Mozilla/5.0 (Macintosh)', 5)).toEqual(['ios']) // iPadOS
    expect(platforms(both, 'Mozilla/5.0 (Macintosh)', 0)).toEqual(['android', 'ios'])
    expect(platforms(ios, 'Mozilla/5.0 (Linux; Android 14)', 5)).toEqual(['ios'])
    expect(platforms(android, 'Mozilla/5.0 (iPhone)', 5)).toEqual(['android'])
  })
  it('links open in a new tab without a referrer', () => {
    const html = page({ ...android, iosTestUrl: ios.iosTestUrl })
    for (const url of ['https://example.org/group', 'https://example.org/play', 'https://apps.apple.com/app/testflight/id899247664', 'https://example.org/flight'])
      expect(html).toContain(`href="${url}" target="_blank" rel="noreferrer"`)
  })
})

describe('«Konto» menu', () => {
  it('has only «Hilfe», «Verein wechseln» and «Abmelden» in a club', () => {
    const html = render('/', <AccountMenu me={person(['club_admin'], { platformAdmin: true })} plat={false} switchClub logout={() => {}} close={() => {}} />)
    expect([...html.matchAll(/<(?:a|button)\b[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1].replace(/<svg[\s\S]*?<\/svg>/, '').trim())).toEqual(['Hilfe', 'Verein wechseln', 'Abmelden'])
  })
})
