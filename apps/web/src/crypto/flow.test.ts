import { beforeEach, describe, expect, it, vi } from 'vitest'
import sodium from 'libsodium-wrappers-sumo'
import type { AccountKey, ClubKeyWrapInput, Me, RosterRow, RosterTodo } from '../api'

vi.hoisted(() => void (import.meta.env.VITE_ESCROW_PK = '11'.repeat(32))) // so the escrow switch is on in this file
// The password cases run the real Argon2id, which takes more than the default 5 seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

// An in-memory server that keeps the rules the flows depend on: roster appends on the head, plain inserts of wraps (an existing one is 409 `key_epoch_stale`).
const srv = vi.hoisted(() => ({
  key: null as unknown,
  rows: [] as { seq: number; entry: string; sig: string; signerAccountId: string; createdAt: string }[],
  wraps: [] as (ClubKeyWrapInput & { signerAccountId: string })[],
  todo: [] as unknown[],
  puts: [] as ClubKeyWrapInput[][],
  unlocks: [] as unknown[],
  failAppend: 0, // fail the n-th next append with a 500
  failPut: 0,
  failPutIn: 0, // fail the n-th next put with a 500
  escrows: 0,
  escrowAt: null as string | null,
  rotate: [] as number[],
  afterCrk: null as null | (() => void), // runs once after the next replaced recovery_key entry
  stale: [] as (() => void)[], // one entry per next put: runs, then the put answers 409 `roster_stale`
  authKey: '', // what the server accepts as the current password
  putKeyError: '',
  changes: [] as unknown[],
  failChange: false,
  newKeys: [] as unknown[],
  mail: true,
  mails: 0,
}))
vi.mock('../api', async (orig) => {
  const m = await orig<typeof import('../api')>()
  const err = (status: number, code: string) => new m.ApiError(status, code)
  return {
    ...m,
    api: {
      accountKey: async () => (srv.key ?? Promise.reject(err(404, 'key_missing'))),
      putUnlock: async (u: unknown) => void srv.unlocks.push(u),
      prelogin: async () => ({ salt: 'AAAAAAAAAAAAAAAAAAAAAA', opsLimit: 3, memLimit: 67108864 }),
      changePassword: async (b: { currentAuthKey: string }) => (srv.failChange ? Promise.reject(err(500, 'internal')) : b.currentAuthKey === srv.authKey ? void srv.changes.push(b) : Promise.reject(err(401, 'invalid_credentials'))),
      putAccountKey: async (b: { currentAuthKey: string }) => (b.currentAuthKey !== srv.authKey ? Promise.reject(srv.putKeyError ? err(409, srv.putKeyError) : err(401, 'invalid_credentials')) : void srv.newKeys.push(b)),
      loginPage: async () => ({ passwordResetEnabled: srv.mail }),
      passwordReset: async () => void srv.mails++,
      roster: async () => ({ entries: srv.rows, todo: srv.todo }),
      appendRoster: async (entry: string, sig: string) => {
        if (srv.failAppend && --srv.failAppend === 0) throw err(500, 'internal')
        const row = { seq: srv.rows.length + 1, entry, sig, signerAccountId: 'x', createdAt: srv.escrowAt ? '2027-01-01T00:00:00Z' : '2025-01-01T00:00:00Z' }
        srv.rows.push(row)
        const e = JSON.parse(atob(entry))
        srv.todo = (srv.todo as RosterTodo[]).filter((t) => t.accountId !== e.account_id)
        if (e.kind === 'key_changed') { // the wraps to the old key go; an admin's new key asks for new epochs
          srv.wraps = srv.wraps.filter((w) => w.accountId !== e.account_id)
          if (e.roles.includes('club_admin')) srv.rotate = [1, 2, 3]
        }
        if (JSON.parse(atob(entry)).kind === 'recovery_key' && srv.rows.length > 2) { // a replaced recovery key: its wraps go, scopes 1 to 3 need a new epoch
          srv.wraps = srv.wraps.filter((w) => w.accountId !== null)
          srv.rotate = [1, 2, 3]
          const h = srv.afterCrk
          srv.afterCrk = null
          h?.()
        }
        return row
      },
      me: async () => me,
      clubKeys: async () => ({
        scopes: [...new Set(srv.wraps.map((w) => w.scope))].map((scope) => ({ scope, epoch: Math.max(...srv.wraps.filter((w) => w.scope === scope).map((w) => w.epoch)), rotate: srv.rotate.includes(scope) })),
        wraps: srv.wraps.filter((w) => w.accountId === me.accountId || w.accountId === null), keyedAdmins: 1, escrowAt: srv.escrowAt,
      }),
      putEscrow: async () => void srv.escrows++,
      deleteEscrow: async () => void (srv.escrowAt = null),
      putClubKeys: async (ws: ClubKeyWrapInput[]) => {
        if (srv.failPut && srv.failPut-- > 0) throw err(500, 'internal')
        if (srv.failPutIn && --srv.failPutIn === 0) throw err(500, 'internal')
        const hook = srv.stale.shift()
        if (hook) (hook(), (() => { throw err(409, 'roster_stale') })())
        ws = ws.filter((w) => w.accountId !== null || !srv.wraps.some((x) => x.scope === w.scope && x.epoch === w.epoch && x.accountId === null)) // a stored recovery-key wrap is dropped, not an error
        if (!ws.length) return
        if (ws.some((w) => srv.wraps.some((x) => x.scope === w.scope && x.epoch === w.epoch && x.accountId === w.accountId))) throw err(409, 'key_epoch_stale')
        srv.puts.push(ws)
        srv.rotate = srv.rotate.filter((r) => !ws.some((w) => w.scope === r && w.epoch > Math.max(...srv.wraps.filter((x) => x.scope === r).map((x) => x.epoch))))
        srv.wraps.push(...ws.map((w) => ({ ...w, signerAccountId: me.accountId })))
      },
    },
  }
})
import * as k from './keys'
import { sheetSaved, keysForWrite, approve, escrowOff, escrowOn, wrapCrk, loadClub, readFloor, renewKeys, recoverClubKeys, newKeyAfterReset, replaceRecoveryKey, rotate, settleKeys, setupClub, unlockWithSheet, newSheet, changePassword, unlockWithPassword } from './flow'
import { resetKeys, keyState, setKeyState } from './store'
import { makeEntry, NIL, rowsOf, verifyRoster } from './roster'
import { parseSheet, sheetText } from './sheet'
import { selfSig } from './keys'

