import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { Admin } from './admin'
import { AppLinks, Me } from './api'
import { AppTest, platforms } from './AppTest'
import { setKeyState } from './crypto/store'
import { Options } from './Optionen'
import { AccountMenu } from './shell'

const person = (roles: string[], more: object = {}) => ({ name: 'Kim Muster', roles, club: { features: ['trainingsplan', 'attendance', 'elements'] }, ...more }) as unknown as Me
const render = (path: string, el: ReactElement) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}>{el}</MemoryRouter></QueryClientProvider>,
)
// The same nesting as App.tsx: one shell around «Optionen», «Benachrichtigungen» and the admin pages.
const shell = (me: Me, path = '/optionen') => render(path,
  <Routes><Route element={<Outlet context={me} />}><Route element={<Admin />}>
    <Route path="/optionen" element={<Options />} />
    <Route path="/admin"><Route path="trainingsplan" element={null} /></Route>
  </Route></Route></Routes>,
)
const tabs = (me: Me) => {
  const nav = shell(me).match(/<nav[\s\S]*?<\/nav>/)![0]
  return [...nav.matchAll(/href="\/([^"]+)"/g)].map((m) => m[1].replace('admin/', ''))
}
const OWN = ['optionen', 'benachrichtigungen', 'optionen/api-schluessel']

describe('«Optionen» tabs', () => {
  it('a plain coach gets the own tabs and no admin section', () => {
    expect(tabs(person(['coach']))).toEqual(OWN)
    expect(shell(person(['coach']))).not.toContain('>Admin<')
  })
  it('a head coach gets the admin tabs without the admin-only ones', () => expect(tabs(person(['head_coach']))).toEqual([...OWN, 'trainingsplan', 'kalender', 'gruppen', 'turnerinnen']))
  it('a club admin gets every admin tab', () => {
    expect(tabs(person(['club_admin']))).toEqual([...OWN, 'trainingsplan', 'kalender', 'gruppen', 'turnerinnen', 'personen', 'entschaedigung', 'verein', 'schluessel', 'elemente'])
    expect(shell(person(['club_admin']))).toContain('>Admin<')
  })
  it('an acting session keeps the page, explained, without password or deletion', () => {
    const me = person(['coach'], { actingBy: { name: 'Alex' } })
    expect(tabs(me)).toEqual(['optionen', 'benachrichtigungen'])
    expect(tabs(person(['head_coach'], { actingRole: 'coach' }))).not.toContain('optionen/api-schluessel')
    const html = shell(me)
    expect(html).toContain('nur Kim selbst')
    expect(html).not.toContain('passwort-aendern')
    expect(html).not.toContain('konto-loeschen')
  })
  it('oneself has password and a quiet deletion link', () => {
    const html = shell(person(['coach']))
    expect(html).toContain('href="/passwort-aendern"')
    expect(html).toContain('class="link quiet" href="/konto-loeschen"')
  })
})

describe('«Optionen › App»', () => {
  const none = { androidTestGroupUrl: '', androidTestUrl: '', iosTestUrl: '' }
  const android = { ...none, androidTestGroupUrl: 'https://example.org/group', androidTestUrl: 'https://example.org/play' }
  const ios = { ...none, iosTestUrl: 'https://example.org/flight' }
  const page = (links: AppLinks, qc = new QueryClient()) => {
    if (links) qc.setQueryData(['app-links'], links)
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={['/optionen/app']}><Routes><Route element={<Outlet context={person(['coach'])} />}><Route element={<Admin />}>
        <Route path="/optionen/app" element={<AppTest />} />
      </Route></Route></Routes></MemoryRouter></QueryClientProvider>,
    )
  }
  const tab = (links: AppLinks) => page(links).includes('href="/optionen/app"')

  it('shows the tab only for a complete platform, and Android needs both links', () => {
    expect(tab(none)).toBe(false)
    expect(tab({ ...android, androidTestUrl: '' })).toBe(false)
    expect(tab({ ...android, androidTestGroupUrl: '' })).toBe(false)
    expect(tab(android)).toBe(true)
    expect(tab(ios)).toBe(true)
  })
  it('hides the tab in support mode, even with links still cached', () => {
    setKeyState({ support: { clubName: 'TV Musterdorf' } as never })
    try {
      expect(tab(ios)).toBe(false)
    } finally {
      setKeyState({ support: undefined })
    }
  })
  it('says so when the links cannot be loaded', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } })
    qc.getQueryCache().build(qc, { queryKey: ['app-links'] }).setState({ status: 'error', error: new Error() })
    expect(page(undefined as never, qc)).toContain('role="alert" class="error">Die Links konnten nicht geladen werden.')
  })
  it('is not also «Allgemein»', () => expect(page(ios)).toMatch(/class="tab" href="\/optionen"/))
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
