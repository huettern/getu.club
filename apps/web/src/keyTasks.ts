import type { Person, RosterTodo } from './api'
import { crkIncomplete, type ClubCtx } from './crypto/flow'
import type { Member } from './crypto/roster'

export type KeyTask =
  | { kind: 'setup' | 'renew' | 'sheet' | 'wrap' | 'admins' }
  | { kind: 'todo'; todo: RosterTodo }
  | { kind: 'rotate'; scopes: number[] }
  | { kind: 'reseal'; remaining: number; blocked: boolean }

/**
 * What waits for a club admin on «Schlüssel», most urgent first: the page, its badge and the line in `KeyBar` count the same list.
 * `clubOpen`: this tab holds every current key, which a new club sheet needs. `remaining`: what is left to encrypt, undefined while unknown.
 */
export function keyTasks(club: ClubCtx & { clubOpen: boolean }, remaining?: number): KeyTask[] {
  const { roster, keys, todo, readOnly, clubOpen } = club
  if (!roster.head) return [{ kind: 'setup' }]
  const tasks: KeyTask[] = []
  if (readOnly.length) tasks.push({ kind: 'renew' })
  // A sheet without `crk_s` (ADR 0028) opens the keys but can release nobody.
  if (roster.crk && !roster.crkS && clubOpen) tasks.push({ kind: 'sheet' })
  tasks.push(...todo.map((t) => ({ kind: 'todo' as const, todo: t })))
  const scopes = keys.scopes.filter((s) => s.rotate).map((s) => s.scope)
  // New keys go to everyone in the member list, so the list is settled first.
  if (scopes.length && !todo.length) tasks.push({ kind: 'rotate', scopes })
  if (crkIncomplete(club)) tasks.push({ kind: 'wrap' })
  const oneAdmin = keys.keyedAdmins < 2
  if (oneAdmin) tasks.push({ kind: 'admins' })
  if (remaining) tasks.push({ kind: 'reseal', remaining, blocked: oneAdmin })
  return tasks
}

export type HolderState = 'Freigegeben' | 'Wartet' | 'Noch kein Schlüssel' | 'Noch nie angemeldet'
export type KeyHolder = { key: string; accountId?: string | null; name: string; roles: Person['roles']; state: HolderState; sPk?: string }

/**
 * The rows of «Wer hat einen Schlüssel?». Name and role come from the people list, key and state only from the verified member list and what waits, never from the server's word about a person.
 * A key in the member list that no person carries stays visible as «Unbekannt».
 */
export function keyHolders(people: Person[], members: Map<string, Member>, todo: RosterTodo[]): KeyHolder[] {
  const held = (id?: string | null) => {
    const m = id ? members.get(id) : undefined
    return m && !m.removed ? m : undefined
  }
  const waits = (id?: string | null) => todo.some((t) => t.accountId === id && (t.action === 'add' || t.action === 'key'))
  const rows: KeyHolder[] = people
    .filter((p) => p.roles.some((r) => r !== 'participant') || held(p.accountId))
    .map((p) => ({ key: p.id, accountId: p.accountId, name: p.name, roles: p.roles, sPk: held(p.accountId)?.sPk, state: waits(p.accountId) ? 'Wartet' : held(p.accountId) ? 'Freigegeben' : p.accountId && p.lastLoginAt ? 'Noch kein Schlüssel' : 'Noch nie angemeldet' }))
  const known = new Set(people.map((p) => p.accountId))
  for (const [id, m] of members) if (!m.removed && !known.has(id)) rows.push({ key: id, accountId: id, name: 'Unbekannt', roles: m.roles as Person['roles'], sPk: m.sPk, state: waits(id) ? 'Wartet' : 'Freigegeben' })
  return rows
}