const ADMIN = '11111111-1111-4111-8111-111111111111'
const NEW = '22222222-2222-4222-8222-222222222222'
const me = { accountId: ADMIN, email: 'a@getu.test', roles: ['club_admin'], club: { id: '6fe74b6e-6873-4772-24ca-2b68eeaef17a' } } as unknown as Me
const store = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (x: string) => store.get(x) ?? null, setItem: (x: string, v: string) => void store.set(x, v), removeItem: (x: string) => void store.delete(x) })
await k.loadSodium()
await sodium.ready

const todoOf = (a: k.Account, action: RosterTodo['action'], roles: string[]) =>
  ({ personId: 'p', accountId: a.accountId, action, roles, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(selfSig(a)) }) as RosterTodo
const wrapsOf = (account: string | null) => srv.wraps.filter((w) => w.accountId === account).map((w) => w.scope).sort((a, b) => a - b)

beforeEach(() => {
  Object.assign(srv, { key: null, rows: [], wraps: [], todo: [], puts: [], unlocks: [], authKey: '', putKeyError: '', changes: [], failChange: false, newKeys: [], mail: true, mails: 0, failAppend: 0, failPut: 0, failPutIn: 0, escrowAt: null, rotate: [], stale: [], afterCrk: null, escrows: 0 })
  store.clear()
  resetKeys({ acct: k.newAccount(ADMIN) })
})

describe('a save from a tab without club keys', () => {
  it('stops for a person no admin has released yet', async () => {
    srv.wraps = [{ scope: 1, epoch: 1, accountId: NEW, wrapped: '', sig: '', signerAccountId: NEW }]
    await expect(keysForWrite()).rejects.toThrow('not_released')
  })
})

