import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { Me } from './api'
import { ActingBar } from './ActingBar'

const html = (me: Partial<Me>) => {
  const qc = new QueryClient()
  qc.setQueryData(['acting-options'], { roles: [], people: [{ id: 'lea', name: 'Lea Brunner', roles: ['coach'], groupIds: ['g'] }] })
  qc.setQueryData(['people'], [])
  qc.setQueryData(['groups'], [{ id: 'g', name: 'Ti 2' }])
  return renderToStaticMarkup(<QueryClientProvider client={qc}><ActingBar me={{ id: 'lea', name: 'Lea Brunner', roles: ['coach'], ...me } as Me} onSwitch={() => {}} onEnd={() => {}} /></QueryClientProvider>)
}

describe('acting bar', () => {
  it('names the person, their role and group, and both persons of the log', () => {
    const h = html({ actingBy: { id: 'nora', name: 'Nora Keller' } })
    expect(h).toContain('Du handelst als <strong>Lea Brunner</strong>')
    expect(h).toContain('Leitung, Ti 2. Im Protokoll steht «Nora Keller als Lea Brunner».')
    expect(h).toContain('>LB<')
    expect(h).toContain('Wechseln')
    expect(h).toContain('Beenden')
  })
  it('names the role', () => expect(html({ name: 'Nora Keller', actingRole: 'js_coach' })).toContain('Du handelst als <strong>J+S-Coach</strong>'))
  it('is absent otherwise', () => expect(html({})).toBe(''))
})
