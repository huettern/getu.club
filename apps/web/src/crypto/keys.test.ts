import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import sodium from 'libsodium-wrappers-sumo'
import * as k from './keys'
import { adminKeys, makeEntry, NIL, ownKeyProblem, rowsOf, RosterError, scopesOf, signerRule, verifyRoster } from './roster'
import { parseSheet, sheetText } from './sheet'

const v = JSON.parse(readFileSync(new URL('../../../../crypto/vectors/v1/keys.json', import.meta.url), 'utf8'))
await k.loadSodium()
await sodium.ready
const boxSeed = (seed: Uint8Array) => sodium.crypto_box_seed_keypair(seed)
const escrowSigOk = (club: string, sealed: Uint8Array, sig: Uint8Array, pk: Uint8Array) => k.verify(sig, k.cat('getu/v1/escrow|', k.uuidBytes(club), k.hash(sealed)), pk)
const h = (x: string) => k.unhex(x)
const fails = (c: { fails?: boolean }) => c.fails === true
const pwKdf = (c: any) => ({ salt: h(c.pw_salt), ops: c.ops, mem: c.mem })

describe('keys.json: password derivation', () => {
  it.each<any>(v.password_derivation)('$name', (c: any) => {
    expect(k.hex(new TextEncoder().encode(c.password))).toBe(c.password_utf8)
    const d = k.derive(c.password, pwKdf(c)) // the compatibility and NFD forms give the same keys as the plain form
    expect([k.hex(d.authKey), k.hex(d.unlockKey)]).toEqual([c.auth_key, c.unlock_key])
  }, 30000)

  it('refuses parameters below the floor and a short salt', () => {
    const c = v.password_derivation[0]
    for (const bad of [{ ops: 2 }, { mem: 33554432 }, { salt: h(c.pw_salt).slice(1) }]) expect(() => k.derive('x', { ...pwKdf(c), ...bad })).toThrow()
  })
})

const a = v.account_key
const acct = k.accountFrom(a.account_id, h(a.ik_x_sk), h(a.ik_s_seed))

describe('keys.json: account key', () => {
  it('derives the public keys and the self-signature', () => {
    expect([k.hex(acct.xPk), k.hex(acct.sPk), k.hex(k.selfSig(acct))]).toEqual([a.ik_x_pk, a.ik_s_pk, a.sig])
    expect(k.selfSigOk(a.account_id, acct.xPk, acct.sPk, h(a.sig))).toBe(true)
    expect(k.selfSigOk(v.seal_amk[1].ad.slice(32), acct.xPk, acct.sPk, h(a.sig))).toBe(false)
  })

  it.each<any>(v.seal_amk)('seal_amk $name', (c: any) => {
    const sealed = h(c.seal_amk)
    if (fails(c)) {
      const other = c.ad.slice(32) // the 16-byte account id after «getu/v1/account|»
      expect(() => k.openAmk(h(c.amk), other, sealed)).toThrow()
      return
    }
    expect(k.hex(k.sealAmk(h(c.amk), acct, h(c.nonce)))).toBe(c.seal_amk)
    const o = k.openAmk(h(c.amk), a.account_id, sealed)
    expect([k.hex(o.xSk), k.hex(o.sSeed), k.hex(o.xPk), k.hex(o.sPk)]).toEqual([a.ik_x_sk, a.ik_s_seed, a.ik_x_pk, a.ik_s_pk])
  })

  const amk = h(v.seal_amk[0].amk)
  const wrapKeyOf = (c: any) => (c.method === 'passkey' ? sodium.crypto_kdf_derive_from_key(32, 1, 'getuPRF_', h(c.prf_output)) : c.recovery_secret ? k.recoveryWrapKey(h(c.recovery_secret)) : h(c.wrap_key))
  it.each<any>(v.account_unlock)('unlock $name', (c: any) => {
    const id = k.unhex(c.method_id)
    if (fails(c)) {
      expect(() => k.unwrapAmk(wrapKeyOf(c), a.account_id, c.method, id, h(c.wrapped))).toThrow()
      return
    }
    expect(k.hex(wrapKeyOf(c))).toBe(c.wrap_key)
    expect(k.hex(k.wrapAmk(wrapKeyOf(c), amk, a.account_id, c.method, id, h(c.nonce)))).toBe(c.wrapped)
    expect(k.hex(k.unwrapAmk(wrapKeyOf(c), a.account_id, c.method, id, h(c.wrapped)))).toBe(k.hex(amk))
  })
})

const R = v.club_roster
const club = R.club_id
const row = (c: any) => ({ entry: h(c.canonical), sig: h(c.sig) })
const chain = (n: number) => R.entries.slice(0, n).map(row)
const head = { seq: 5, hash: R.head }

