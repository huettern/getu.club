import type { PlatformUser } from './api'

/** Searches e-mail addresses and club names locally, because the list has no server search. */
export const usersFilter = (users: PlatformUser[], needle: string) => {
  const n = needle.trim().toLowerCase()
  return n ? users.filter((u) => (u.email ?? '').toLowerCase().includes(n) || u.clubs.some((c) => c.clubName.toLowerCase().includes(n))) : users
}