describe('setupClub', () => {
  it('writes the roster, the recovery key entry and a first key per scope for the admin and the recovery key', async () => {
    await setupClub(me)
    expect(srv.rows).toHaveLength(2)
    expect(wrapsOf(ADMIN)).toEqual([1, 2, 3, 131])
    expect(wrapsOf(null)).toEqual([1, 2, 3, 131])
    expect(keyState().sheet?.club).toBe(true)
  })

  it('finishes after a failed key upload without a second entry, and withdraws a sheet whose key never landed', async () => {
    srv.failPut = 1
    await expect(setupClub(me)).rejects.toThrow()
    expect(srv.rows).toHaveLength(2)
    expect(srv.wraps).toHaveLength(0)
    await setupClub(me)
    expect(srv.rows).toHaveLength(2)
    expect(wrapsOf(ADMIN)).toEqual([1, 2, 3, 131])

    Object.assign(srv, { rows: [], wraps: [], failAppend: 2 }) // the recovery key entry fails
    store.clear()
    resetKeys({ acct: keyState().acct })
    await expect(setupClub(me)).rejects.toThrow()
    expect(srv.rows).toHaveLength(1)
    expect(keyState().sheet).toBeUndefined()
    await setupClub(me)
    expect(srv.rows).toHaveLength(2)
    expect(keyState().sheet?.club).toBe(true)
  })
})

describe('a load that ends late', () => {
  it('leaves no keys after a logout, and none of the old club after a switch', async () => {
    await setupClub(me)
    setKeyState({ fields: undefined })
    const switched = loadClub(me)
    setKeyState({ fields: undefined })
    await switched
    expect(keyState().fields).toBeUndefined()

    const pending = { authKey: k.random(32), unlockKey: k.random(32) }
    resetKeys({ pending })
    srv.key = null
    srv.authKey = k.b64(pending.authKey)
    const settling = settleKeys(me)
    resetKeys()
    await settling.catch(() => {})
    expect(keyState()).toEqual({})

    resetKeys({ acct: k.newAccount(ADMIN) })
    const loading = loadClub(me)
    resetKeys()
    await loading.catch(() => {})
    expect(keyState()).toEqual({})
  })
})

describe('approve', () => {
  it('wraps only the new member: all their scopes for add, only the new ones for role, a fresh key for key', async () => {
    await setupClub(me)
    const before = srv.wraps.length
    const y = k.newAccount(NEW)
    await approve(me, todoOf(y, 'add', ['coach']))
    expect(srv.rows).toHaveLength(3)
    expect(wrapsOf(NEW)).toEqual([1, 2])
    expect(srv.wraps).toHaveLength(before + 2)

    await approve(me, { ...todoOf(y, 'add', []), action: 'role', roles: ['coach', 'js_coach'], xPk: null, sPk: null, sig: null })
    expect(wrapsOf(NEW)).toEqual([1, 2, 3, 131])

    srv.wraps = srv.wraps.filter((w) => w.accountId !== NEW) // the server drops the wraps to the old key when the key is replaced
    const y2 = k.newAccount(NEW)
    await approve(me, todoOf(y2, 'key', ['coach']))
    expect(wrapsOf(NEW)).toEqual([1, 2])
    expect(srv.rows).toHaveLength(5)
  })

  it('refuses a key whose self-signature is not valid', async () => {
    await setupClub(me)
    const y = k.newAccount(NEW)
    await expect(approve(me, { ...todoOf(y, 'add', ['coach']), sig: k.b64(new Uint8Array(64)) })).rejects.toThrow('bad_member_key')
    expect(srv.rows).toHaveLength(2)
  })
})

describe('rotate', () => {
  it('creates the next epoch, also for a scope this admin holds no key of', async () => {
    await setupClub(me)
    await rotate(me, [1, 2])
    expect(srv.wraps.filter((w) => w.epoch === 2).map((w) => w.scope).sort()).toEqual([1, 1, 2, 2]) // admin and recovery key
    srv.wraps = srv.wraps.filter((w) => !(w.scope === 3 && w.accountId === ADMIN))
    await rotate(me, [3]) // the epoch comes from the server's list: no old key needed
    expect(srv.wraps.some((w) => w.scope === 3 && w.epoch === 2)).toBe(true)
  })
})

describe('after a reset', () => {
  it('asks for the recovery sheet, then opens the key and brings the password row back', async () => {
    const a = k.newAccount(ADMIN)
    const amk = k.random(32)
    const rec = k.random(32)
    srv.key = {
      suite: 1, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(selfSig(a)), sealAmk: k.b64(k.sealAmk(amk, a)), createdAt: '',
      unlocks: [{ id: 'u', method: 'recovery', methodId: '', wrapped: k.b64(k.wrapAmk(k.recoveryWrapKey(rec), amk, ADMIN, 'recovery')), createdAt: '' }],
    } satisfies AccountKey
    const pending = { authKey: k.random(32), unlockKey: k.random(32) }
    const unlockKey = pending.unlockKey.slice() // the state zeroes its own copy once the key is open
    resetKeys({ pending })
    await settleKeys(me)
    expect(keyState().recoveryNeeded).toBe(true)
    expect(keyState().acct).toBeUndefined()

    await expect(unlockWithSheet(me, sheetText(k.random(32)))).rejects.toThrow()
    await unlockWithSheet(me, sheetText(rec).toLowerCase())
    expect(k.hex(keyState().acct!.xPk)).toBe(k.hex(a.xPk))
    expect(keyState().pending).toBeUndefined()
    const row = srv.unlocks[0] as { method: string; wrapped: string }
    expect(row.method).toBe('password')
    expect(k.hex(k.unwrapAmk(unlockKey, ADMIN, 'password', new Uint8Array(), k.unb64(row.wrapped)))).toBe(k.hex(amk))
  })
})

