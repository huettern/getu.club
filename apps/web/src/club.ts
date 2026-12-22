import { ApiError, Feature, Me, MemberRole, Role } from './api'

const LABEL: Record<Role, string> = { coach: 'Leitung', head_coach: 'Hauptleitung', club_admin: 'Vereinsadmin', js_coach: 'J+S-Coach', participant: 'Turner:in' }
const ORDER: Role[] = ['coach', 'head_coach', 'club_admin', 'js_coach', 'participant']
export const roleLabels = (roles: Role[]) => ORDER.filter((r) => roles.includes(r)).map((r) => LABEL[r]).join(', ')

const RANK: Role[] = ['coach', 'head_coach', 'club_admin']
/** The roles below the highest held one, highest first: what «Mehr» offers to act as (ADR 0022). */
export const lowerRoles = (roles: Role[]): MemberRole[] => {
  const top = Math.max(-1, ...roles.map((r) => RANK.indexOf(r)))
  return RANK.slice(0, Math.max(top, 0)).reverse() as MemberRole[]
}

/** Up to two capital letters for a club tile without a logo, e.g. «TV Musterdorf» gives TM. */
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('')

/** Logged in without a club, because the user has several memberships and has not chosen one yet. The club routes would answer 409. */
export const needsClub = (me: Me | undefined) => !!me && !me.club
export const isClubRequired = (e: unknown) => e instanceof ApiError && e.status === 409 && e.code === 'club_required'

export const isClubSuspended = (e: unknown) => e instanceof ApiError && e.status === 409 && e.code === 'club_suspended'
export const isFeatureOff = (e: unknown) => e instanceof ApiError && e.status === 403 && e.code === 'feature_off'
/** Features are switched per club; a platform area without a club has none. */
export const hasFeature = (me: Me, f: Feature) => !!me.club?.features.includes(f)

export const MAX_LOGO = 1024 * 1024
export const LOGO_TYPES = ['image/png', 'image/svg+xml']
/** Returns an empty string when the value is fine, else the German reason. */
export const logoProblem = (f: { type: string; size: number }) =>
  !LOGO_TYPES.includes(f.type) ? 'Das Logo muss eine PNG- oder SVG-Datei sein.' : f.size > MAX_LOGO ? 'Das Logo ist grösser als 1 MB.' : ''

// The logo URL stays the same, so a new upload needs a new query string to get past the browser cache.
let rev = 0
export const bumpLogo = () => void (rev = Date.now())
export const logoUrl = () => '/api/v2/club/logo' + (rev ? `?v=${rev}` : '')