describe('keys.json: roster', () => {
  it('verifies the five entries, every prefix hash, the recovery key and the head', () => {
    for (let n = 1; n <= 5; n++) expect(verifyRoster(club, chain(n), n === 5 ? head : null).head).toEqual({ seq: n, hash: R.entries[n - 1].hash })
    const r = verifyRoster(club, chain(5), head)
    expect(r.crk).toBe(R.entries[1].entry.x_pk)
    expect(adminKeys(r).map(k.hex).sort()).toEqual([R.signers.admin, R.signers.second].sort())
  })

  it('derives crk_s from the club recovery secret', () => {
    const c = k.crkSigner(h(v.crk_s.crk_sk))
    expect(k.hex(c.sPk)).toBe(v.crk_s.s_pk)
    expect(k.hex(c.sSk.subarray(0, 32))).toBe(v.crk_s.seed)
    expect(verifyRoster(club, chain(5)).crkS).toBe(v.crk_s.s_pk)
  })

  it.each<any>(R.refused)('refuses the last entry of $name', (c: any) => {
    expect(verifyRoster(club, c.entries.slice(0, -1).map(row)).head!.seq).toBe(c.entries.length - 1)
    expect(() => verifyRoster(club, c.entries.map(row))).toThrow(RosterError)
  })

  it('takes a release by crk_s without making it an admin key', () => {
    const c = R.cases.find((x: any) => x.name === 'sheet_release')
    const r = verifyRoster(club, c.entries.map(row))
    expect(adminKeys(r).map(k.hex)).not.toContain(v.crk_s.s_pk)
    expect([...r.past.values()].flat()).not.toContain(v.crk_s.s_pk)
  })

  it.each<any>(R.cases)('replays $name and its own keys', (c: any) => {
    const r = verifyRoster(club, c.entries.map(row))
    expect(r.head!.hash).toBe(c.head)
    for (const o of c.own) expect(ownKeyProblem(r, { accountId: o.account_id, xPk: h(o.x_pk), sPk: h(o.s_pk) } as k.Account)).toBe(o.own ? null : 'mismatch')
  })

  it('refuses a fork, a truncation, a coach entry, a bad signature and a changed entry', () => {
    const code = (f: () => unknown) => { try { f() } catch (e) { return e instanceof RosterError ? e.code : 'other' } return 'none' }
    const fork = [...chain(4), row(R.fork)]
    expect(code(() => verifyRoster(club, fork))).toBe('none') // valid on its own chain
    expect(code(() => verifyRoster(club, fork, head))).toBe('fork') // not an extension of the head this client saw
    expect(code(() => verifyRoster(club, chain(4), head))).toBe('fork') // truncated
    expect(code(() => verifyRoster(club, [...chain(5), row(R.entry_6_by_coach)]))).toBe('bad_signature')
    const flip = chain(5)
    flip[2] = { ...flip[2], sig: flip[2].sig.map((b: number, i: number) => (i === 0 ? b ^ 1 : b)) }
    expect(code(() => verifyRoster(club, flip))).toBe('bad_signature')
    const changed = chain(5)
    changed[3] = { ...changed[3], entry: new TextEncoder().encode(new TextDecoder().decode(changed[3].entry).replace('"coach"', '"club_admin"')) }
    expect(code(() => verifyRoster(club, changed))).toBe('bad_signature')
    expect(code(() => verifyRoster(club, chain(5).reverse()))).toBe('bad_chain')
  })

  it('builds a chain that verifies, with a recovery_key entry, and checks the own key', () => {
    const [x, y] = [k.newAccount('11111111-1111-4111-8111-111111111111'), k.newAccount('22222222-2222-4222-8222-222222222222')]
    const crk = k.boxKeypair()
    const e1 = makeEntry(club, null, { kind: 'member_added', accountId: x.accountId, roles: ['club_admin'], xPk: x.xPk, sPk: x.sPk, at: '2026-01-01T00:00:00Z' }, x)
    const r1 = verifyRoster(club, rowsOf([e1]))
    const e2 = makeEntry(club, r1.head, { kind: 'recovery_key', accountId: NIL, roles: [], xPk: crk.publicKey, sPk: k.crkSigner(crk.privateKey).sPk, at: '2026-01-01T00:01:00Z' }, x)
    const e3 = makeEntry(club, verifyRoster(club, rowsOf([e1, e2])).head, { kind: 'member_added', accountId: y.accountId, roles: ['coach'], xPk: y.xPk, sPk: y.sPk, at: '2026-01-01T00:02:00Z' }, x)
    const r = verifyRoster(club, rowsOf([e1, e2, e3]))
    expect(r.crk).toBe(k.hex(crk.publicKey))
    expect(ownKeyProblem(r, y)).toBeNull()
    expect(ownKeyProblem(r, { ...y, xPk: x.xPk })).toBe('mismatch') // a key the server put in for a member
    expect(ownKeyProblem(r, k.newAccount('33333333-3333-4333-8333-333333333333'))).toBeNull() // not in the roster yet
    expect(() => verifyRoster(club, rowsOf([makeEntry(club, null, { kind: 'member_added', accountId: y.accountId, roles: ['coach'], xPk: y.xPk, sPk: y.sPk, at: '2026-01-01T00:00:00Z' }, y)]))).toThrow() // a first entry needs a club admin
    const next = (kind: string, accountId: string, roles: string[]) => makeEntry(club, r.head, { kind, accountId, roles, xPk: y.xPk, sPk: y.sPk, at: '2026-01-01T00:03:00Z' }, x)
    expect(() => verifyRoster(club, rowsOf([e1, e2, e3, next('member_added', NIL, ['coach'])]))).toThrow(RosterError)
  })

  it('maps roles to scopes', () => {
    expect(scopesOf(['coach'])).toEqual([1, 2])
    expect(scopesOf(['head_coach', 'js_coach'])).toEqual([1, 2, 3, 131])
    expect(scopesOf(['js_coach'])).toEqual([3, 131])
    expect(scopesOf(['club_admin'])).toEqual([1, 2, 3, 131])
  })
})