describe('a recovery sheet that was shown but not confirmed', () => {
  it('is replaced at the next unlock, until it is confirmed', async () => {
    const a = k.newAccount(ADMIN)
    const amk = k.random(32)
    const unlockKey = k.random(32)
    srv.key = {
      suite: 1, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(selfSig(a)), sealAmk: k.b64(k.sealAmk(amk, a)), createdAt: '',
      unlocks: [{ id: 'u', method: 'password', methodId: '', wrapped: k.b64(k.wrapAmk(unlockKey, amk, ADMIN, 'password')), createdAt: '' }],
    } satisfies AccountKey
    const unlock = async () => {
      resetKeys({ pending: { authKey: k.random(32), unlockKey: unlockKey.slice() } })
      await settleKeys(me)
      return keyState().sheet
    }
    store.set(`getu.sheetUnsaved.${ADMIN}`, '1')
    expect(await unlock()).toMatchObject({ club: false, renewed: true })
    expect(await unlock()).toBeDefined() // closed without a confirmation
    sheetSaved(ADMIN)
    expect(await unlock()).toBeUndefined()
    expect(srv.unlocks).toHaveLength(2)
  })
})

describe('escrowOff', () => {
  it('runs the four steps and finishes after a failed wrap upload', async () => {
    await setupClub(me)
    await rotate(me, [1]) // an older stored epoch of scope 1 besides the current one
    srv.escrowAt = '2026-01-01T00:00:00Z'
    const oldCrk = srv.wraps.find((w) => w.accountId === null)!.wrapped
    srv.failPut = 1 // the new recovery key's wraps fail (step 3)
    await expect(escrowOff(me)).rejects.toThrow()
    expect(srv.escrowAt).not.toBeNull() // the row goes last
    expect(srv.rows).toHaveLength(3) // the new recovery key entry landed
    expect(wrapsOf(null)).toEqual([])
    await escrowOff(me)
    expect(srv.rows).toHaveLength(3) // no second entry
    expect(srv.wraps.some((w) => w.accountId === null && w.wrapped === oldCrk)).toBe(false)
    expect(srv.wraps.filter((w) => w.accountId === null).map((w) => `${w.scope}/${w.epoch}`).sort()).toEqual(['1/1', '1/2', '1/3', '131/1', '2/1', '2/2', '3/1', '3/2'])
    expect(srv.rotate).toEqual([])
    expect(srv.escrowAt).toBeNull()
  })

  it('stops before the new key when the entry fails, and withdraws the sheet', async () => {
    await setupClub(me)
    srv.escrowAt = '2026-01-01T00:00:00Z'
    srv.failAppend = 1
    await expect(escrowOff(me)).rejects.toThrow()
    expect(keyState().sheet).toBeUndefined()
    expect(srv.rows).toHaveLength(2)
    await escrowOff(me)
    expect(srv.rows).toHaveLength(3)
    expect(srv.escrowAt).toBeNull()
    expect(wrapsOf(null)).toEqual([1, 2, 3, 131, 1, 2, 3].sort((a, b) => a - b))
  })
})

