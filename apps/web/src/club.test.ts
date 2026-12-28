import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { ApiError, Me } from './api'
import { initials, isClubRequired, logoProblem, needsClub, roleLabels, watchIdentity, withOwnNames } from './club'

describe('club', () => {
  it('labels roles in a fixed order', () => {
    expect(roleLabels(['club_admin', 'coach', 'head_coach'])).toBe('Leitung, Hauptleitung, Vereinsadmin')
    expect(roleLabels(['participant'])).toBe('Turner:in')
    expect(roleLabels(['js_coach', 'coach', 'club_admin'])).toBe('Leitung, Vereinsadmin, J+S-Coach')
  })
  it('makes initials', () => {
    expect(initials('TV Musterdorf')).toBe('TM')
    expect(initials('Beispielberg')).toBe('B')
  })
  it('sends to the selection when no club is chosen', () => {
    expect(needsClub(undefined)).toBe(false)
    expect(needsClub({ club: null } as Me)).toBe(true)
    expect(needsClub({ club: { id: 'x' } } as Me)).toBe(false)
    expect(isClubRequired(new ApiError(409, 'club_required'))).toBe(true)
    expect(isClubRequired(new ApiError(409, 'last_admin'))).toBe(false)
  })
  it('checks the logo file', () => {
    expect(logoProblem({ type: 'image/png', size: 1000 })).toBe('')
    expect(logoProblem({ type: 'image/gif', size: 1000 })).not.toBe('')
    expect(logoProblem({ type: 'image/svg+xml', size: 1024 * 1024 + 1 })).not.toBe('')
  })
  it('drops the cached answers when the identity changes, not when `me` is only read again', () => {
    const qc = new QueryClient()
    watchIdentity(qc)
    const set = (me: Partial<Me>) => (qc.setQueryData(['me'], me), qc.getQueryData(['people']))
    qc.setQueryData(['me'], { id: 'nora', actingRole: null })
    qc.setQueryData(['people'], ['Nora'])
    expect(set({ id: 'nora', actingRole: null, name: 'Nora K.' })).toEqual(['Nora'])
    expect(set({ id: 'nora', actingRole: 'coach' })).toBeUndefined()
    qc.setQueryData(['people'], ['Nora'])
    expect(set({ id: 'lea' })).toBeUndefined()
  })
})

describe('own names', () => {
  it('come from the people list while the server sends them empty', () => {
    const people = [{ id: 'lea', name: 'Lea' }, { id: 'nora', name: 'Nora' }]
    const me = { id: 'lea', name: '', actingBy: { id: 'nora', name: '' } } as Me
    expect(withOwnNames(me, people)).toMatchObject({ name: 'Lea', actingBy: { name: 'Nora' } })
    expect(withOwnNames({ ...me, actingBy: null }, [])).toMatchObject({ name: '', actingBy: null })
    expect(withOwnNames({ id: 'lea', name: 'Lea Brunner' } as Me, people).name).toBe('Lea Brunner')
  })
})