describe('keys.json: club key wraps', () => {
  const roster = verifyRoster(club, chain(5), head)
  const admins = adminKeys(roster)
  const anyOf = (keys: Uint8Array[]) => (ok: (pk: Uint8Array) => boolean) => (keys.some(ok) ? ('ok' as const) : ('no' as const))
  const wrapOf = (c: any) => ({ scope: c.scope, epoch: c.epoch, accountId: c.account_id ? (c.account_id as string) : null, wrapped: h(c.wrapped), sig: h(c.sig) })
  const mine = (c: any) => boxSeed(h(c.recipient_x_seed))
  const open = (c: any) => { const kp = mine(c); return k.openWrap(club, wrapOf(c), anyOf(admins), { xPk: kp.publicKey, xSk: kp.privateKey }) }
  it.each<any>(v.club_key_wrap)('wrap $name', (c: any) => {
    if (fails(c)) return expect(() => open(c)).toThrow()
    expect(k.hex(mine(c).publicKey)).toBe(c.recipient_pk)
    expect(c.signed_id).toBe(c.account_id ?? c.recipient_pk.slice(0, 32)) // ADR 0023: a recovery-key wrap signs crk.pk[0..16]
    expect(k.hex(open(c))).toBe(c.ck)
  })

  it('a recovery-key wrap made here signs the crk.pk prefix and opens only for that key', () => {
    const admin = k.newAccount('11111111-1111-4111-8111-111111111111')
    const crk = k.boxKeypair()
    const w = k.makeWrap(club, 2, 1, null, crk.publicKey, k.random(32), admin)
    expect(k.hex(k.openWrap(club, w, anyOf([admin.sPk]), { xPk: crk.publicKey, xSk: crk.privateKey }))).toBeTruthy()
    const old = k.boxKeypair()
    expect(() => k.openWrap(club, w, anyOf([admin.sPk]), { xPk: old.publicKey, xSk: old.privateKey })).toThrow()
    expect(() => k.openWrap(club, { ...w, accountId: admin.accountId }, anyOf([admin.sPk]), { xPk: crk.publicKey, xSk: crk.privateKey })).toThrow()
  })

  // ADR 0021 decision 1: the signer rule, on the chain of its own.
  it.each<any>(v.club_key_wrap_signer.cases)('signer rule $name', (c: any) => {
    const S = v.club_key_wrap_signer
    const r = verifyRoster(S.club_id, S.entries.map(row))
    const kp = boxSeed(h(c.recipient_x_seed))
    const rule = (ok: (pk: Uint8Array) => boolean) => signerRule(r, c.signer_account_id, c.scope, c.epoch, c.current_epoch, ok)
    const open = () => k.openWrap(S.club_id, { scope: c.scope, epoch: c.epoch, accountId: c.account_id, wrapped: h(c.wrapped), sig: h(c.sig) }, rule, { xPk: kp.publicKey, xSk: kp.privateKey })
    if (c.opens) return expect(k.hex(open())).toBe(c.ck)
    expect(open).toThrow()
    try { open() } catch (e) { expect(e instanceof k.WrapRefused && e.former).toBe(c.skip_warning) }
  })

  it('wraps and opens its own, and refuses a wrap to another key', () => {
    const admin = k.newAccount('11111111-1111-4111-8111-111111111111')
    const me = k.boxKeypair()
    const ck = k.random(32)
    const w = k.makeWrap(club, 2, 7, '22222222-2222-4222-8222-222222222222', me.publicKey, ck, admin)
    expect(k.hex(k.openWrap(club, w, anyOf([admin.sPk]), { xPk: me.publicKey, xSk: me.privateKey }))).toBe(k.hex(ck))
    expect(() => k.openWrap(club, { ...w, epoch: 8 }, anyOf([admin.sPk]), { xPk: me.publicKey, xSk: me.privateKey })).toThrow()
    const other = k.boxKeypair()
    expect(() => k.openWrap(club, w, anyOf([admin.sPk]), { xPk: other.publicKey, xSk: other.privateKey })).toThrow()
  })
})