describe('a departed admin (ADR 0021)', () => {
  it('a former admin\'s older-epoch wrap gets a recovery-key wrap, its current-epoch wrap does not', async () => {
    await setupClub(me)
    await rotate(me, [1, 2]) // epoch 2 is current for scopes 1 and 2
    const y = k.newAccount(NEW)
    await approve(me, todoOf(y, 'add', ['club_admin']))
    await approve(me, { ...todoOf(y, 'add', []), action: 'remove', roles: [], xPk: null, sPk: null, sig: null })
    const a = keyState().acct!
    const club = me.club!.id
    const signed = (scope: number, epoch: number) => {
      const w = k.makeWrap(club, scope, epoch, ADMIN, a.xPk, k.random(32), y)
      return { scope, epoch, accountId: ADMIN, wrapped: k.b64(w.wrapped), sig: k.b64(w.sig), signerAccountId: NEW }
    }
    const theirs = [signed(1, 1), signed(131, 1), signed(2, 2)]
    srv.wraps = [...srv.wraps.filter((w) => w.accountId === ADMIN && !theirs.some((t) => t.scope === w.scope && t.epoch === w.epoch)), ...theirs]
    await wrapCrk(me)
    const crk = srv.wraps.filter((w) => w.accountId === null).map((w) => `${w.scope}/${w.epoch}`)
    expect(crk).toContain('1/2') // signed by the current admin
    expect(crk).toContain('1/1') // older epoch, signed by the departed one: either rule opens it (spec §6.4)
    expect(crk).toContain('131/1') // bk_js seals no rows: the verified chain is enough
    expect(crk).not.toContain('2/2')
  })
})

describe('escrowOn', () => {
  it('takes only the sheet of the roster\'s club recovery key', async () => {
    await setupClub(me)
    const sheet = keyState().sheet!.text
    await expect(escrowOn(me, sheetText(k.random(32)))).rejects.toThrow('bad_sheet')
    expect(srv.escrows).toBe(0)
    expect(parseSheet(sheet)).toBeTruthy()
    await escrowOn(me, sheet)
    expect(srv.escrows).toBe(1)
  })
})

describe('the epoch floor (ADR 0023)', () => {
  const club = me.club!.id
  const dropEpoch = (scope: number, epoch: number) => (srv.wraps = srv.wraps.filter((w) => !(w.scope === scope && w.epoch === epoch)))

  it('rises from the wraps opened under the first rule only, and is stored', async () => {
    await setupClub(me)
    expect(readFloor(club)).toEqual({}) // nothing read yet
    await loadClub(me)
    expect(readFloor(club)).toEqual({ 1: 1, 2: 1, 3: 1 }) // scope 131 has no epoch floor
    await rotate(me, [1])
    await loadClub(me)
    expect(readFloor(club)[1]).toBe(2)
    srv.wraps.push({ scope: 2, epoch: 9, accountId: ADMIN, wrapped: k.b64(new Uint8Array(49)), sig: k.b64(new Uint8Array(64)), signerAccountId: ADMIN }) // does not open
    await loadClub(me)
    expect(readFloor(club)[2]).toBe(1)
  })

  it('a current epoch below the floor is read-only after one reload, writable again at the first load at or above it, and survives a logout', async () => {
    await setupClub(me)
    await rotate(me, [1])
    await loadClub(me)
    const newer = srv.wraps.filter((w) => w.scope === 1 && w.epoch === 2)
    dropEpoch(1, 2) // the server now reports epoch 1 as current
    const calls = vi.spyOn(await import('../api').then((m) => m.api), 'clubKeys')
    resetKeys({ acct: keyState().acct }) // a logout and a new login keep the floor
    const c = await loadClub(me)
    expect(calls).toHaveBeenCalledTimes(2) // the reload
    expect(c.readOnly).toEqual([1])
    srv.wraps.push(...newer)
    expect((await loadClub(me)).readOnly).toEqual([])
    calls.mockRestore()
  })

  it('«Schlüssel erneuern» creates epochs one at a time up to the floor, and stops at the first error', async () => {
    await setupClub(me)
    store.set(`getu.epochFloor.${club}`, JSON.stringify({ 1: 4 }))
    expect((await loadClub(me)).readOnly).toEqual([1])
    srv.failPut = 0
    const first = srv.puts.length
    await renewKeys(me)
    expect(srv.puts.slice(first).filter((p) => p[0].scope === 1).map((p) => p[0].epoch)).toEqual([2, 3, 4])
    expect((await loadClub(me)).readOnly).toEqual([])

    store.set(`getu.epochFloor.${club}`, JSON.stringify({ 1: 7 }))
    const before = srv.puts.length
    srv.failPut = 1
    await expect(renewKeys(me)).rejects.toThrow()
    expect(srv.puts).toHaveLength(before)
  })
})

