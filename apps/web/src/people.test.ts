import { describe, expect, it } from 'vitest'
import { FUNCTION_LABEL, inviteLine, loginState, lockMinutes, rolesFor, rolesOf, uiRole } from './people'

describe('people helpers', () => {
  it('maps the select to roles and back', () => {
    for (const r of ['coach', 'head_coach', 'club_admin'] as const) expect(uiRole(rolesOf(r))).toBe(r)
    expect(rolesOf('head_coach')).toEqual(['coach', 'head_coach'])
    expect(uiRole(['head_coach'])).toBe('head_coach')
    expect(uiRole(['participant'])).toBe('coach')
  })
  it('keeps the flags next to the role and ignores J+S-Coach for the role', () => {
    expect(rolesFor('coach', { gymnast: false, js: true })).toEqual(['coach', 'js_coach'])
    expect(rolesFor('club_admin', { gymnast: true, js: true })).toEqual(['coach', 'head_coach', 'club_admin', 'participant', 'js_coach'])
    expect(rolesFor('head_coach', { gymnast: false, js: false })).toEqual(['coach', 'head_coach'])
    expect(uiRole(['coach', 'js_coach'])).toBe('coach')
    expect(FUNCTION_LABEL).toEqual({ leiter: 'Leitung', hilfsleiter: 'Hilfsleitung' })
  })
  it('derives the login state, falling back to hasLogin', () => {
    expect(loginState({ loginState: 'locked', hasLogin: true })).toBe('locked')
    expect(loginState({ hasLogin: true })).toBe('active')
    expect(loginState({ hasLogin: false })).toBe('none')
  })
  it('rounds lock minutes up', () => {
    expect(lockMinutes(1)).toBe(1)
    expect(lockMinutes(61)).toBe(2)
    expect(lockMinutes(900)).toBe(15)
  })
})

describe('inviteLine', () => {
  const f = (s: string) => `<${s}>`
  it('joins only the known parts', () => {
    expect(inviteLine({ to: 'a@b.ch', at: 'T1' }, 'T2', f)).toBe('Gesendet an a@b.ch am <T1> · Link gültig bis <T2>')
    expect(inviteLine(undefined, 'T2', f)).toBe('Link gültig bis <T2>')
    expect(inviteLine(undefined, null, f)).toBe('')
  })
})
