import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { ClubKeys, Me } from './api'
import { GradeCell } from './contestUi'
import { setKeyState } from './crypto/store'
import { Wettkaempfe } from './Wettkaempfe'
import { WettkampfForm } from './WettkampfForm'

const me = { id: 'm', name: 'Lea Muster', roles: ['head_coach'], club: { features: ['contests'] } } as unknown as Me
const render = (el: JSX.Element, seed: (qc: QueryClient) => void) => {
  const qc = new QueryClient()
  seed(qc)
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}><RouterProvider router={createMemoryRouter([{ element: <Outlet context={me} />, children: [{ path: '*', element: el }] }])} /></QueryClientProvider>,
  )
}
const keys = (scopes: number[], keyedAdmins: number): ClubKeys => ({ scopes: scopes.map((scope) => ({ scope, epoch: 1, rotate: false })), wraps: [], keyedAdmins })

describe('Wettkämpfe page', () => {
  it('says so when the club has no keys, instead of listing or failing with a 409', () => {
    const html = render(<Wettkaempfe />, (qc) => qc.setQueryData(['contest-keys'], keys([], 0)))
    expect(html).toContain('Der Verein hat die Schlüssel noch nicht eingerichtet')
    expect(html).not.toContain('Geplant')
  })
  it('asks for a second keyed admin before people data can be stored', () => {
    const html = render(<Wettkaempfe />, (qc) => qc.setQueryData(['contest-keys'], keys([1, 2], 1)))
    expect(html).toContain('mindestens zwei Admins mit Schlüssel')
  })
})

describe('grade cell', () => {
  const entry = { id: 'e', personId: 'p', category: 'K3', disciplines: ['RE'], scores: [{ id: 's', discipline: 'RE', value: 935, updatedAt: '' }] }
  const cell = (readOnly: boolean) => renderToStaticMarkup(<GradeCell entry={entry} discipline="RE" pos="0:0" label="Nadja, Reck" save={async () => null} onEnter={() => {}} readOnly={readOnly} />)
  it('shows the stored grade with two decimals, as input or as text', () => {
    expect(cell(false)).toContain('value="9.35"')
    expect(cell(true)).toContain('9.35')
    expect(cell(true)).not.toContain('<input')
  })
})


describe('Wettkampf anlegen', () => {
  it('with participants but no group added yet asks for a group, not for participants', () => {
    setKeyState({ fields: {} as never })
    const html = render(<WettkampfForm />, (qc) => {
      qc.setQueryData(['contest-keys'], keys([1, 2], 2))
      qc.setQueryData(['participants'], [{ id: 'p1', name: 'Nadja H.', roles: ['participant'], groupIds: ['g1'], archived: false }])
      qc.setQueryData(['groups'], [{ id: 'g1', name: 'Ti 1' }])
      qc.setQueryData(['contests', 'all'], [])
    })
    expect(html).not.toContain('Es gibt noch keine Turner:innen')
    expect(html).toContain('Füge die Gruppen hinzu')
    expect(html).toContain('Weitere Gruppe hinzufügen')
  })
})