describe('409 on wraps (ADR 0023 decision 2)', () => {
  // Another admin's `recovery_key` entry lands before this client's wraps are stored.
  const otherCrk = () => {
    const x = makeEntry(me.club!.id, verifyRoster(me.club!.id, rowsOf(srv.rows)).head, { kind: 'recovery_key', accountId: NIL, roles: [], xPk: k.boxKeypair().publicKey, sPk: k.newAccount(NIL).sPk, at: '2027-01-02T00:00:00Z' }, keyState().acct!)
    srv.rows.push({ seq: srv.rows.length + 1, ...x, signerAccountId: ADMIN, createdAt: '2027-01-02T00:00:00Z' })
  }

  it('a rotation rebuilds once and sends again; a second 409 is an error', async () => {
    await setupClub(me)
    srv.stale = [() => {}]
    await rotate(me, [1])
    expect(srv.wraps.some((w) => w.scope === 1 && w.epoch === 2)).toBe(true)
    srv.stale = [() => {}, () => {}]
    await expect(rotate(me, [1])).rejects.toThrow()
  })

  it('a replacement whose own recovery_key entry is no longer the latest stops with the void-sheet message and sends nothing more', async () => {
    await setupClub(me)
    const puts = srv.puts.length
    srv.stale = [otherCrk]
    await expect(replaceRecoveryKey(me)).rejects.toThrow('sheet_void')
    expect(srv.puts.length).toBe(puts)
  })

  it('stops with the void-sheet message before building when the roster already has a newer key (no 409 needed)', async () => {
    await setupClub(me)
    const puts = srv.puts.length
    srv.afterCrk = otherCrk
    await expect(replaceRecoveryKey(me)).rejects.toThrow('sheet_void')
    expect(srv.puts.length).toBe(puts)
  })
})

describe('after a reset and a reload (no password in memory)', () => {
  const salt = k.unb64('AAAAAAAAAAAAAAAAAAAAAA')
  const authKeyOf = (password: string) => k.b64(k.derive(password, { salt, ops: k.MIN_OPS, mem: k.MIN_MEM }).authKey)

  it('the sheet opens the key and links the typed password, which the server has to accept', async () => {
    const a = k.newAccount(ADMIN)
    const amk = k.random(32)
    const rec = k.random(32)
    const row = (method: 'recovery', wrapKey: Uint8Array) => ({ id: 'u', method, methodId: '', wrapped: k.b64(k.wrapAmk(wrapKey, amk, ADMIN, method)), createdAt: '' })
    srv.key = { suite: 1, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(selfSig(a)), sealAmk: k.b64(k.sealAmk(amk, a)), createdAt: '', unlocks: [row('recovery', k.recoveryWrapKey(rec))] } satisfies AccountKey
    srv.authKey = authKeyOf('new password')
    resetKeys({ recoveryNeeded: true })
    await expect(unlockWithSheet(me, sheetText(rec))).rejects.toThrow('password_needed')
    await expect(unlockWithSheet(me, sheetText(rec), 'a typo')).rejects.toThrow('invalid_credentials')
    expect(keyState().acct).toBeUndefined()
    await unlockWithSheet(me, sheetText(rec), 'new password')
    expect(keyState().acct).toBeDefined()
    const sent = srv.changes[0] as { password: { salt: string; opsLimit: number; memLimit: number }; wrapped: string }
    const { unlockKey } = k.derive('new password', { salt: k.unb64(sent.password.salt), ops: sent.password.opsLimit, mem: sent.password.memLimit })
    expect(k.hex(k.unwrapAmk(unlockKey, ADMIN, 'password', new Uint8Array(), k.unb64(sent.wrapped)))).toBe(k.hex(amk))
  })

  it('a new key without the sheet takes the typed password', async () => {
    srv.authKey = authKeyOf('new password')
    resetKeys({ recoveryNeeded: true })
    await expect(newKeyAfterReset(me)).rejects.toThrow('password_needed')
    await expect(newKeyAfterReset(me, 'a typo')).rejects.toThrow('invalid_credentials')
    await newKeyAfterReset(me, 'new password')
    expect(srv.newKeys).toHaveLength(1)
    expect(keyState().sheet?.club).toBe(false)
  })
})

