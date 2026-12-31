import type { PlatformUser } from './api'

export const USER_FILTERS = {
  all: { label: 'Alle', keep: () => true },
  admin: { label: 'Plattform-Admins', keep: (u: PlatformUser) => u.platformAdmin },
  never: { label: 'Nie angemeldet', keep: (u: PlatformUser) => u.login === 'never' },
  noclub: { label: 'Ohne Verein', keep: (u: PlatformUser) => u.clubs.length === 0 },
}
export type UserFilter = keyof typeof USER_FILTERS

/** Filters and searches e-mail addresses and club names locally, because each request for the list writes a platform log line. */
export const usersFilter = (users: PlatformUser[], needle: string, filter: UserFilter = 'all') => {
  const n = needle.trim().toLowerCase()
  const kept = users.filter(USER_FILTERS[filter].keep)
  return n ? kept.filter((u) => (u.email ?? '').toLowerCase().includes(n) || u.clubs.some((c) => c.clubName.toLowerCase().includes(n))) : kept
}
