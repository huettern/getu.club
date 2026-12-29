import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { Admin } from './admin'
import { Me } from './api'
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
const OWN = ['optionen', 'benachrichtigungen']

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
    expect(tabs(me)).toEqual(OWN)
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

describe('«Konto» menu', () => {
  it('has only «Hilfe», «Verein wechseln» and «Abmelden» in a club', () => {
    const html = render('/', <AccountMenu me={person(['club_admin'], { platformAdmin: true })} plat={false} switchClub logout={() => {}} close={() => {}} />)
    expect([...html.matchAll(/<(?:a|button)\b[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1].replace(/<svg[\s\S]*?<\/svg>/, '').trim())).toEqual(['Hilfe', 'Verein wechseln', 'Abmelden'])
  })
})
