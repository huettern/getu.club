import { describe, expect, it } from 'vitest'
import type { Person, RosterTodo } from './api'
import type { ClubCtx } from './crypto/flow'
import { keyHolders, keyTasks } from './keyTasks'

type Over = { head?: boolean; crk?: string | null; crkS?: string | null; todo?: Partial<RosterTodo>[]; rotate?: boolean; readOnly?: number[]; admins?: number; wraps?: object[]; clubOpen?: boolean }
const club = ({ head = true, crk = 'c', crkS = 's', todo = [], rotate = false, readOnly = [], admins = 2, wraps = [], clubOpen = true }: Over = {}) => ({
  roster: { head: head ? { seq: 1, hash: 'h' } : null, members: new Map(), crk, crkS },
  keys: { scopes: [{ scope: 1, epoch: 1, rotate }], wraps, keyedAdmins: admins },
  todo, readOnly, clubOpen,
}) as unknown as ClubCtx & { clubOpen: boolean }
const kinds = (o?: Over, remaining?: number) => keyTasks(club(o), remaining).map((t) => t.kind)

describe('tasks on «Schlüssel»', () => {
  it('has none for a club in order', () => expect(kinds({}, 0)).toEqual([]))
  it('asks only for the setup while the club has no keys', () => expect(kinds({ head: false, admins: 0 }, 5)).toEqual(['setup']))
  it('keeps the order of urgency', () => {
    const wraps = [{ accountId: 'a', scope: 1, epoch: 1 }]
    expect(kinds({ readOnly: [1], crkS: null, todo: [{ action: 'add' }, { action: 'remove' }], wraps, admins: 1 }, 3)).toEqual(['renew', 'sheet', 'todo', 'todo', 'wrap', 'admins', 'reseal'])
  })
  it('offers new keys only once nothing waits for release', () => {
    expect(kinds({ rotate: true })).toEqual(['rotate'])
    expect(kinds({ rotate: true, todo: [{ action: 'add' }] })).toEqual(['todo'])
  })
  it('asks for a new club sheet only with every key open', () => expect(kinds({ crkS: null, clubOpen: false })).toEqual([]))
  it('blocks encrypting while only one admin has a key', () => {
    expect(keyTasks(club({ admins: 1 }), 4)).toContainEqual({ kind: 'reseal', remaining: 4, blocked: true })
    expect(keyTasks(club(), 4)).toEqual([{ kind: 'reseal', remaining: 4, blocked: false }])
  })
})

describe('«Wer hat einen Schlüssel?»', () => {
  const person = (id: string, more: object = {}) => ({ id, name: id, roles: ['coach'], accountId: id, lastLoginAt: '2026-01-01', ...more }) as unknown as Person
  const member = (removed = false) => ({ roles: ['coach'], xPk: 'x', sPk: 's-pk', removed })
  it('takes state and key from the member list', () => {
    const rows = keyHolders(
      [person('in'), person('waits'), person('none'), person('never', { accountId: null }), person('gone'), person('child', { roles: ['participant'] })],
      new Map([['in', member()], ['gone', member(true)]]),
      [{ accountId: 'waits', action: 'add' } as RosterTodo],
    )
    expect(rows.map((r) => [r.name, r.state, r.sPk])).toEqual([
      ['in', 'Freigegeben', 's-pk'], ['waits', 'Wartet', undefined], ['none', 'Noch kein Schlüssel', undefined], ['never', 'Noch nie angemeldet', undefined], ['gone', 'Noch kein Schlüssel', undefined],
    ])
  })
  it('shows a key that no person carries', () => expect(keyHolders([], new Map([['x', member()]]), [])[0]).toMatchObject({ name: 'Unbekannt', sPk: 's-pk' }))
})
