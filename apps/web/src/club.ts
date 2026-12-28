import type { QueryClient } from '@tanstack/react-query'
import { ACTING_ENDED, ActingEnded, ApiError, Feature, Me, Role } from './api'
import { dropDrafts, hasDrafts } from './drafts'

const LABEL: Record<Role, string> = { coach: 'Leitung', head_coach: 'Hauptleitung', club_admin: 'Vereinsadmin', js_coach: 'J+S-Coach', participant: 'Turner:in' }
const ORDER: Role[] = ['coach', 'head_coach', 'club_admin', 'js_coach', 'participant']
export const roleLabels = (roles: Role[]) => ORDER.filter((r) => roles.includes(r)).map((r) => LABEL[r]).join(', ')

/** One's own names from the opened people list: after the contract release the server sends them empty (ADR 0020). Empty stays when the list lacks the id. */
export const withOwnNames = (me: Me, people: { id: string; name: string }[] = []): Me => {
  const name = (p: { id: string; name: string }) => p.name || (people.find((x) => x.id === p.id)?.name ?? '')
  return { ...me, name: name(me), actingBy: me.actingBy && { ...me.actingBy, name: name(me.actingBy) } }
}

/** Changes when the session starts to act as someone or something else (ADR 0025). */
export const identity = (me?: Me | null) => (me ? `${me.id} ${me.actingRole ?? ''}` : '')
/** Drops every cached answer of the previous identity, whether this tab switched or another one did (two tabs share one session). */
export function watchIdentity(client: QueryClient) {
  let last: Me | undefined
  client.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.query.queryKey[0] !== 'me' || e.action.type !== 'success') return
    const me = e.query.state.data as Me | undefined
    const was = last
    last = me
    if (!was || identity(me) === identity(was)) return
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'env' })
    // A switch of this tab has sent or discarded its drafts before; any left here are lost.
    if (!me || !hasDrafts()) return
    dropDrafts()
    globalThis.dispatchEvent(new CustomEvent<ActingEnded>(ACTING_ENDED, { detail: { me, was, lost: true } }))
  })
}

/** What the notice about a view that changed by itself says; `name` is the person one acted as, `me` the real one once known. */
export type ActingNotice = { name?: string; me?: string; still: boolean; stuck: boolean; lost: boolean }
export const actingNotice = ({ me, lost }: ActingEnded, was: Me | undefined, unsaved: boolean, prev?: ActingNotice): ActingNotice => ({
  name: was?.actingBy ? was.name : prev?.name,
  me: me?.name,
  still: !!(me?.actingBy || me?.actingRole),
  stuck: !me,
  lost: lost || unsaved || !!prev?.lost,
})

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
