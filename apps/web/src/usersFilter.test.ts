import { expect, test } from 'vitest'
import type { PlatformUser } from './api'
import { usersFilter } from './usersFilter'

const u = (email: string | null, ...clubs: string[]): PlatformUser => ({ accountId: email ?? 'x', email, platformAdmin: false, login: 'active', clubs: clubs.map((clubName) => ({ clubId: clubName, clubName, personId: 'p', role: 'coach' })) })

test('filters by e-mail or club name, keeps accounts without a club when nothing is typed', () => {
  const all = [u('lea@example.org', 'TV Beispiel'), u(null), u('max@example.org', 'STV Muster')]
  expect(usersFilter(all, '  ')).toHaveLength(3)
  expect(usersFilter(all, 'LEA').map((x) => x.email)).toEqual(['lea@example.org'])
  expect(usersFilter(all, 'muster').map((x) => x.email)).toEqual(['max@example.org'])
})
