import type { PlatformUser } from './api'

/** Local search over e-mail and club names, as the list has no server search. */
export const usersFilter = (users: PlatformUser[], needle: string) => {
  const n = needle.trim().toLowerCase()
  return n ? users.filter((u) => (u.email ?? '').toLowerCase().includes(n) || u.clubs.some((c) => c.clubName.toLowerCase().includes(n))) : users
}