describe('changing the password', () => {
  const salt = k.unb64('AAAAAAAAAAAAAAAAAAAAAA')
  const oldKeys = k.derive('old password', { salt, ops: k.MIN_OPS, mem: k.MIN_MEM })
  const a = k.newAccount(ADMIN)
  const amk = k.random(32)
  beforeEach(() => {
    const wrapped = k.b64(k.wrapAmk(oldKeys.unlockKey, amk, ADMIN, 'password'))
    srv.key = { suite: 1, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(selfSig(a)), sealAmk: k.b64(k.sealAmk(amk, a)), createdAt: '', unlocks: [{ id: 'u', method: 'password', methodId: '', wrapped, createdAt: '' }] } satisfies AccountKey
    srv.authKey = k.b64(oldKeys.authKey)
    resetKeys()
  })

  it('sends the new verifier and the same account key wrapped under the new password in one request, and no password', async () => {
    await changePassword(me, 'old password', 'a new password')
    expect(srv.changes).toHaveLength(1)
    const sent = srv.changes[0] as { currentAuthKey: string; password: { salt: string; opsLimit: number; memLimit: number; authKey: string }; wrapped: string }
    const d = k.derive('a new password', { salt: k.unb64(sent.password.salt), ops: sent.password.opsLimit, mem: sent.password.memLimit })
    expect(sent.password.authKey).toBe(k.b64(d.authKey))
    expect(k.hex(k.unwrapAmk(d.unlockKey, ADMIN, 'password', new Uint8Array(), k.unb64(sent.wrapped)))).toBe(k.hex(amk))
    expect(JSON.stringify(sent)).not.toMatch(/old password|a new password/)
    expect(srv.unlocks).toHaveLength(0)
  })

  it('a wrong old password sends nothing', async () => {
    await expect(changePassword(me, 'a typo', 'a new password')).rejects.toThrow('wrong_password')
    expect(srv.changes).toHaveLength(0)
  })

  it('a server error leaves the old password and key working', async () => {
    srv.failChange = true
    await expect(changePassword(me, 'old password', 'a new password')).rejects.toThrow('internal')
    await unlockWithPassword(me, 'old password')
    expect(k.hex(keyState().amk!)).toBe(k.hex(amk))
  })
})

describe('an old password', () => {
  it.each([[true, 'upgrade', 1], [false, 'upgrade_no_mail', 0]])('mail possible %s: rejects with %s', async (mail, error, mails) => {
    Object.assign(srv, { mail, putKeyError: 'password_upgrade_required' })
    resetKeys({ pending: { authKey: k.random(32), unlockKey: k.random(32) } })
    await expect(settleKeys(me)).rejects.toThrow(new RegExp(`^${error}$`))
    expect(srv.mails).toBe(mails)
  })
})

describe('read-only scopes', () => {
  it('rotate refuses a scope below the floor; wrapping is refused too', async () => {
    await setupClub(me)
    store.set(`getu.epochFloor.${me.club!.id}`, JSON.stringify({ 1: 5 }))
    await expect(rotate(me, [1])).rejects.toThrow('read_only')
    await expect(wrapCrk(me)).rejects.toThrow('read_only')
  })

})

describe('a new epoch and what waits in todo (ADR 0028)', () => {
  it.each([
    ['key', ['club_admin'], []],
    ['remove', [], []],
    ['role', ['js_coach'], []],
    ['role', ['club_admin'], [1, 2]],
    ['role', ['coach', 'js_coach'], [1, 2]],
  ] as [RosterTodo['action'], string[], number[]][])('a coach with a waiting %s %j gets scopes %j', async (action, roles, scopes) => {
    await setupClub(me)
    const y = k.newAccount(NEW)
    await approve(me, todoOf(y, 'add', ['coach']))
    srv.todo = [todoOf(y, action, roles)]
    await rotate(me, [1, 2, 3])
    expect(srv.wraps.filter((w) => w.accountId === NEW && w.epoch === 2).map((w) => w.scope)).toEqual(scopes)
  })
})

