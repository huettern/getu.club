import { describe, expect, it } from 'vitest'
import { ApiError, Me } from './api'
import { initials, isClubRequired, logoProblem, needsClub, lowerRoles, roleLabels } from './club'

describe('club', () => {
  it('labels roles in a fixed order', () => {
    expect(roleLabels(['club_admin', 'coach', 'head_coach'])).toBe('Leitung, Hauptleitung, Vereinsadmin')
    expect(roleLabels(['participant'])).toBe('Turner:in')
    expect(roleLabels(['js_coach', 'coach', 'club_admin'])).toBe('Leitung, Vereinsadmin, J+S-Coach')
  })
  it('offers the roles below the highest held one', () => {
    expect(lowerRoles(['coach', 'club_admin'])).toEqual(['head_coach', 'coach'])
    expect(lowerRoles(['head_coach'])).toEqual(['coach'])
    expect(lowerRoles(['coach', 'js_coach'])).toEqual([])
    expect(lowerRoles(['participant'])).toEqual([])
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
})