describe('keys.json: recovery sheet', () => {
  it.each<any>(v.recovery_sheet)('sheet $name', (c: any) => {
    if (fails(c)) return expect(parseSheet(c.text)).toBeNull()
    if (c.recovery_secret && !c.normalised) expect(sheetText(h(c.recovery_secret))).toBe(c.text)
    if (c.recovery_secret) expect(k.hex(parseSheet(c.text)!)).toBe(c.recovery_secret)
    expect(parseSheet(c.text)).not.toBeNull()
  })
})

describe('keys.json: escrow', () => {
  const [e, wrong] = v.escrow
  const kp = boxSeed(h(e.test_escrow_x_seed))
  it('opens to the club recovery key and verifies the admin signature, not for another club', () => {
    expect(k.hex(kp.publicKey)).toBe(e.test_escrow_pk)
    expect(k.hex(boxSeed(h(e.crk_seed)).privateKey)).toBe(e.crk_sk)
    expect(escrowSigOk(e.club_id, h(e.sealed_crk), h(e.sig), h(e.signer_pk))).toBe(true)
    expect(escrowSigOk(wrong.club_id, h(wrong.sealed_crk), h(wrong.sig), h(wrong.signer_pk))).toBe(false)
  })

  it('seals the club recovery key to the escrow key and signs it', () => {
    const admin = k.newAccount('11111111-1111-4111-8111-111111111111')
    const crk = k.boxKeypair()
    const { sealed, sig } = k.sealEscrow(e.club_id, crk.privateKey, kp.publicKey, admin)
    expect(sealed[0]).toBe(1)
    expect(k.hex(sodium.crypto_box_seal_open(sealed.subarray(1), kp.publicKey, kp.privateKey))).toBe(k.hex(crk.privateKey))
    expect(escrowSigOk(e.club_id, sealed, sig, admin.sPk)).toBe(true)
    expect(escrowSigOk(wrong.club_id, sealed, sig, admin.sPk)).toBe(false)
  })

  it('the built-in escrow public key is not the vector test key', () => {
    expect(k.ESCROW_PK.toLowerCase()).not.toBe(e.test_escrow_pk)
    expect(k.ESCROW_PK === '' || /^[0-9a-f]{64}$/.test(k.ESCROW_PK)).toBe(true)
  })
})

describe('roster entry shape', () => {
  const club = '6fe74b6e-6873-4772-24ca-2b68eeaef17a'
  const x = k.newAccount('11111111-1111-4111-8111-111111111111')
  const first = (e: Partial<Parameters<typeof makeEntry>[2]>) =>
    verifyRoster(club, rowsOf([makeEntry(club, null, { kind: 'member_added', accountId: x.accountId, roles: ['club_admin'], xPk: x.xPk, sPk: x.sPk, at: '2026-01-01T00:00:00Z', ...e }, x)]))
  it('accepts a well-formed entry and refuses odd roles, a bad account id, a short key and a recovery key with roles or an empty signing key', () => {
    expect(first({}).members.size).toBe(1)
    expect(() => first({ roles: ['club_admin', 'root'] })).toThrow()
    expect(() => first({ accountId: 'not-a-uuid' })).toThrow()
    expect(() => first({ xPk: new Uint8Array(31) })).toThrow()
    const rec = (e: Partial<Parameters<typeof makeEntry>[2]>) => verifyRoster(club, rowsOf([makeEntry(club, null, { kind: 'recovery_key', accountId: NIL, roles: [], xPk: x.xPk, sPk: x.sPk, at: '', ...e }, x)]))
    expect(() => rec({ roles: ['club_admin'] })).toThrow()
    expect(() => rec({ sPk: new Uint8Array(0) })).toThrow()
  })
})