describe('the club sheet for an admin with a new key (ADR 0028)', () => {
  const epochsOf = (account: string) => srv.wraps.filter((w) => w.accountId === account).map((w) => `${w.scope}/${w.epoch}`).sort()
  const ALL = ['1/1', '1/2', '131/1', '2/1', '2/2', '3/1', '3/2']

  /** A club with two admins who then both make new account keys; the second one's change waits in `todo`. */
  async function lost() {
    await setupClub(me)
    const sheet = keyState().sheet!.text
    await approve(me, todoOf(k.newAccount(NEW), 'add', ['club_admin']))
    const [a, b] = [k.newAccount(ADMIN), k.newAccount(NEW)]
    srv.wraps = srv.wraps.filter((w) => w.accountId === null) // the server drops an account's wraps with its old key
    srv.todo = [todoOf(a, 'key', ['club_admin']), todoOf(b, 'key', ['club_admin'])]
    resetKeys({ acct: a })
    return { sheet, a, b }
  }

  it('releases the own key, reads old and new epochs, then releases the other admin', async () => {
    const { sheet, b } = await lost()
    await recoverClubKeys(me, sheet)
    expect(srv.rows).toHaveLength(4)
    expect(epochsOf(ADMIN)).toEqual(ALL)
    expect(epochsOf(NEW)).toEqual([])
    expect([...keyState().fields!.held.keys()].sort()).toEqual(ALL.map((x) => x.replace('/', '.')))
    expect(keyState().fields!.bk).toBeDefined()
    await approve(me, todoOf(b, 'key', ['club_admin']))
    expect(epochsOf(NEW)).toEqual(expect.arrayContaining(ALL))
  })

  it.each([
    ['the entry', { failAppend: 1 }],
    ['the first new epoch', { failPutIn: 1 }],
    ['the last new epoch', { failPutIn: 3 }],
    ['the own wraps', { failPutIn: 4 }],
  ])('finishes when repeated after a failure at %s', async (_, failure) => {
    const { sheet } = await lost()
    Object.assign(srv, failure)
    await expect(recoverClubKeys(me, sheet)).rejects.toThrow('internal')
    await recoverClubKeys(me, sheet)
    expect(srv.rows).toHaveLength(4)
    expect(epochsOf(ADMIN)).toEqual(ALL)
    const puts = srv.puts.length
    await recoverClubKeys(me, sheet) // nothing left to do
    expect(srv.rows).toHaveLength(4)
    expect(srv.puts).toHaveLength(puts)
  })

  it('a sheet of the old kind opens the keys for the key in the roster, but releases no new one', async () => {
    await setupClub(me)
    const sheet = keyState().sheet!.text
    const a = keyState().acct!
    const { x_pk } = JSON.parse(atob(srv.rows[1].entry))
    const old = makeEntry(me.club!.id, verifyRoster(me.club!.id, rowsOf(srv.rows.slice(0, 1))).head, { kind: 'recovery_key', accountId: NIL, roles: [], xPk: k.unhex(x_pk), at: '2026-01-01T00:00:00Z' }, a)
    srv.rows[1] = { ...srv.rows[1], ...old }
    store.clear() // the head of the chain this device saw before
    await recoverClubKeys(me, sheet)
    resetKeys({ acct: k.newAccount(ADMIN) })
    await expect(recoverClubKeys(me, sheet)).rejects.toThrow('old_sheet')
    expect(srv.rows).toHaveLength(2)
  })

  it('refuses another sheet and a replaced one', async () => {
    await setupClub(me)
    const old = keyState().sheet!.text
    await expect(recoverClubKeys(me, sheetText(k.random(32)))).rejects.toThrow('bad_sheet')
    await replaceRecoveryKey(me)
    await expect(recoverClubKeys(me, old)).rejects.toThrow('bad_sheet')
    await recoverClubKeys(me, keyState().sheet!.text)
  })

  it('refuses an account the roster does not list as club admin, and appends nothing', async () => {
    await setupClub(me)
    const sheet = keyState().sheet!.text
    await approve(me, todoOf(k.newAccount(NEW), 'add', ['coach']))
    for (const id of [NEW, '33333333-3333-4333-8333-333333333333']) {
      resetKeys({ acct: k.newAccount(id) })
      await expect(recoverClubKeys(me, sheet)).rejects.toThrow('not_listed')
    }
    expect(srv.rows).toHaveLength(3)
  })
})

describe('recovery sheets', () => {
  it('a member who is no admin gets a new one of their own', async () => {
    resetKeys({ acct: k.newAccount(ADMIN), amk: k.random(32) })
    await newSheet({ ...me, roles: ['coach'] })
    expect(srv.unlocks).toMatchObject([{ method: 'recovery' }])
    expect(keyState().sheet?.club).toBe(false)
  })
  it('none is made in a support session', async () => {
    resetKeys({ acct: k.newAccount(ADMIN), amk: k.random(32), support: { clubName: 'TV Musterdorf', until: '2027-01-01T00:00:00Z' } })
    for (const f of [newSheet, newKeyAfterReset, replaceRecoveryKey]) await expect(f(me)).rejects.toThrow('support_session')
    expect(srv.unlocks).toEqual([])
    expect(keyState().sheet).toBeUndefined()
  })
})
