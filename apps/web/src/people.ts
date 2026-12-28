import type { CoachFunction, Person, Role } from './api'

export type UiRole = 'coach' | 'head_coach' | 'club_admin'
export const ROLE_LABEL: Record<UiRole, string> = { coach: 'Leitung', head_coach: 'Hauptleitung', club_admin: 'Admin' }
const ROLES: Record<UiRole, Role[]> = { coach: ['coach'], head_coach: ['coach', 'head_coach'], club_admin: ['coach', 'head_coach', 'club_admin'] }

export const rolesOf = (r: UiRole): Role[] => ROLES[r]
/** The roles to save for a UiRole. PATCH replaces all roles, so the flags next to it (Turner:in, J+S (Jugend und Sport) coach) are kept or set explicitly. */
export const rolesFor = (r: UiRole, flags: { gymnast: boolean; js: boolean }): Role[] => [...ROLES[r], ...(flags.gymnast ? (['participant'] as const) : []), ...(flags.js ? (['js_coach'] as const) : [])]
export const FUNCTION_LABEL: Record<CoachFunction, string> = { leiter: 'Leitung', hilfsleiter: 'Hilfsleitung' }
/** The highest role wins. Anything without head_coach or admin is a plain Leiter (leader). */
export const uiRole = (roles: Role[]): UiRole => (roles.includes('club_admin') ? 'club_admin' : roles.includes('head_coach') ? 'head_coach' : 'coach')

export const LOGIN_LABEL = { active: 'Aktiv', invited: 'Eingeladen', none: 'Kein Login', locked: 'Gesperrt' } as const
export const loginState = (p: Pick<Person, 'loginState' | 'hasLogin'>) => p.loginState ?? (p.hasLogin ? 'active' : 'none')

/** Minutes to show for a lockout, never below 1. */
export const lockMinutes = (retryAfterSeconds: number) => Math.max(1, Math.ceil(retryAfterSeconds / 60))

/** Status line of the invite block, with only the parts that are known. `sent` exists only right after a send in this view. */
export const inviteLine = (sent: { to: string; at: string } | undefined, expiry: string | null | undefined, fmt: (iso: string) => string) =>
  [sent && `Gesendet an ${sent.to} am ${fmt(sent.at)}`, expiry && `Link gültig bis ${fmt(expiry)}`].filter(Boolean).join(' · ')

/** A migrated person can have no last name. The hint «Nachname fehlt» (last name missing) shows until it is edited. */
export const noLast = (p: { lastName?: string }) => p.lastName === ''

/** Name part of an edit body. A PATCH cannot clear the last name, so an empty one is left out. */
export const nameBody = (first: string, last: string) => ({ firstName: first.trim(), ...(last.trim() ? { lastName: last.trim() } : {}) })

/** `create` only the first time: `made` keeps the id, and a retry `update`s that record. */
export async function createOnce<T extends { id: string }>(made: { current?: string }, create: () => Promise<T>, update: (id: string) => Promise<T>) {
  if (made.current) return update(made.current)
  const r = await create()
  made.current = r.id
  return r
}
