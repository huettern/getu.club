import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api'
import { NOT_GRANTED } from '../names'
import { openPeople } from './data'
import { loadClub, unlockWithSheet } from './flow'
import * as k from './keys'
import { canon, makeEntry, type Roster } from './roster'
import { sheetText } from './sheet'
import { keyState, resetKeys } from './store'
import { accessText, buildGrant, enterSupport, feedbackSecret, feedbackWire, grantStatus, openFeedbackBox, openGrant, readGrants, supportSecret, untilAt, verifyLog } from './support'

// the built-in support key is the vectors' one (`support_x_pk`)
const { SUPPORT } = vi.hoisted(() => ({ SUPPORT: { pk: '' } }))
vi.mock('./keys', async (load) => ({ ...(await load<typeof import('./keys')>()), get SUPPORT_PK() { return SUPPORT.pk } }))
const v = JSON.parse(readFileSync(new URL('../../../../crypto/vectors/v1/support.json', import.meta.url), 'utf8'))
await k.loadSodium()
const h = (x: string) => k.unhex(x)
const grantCase = v.grant[0]
const club: string = grantCase.club_id
const grantMsg = (c: any) => k.cat('getu/v1/grant|', k.uuidBytes(c.club_id), canon(c.grant))
const wrapMsg = (c: any) => k.cat('getu/v1/grant-wrap|', k.uuidBytes(c.club_id), k.uuidBytes(c.grant_id), [c.scope], k.u32(c.epoch), k.hash(h(c.wrapped)))
const sk = h(v.grant_wrap[0].support_x_sk)
const supportPk: string = v.grant_wrap[0].support_x_pk
SUPPORT.pk = supportPk
const rows = (list: any[]) => list.map((e) => ({ seq: e.entry.seq, entry: h(e.canonical) }))
const anchor = (a: any) => ({ seq: a.seq, hash: h(a.hash) })

describe('support.json: grant and wraps', () => {
  it.each<any>(v.grant)('$name', (c: any) => {
    expect(k.verify(h(c.sig), grantMsg(c), h(c.signer_pk))).toBe(!c.fails)
    if (c.canonical) expect(k.hex(new TextEncoder().encode(canon(c.grant)))).toBe(c.canonical)
  })
  it.each<any>(v.grant_wrap.filter((c: any) => c.scope !== 131))('$name', (c: any) => {
    expect(k.verify(h(c.sig), wrapMsg(c), h(c.signer_pk))).toBe(c.name === 'grant_wrap_as_member_wrap' || !c.fails)
    if (!c.fails) expect(k.hex(k.boxSealOpen(h(c.wrapped).subarray(1), h(c.support_x_pk), h(c.support_x_sk)))).toBe(c.ck)
  })

  const signer = v.grant_wrap[0].signer_pk
  const roster = { members: new Map([['admin', { roles: ['club_admin'], sPk: signer, xPk: '', removed: false }]]), past: new Map(), crk: null, crkSeq: 0, head: null } as Roster
  const wraps = v.grant_wrap.filter((c: any) => !c.fails).map((c: any) => ({ scope: c.scope, epoch: c.epoch, wrapped: k.b64(h(c.wrapped)), sig: k.b64(h(c.sig)) }))
  const session = { clubId: club, clubName: 'TV Musterdorf', active: true, grant: k.b64(h(grantCase.canonical)), sig: k.b64(h(grantCase.sig)), signerAccountId: 'admin', wraps }
  const now = Date.parse('2026-03-01T12:00:00Z')
  const current = new Map([[1, 1], [2, 258]])
  const open = (s = session, at = now, cur = current, r = roster) => openGrant(s, r, cur, sk, at, supportPk)

  it('opens the wraps of a signed, running grant', () => {
    const o = open()
    expect([...o.held.keys()]).toEqual(['1.1', '2.258'])
    expect(k.hex(o.held.get('2.258')!)).toBe(v.grant_wrap[1].ck)
  })
  it('leaves out a wrap of another epoch and refuses the rest', () => {
    expect([...open(session, now, new Map([[1, 1], [2, 259]])).held.keys()]).toEqual(['1.1'])
    expect(() => open(session, Date.parse('2026-03-02T10:00:00Z'))).toThrow('bad_grant')
    expect(() => openGrant(session, roster, current, sk, now, '00'.repeat(32))).toThrow('bad_grant')
    expect(() => open(session, now, current, { ...roster, members: new Map() })).toThrow('bad_grant')
    for (const c of v.grant_wrap.filter((x: any) => x.fails && x.name !== 'grant_wrap_as_member_wrap' && x.name !== 'grant_wrap_wrong_grant'))
      expect(() => open({ ...session, wraps: [{ scope: c.scope, epoch: c.epoch, wrapped: k.b64(h(c.wrapped)), sig: k.b64(h(c.sig)) }] })).toThrow('bad_wrap')
  })

  it('builds a grant whose signatures and wraps verify', () => {
    const admin = k.newAccount('78eef7f4-7de5-a534-6e82-59533741a0f0')
    const ck = k.random(32)
    const grant = { grant_id: grantCase.grant.grant_id, reason: 'Plan prüfen', scopes: [1], support_pk: supportPk, until: untilAt(now, 24) }
    const b = buildGrant(club, grant, new Map([[1, { epoch: 4, ck }]]), admin)
    const mine = { ...roster, members: new Map([['admin', { roles: ['club_admin'], sPk: k.hex(admin.sPk), xPk: '', removed: false }]]) }
    const o = open({ ...session, ...b }, now, new Map([[1, 4]]), mine)
    expect(o.grant.until).toBe('2026-03-02T12:00:00Z')
    expect(k.hex(o.held.get('1.4')!)).toBe(k.hex(ck))
    expect(() => buildGrant(club, { ...grant, scopes: [131] }, new Map(), admin)).toThrow('bad_grant')
  })

  it('takes a sheet only for the built-in support key', () => {
    expect(k.hex(supportSecret(sheetText(sk), supportPk)!)).toBe(k.hex(sk))
    expect(supportSecret(sheetText(k.random(32)), supportPk)).toBeNull()
    expect(supportSecret(sheetText(sk), '')).toBeNull()
  })
})

describe.each(['grant_log', 'access_log'])('support.json: %s', (name) => {
  const log = v[name]
  const head = (seq: number) => `${seq}:${log.entries[seq - 1].hash}`
  const full = rows(log.entries)
  const pruned = rows(log.pruned.entries)

  it('verifies the chain and keeps a head that extends the stored one', () => {
    expect(verifyLog(full, null, head(3))).toMatchObject({ head: head(5), pruned: false })
    expect(verifyLog(pruned, anchor(log.pruned.anchor), head(2))).toMatchObject({ head: head(5), pruned: false })
    expect(verifyLog([], anchor(log.pruned.anchor), null).head).toBe(head(2))
  })
  it('takes the anchor for a stored head below it', () => {
    expect(verifyLog(pruned, anchor(log.pruned.anchor), head(1)).pruned).toBe(true)
  })
  it('refuses a fork, a truncation, a gap and a wrong anchor', () => {
    const forked = [...full.slice(0, 3), { seq: 4, entry: h(log.fork.canonical) }]
    expect(() => verifyLog(forked, null, head(4))).toThrow('fork')
    expect(() => verifyLog(full.slice(0, 3), null, head(5))).toThrow('fork')
    expect(() => verifyLog([], null, head(1))).toThrow('fork')
    expect(() => verifyLog(full.slice(1), null, null)).toThrow('bad_chain')
    expect(() => verifyLog(pruned, anchor(log.pruned.anchor_wrong_hash), null)).toThrow('bad_chain')
  })
})

describe('grant log entries', () => {
  const entries = v.grant_log.entries.map((e: any) => e.entry)
  // the admins' signing keys, from the roster entries of keys.json (the second admin signs grant 2); the roster rule itself is roster.ts's
  const past = new Map<string, string[]>()
  JSON.parse(readFileSync(new URL('../../../../crypto/vectors/v1/keys.json', import.meta.url), 'utf8'), (_, x) => {
    if (x?.account_id && x.s_pk && x.roles?.includes('club_admin')) past.set(x.account_id, [...(past.get(x.account_id) ?? []), x.s_pk])
    return x
  })
  const roster = { past } as unknown as Roster

  it('reads the grants and their ends, also after pruning', () => {
    const g = readGrants(club, entries, roster, false)
    expect(g.map((x) => grantStatus(x, Date.parse('2026-03-07T10:00:00Z')))).toEqual(['ended', 'expired', 'active'])
    expect(readGrants(club, entries.slice(2), roster, true)).toHaveLength(1)
  })
  it('refuses an unsigned grant, a second end and the end of an unknown grant', () => {
    expect(() => readGrants(club, entries, { past: new Map() } as unknown as Roster, false)).toThrow('bad_signature')
    expect(() => readGrants(club, [...entries, entries[2]], roster, false)).toThrow('bad_entry')
    expect(() => readGrants(club, entries.slice(2), roster, false)).toThrow('bad_entry')
  })
  it('names the page of a read', () => {
    expect(accessText({ account_name: 'Support Eins', method: 'GET', route: '/people', status: 200 })).toBe('Support (Support Eins) las Personen')
    expect(accessText({ account_name: 'S', method: 'PUT', route: '/plan', status: 403 })).toBe('Support (S) wurde abgewiesen: Trainingsplan')
  })
})

describe('support mode', () => {
  afterEach(() => (resetKeys(), vi.unstubAllGlobals(), vi.useRealTimers()))

  it('shows fields of a scope that was not granted as not granted, without opening them', () => {
    const f = { clubId: club, current: new Map(), held: new Map(), readOnly: [1, 2, 3], keyedAdmins: 2, granted: [1] }
    const [p] = openPeople(f, [{ id: 'p', name: 'x', firstName: 'Mia', firstNameCt: 'AAAA', lastName: 'Muster', lastNameCt: 'AAAA' }])
    expect([p.firstName, p.lastName, p.name]).toEqual([NOT_GRANTED, NOT_GRANTED, NOT_GRANTED])
  })
  it('sends nothing but reads and the way out, and forgets the keys when the grant ends', async () => {
    const fetch = vi.fn(async (_: string, o: { method: string }) => new Response(o.method === 'GET' ? '{"code":"support_inactive"}' : '', { status: o.method === 'GET' ? 403 : 200 }))
    vi.stubGlobal('fetch', fetch)
    const ck = k.random(32)
    resetKeys({ support: { clubName: 'TV Musterdorf', until: '2026-03-02T10:00:00Z' }, fields: { clubId: club, current: new Map(), held: new Map([['1.1', ck]]), readOnly: [1, 2, 3], keyedAdmins: 2, granted: [1] } })
    await expect(api.logoutAll()).rejects.toThrow('forbidden')
    await expect(api.openSupportSession('x')).rejects.toThrow('forbidden') // only DELETE is exempt on the session routes
    await expect(api.putClubKeys([])).rejects.toThrow('forbidden')
    expect(fetch).not.toHaveBeenCalled()
    await api.closeSupportSession()
    await expect(api.clubKeys()).rejects.toThrow('support_inactive')
    expect(ck.every((b) => b === 0)).toBe(true)
  })

  const me = { id: 'admin', accountId: '78eef7f4-7de5-a534-6e82-59533741a0f0', email: 'a@musterdorf.ch', club: { id: club }, roles: ['club_admin'] } as any
  const json = (body: unknown) => new Response(JSON.stringify(body))
  it('refuses to unlock or load the own club keys, and writes nothing to the device', async () => {
    const admin = k.newAccount(me.accountId)
    const amk = k.random(32)
    const rec = k.random(32)
    const e = makeEntry(club, null, { kind: 'member_added', accountId: admin.accountId, roles: ['club_admin'], xPk: admin.xPk, sPk: admin.sPk, at: '2026-01-01T00:00:00Z' }, admin)
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem })
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.endsWith('/account/key')
        ? json({ sealAmk: k.b64(k.sealAmk(amk, admin)), xPk: k.b64(admin.xPk), sPk: k.b64(admin.sPk), sig: k.b64(k.selfSig(admin)), unlocks: [{ method: 'recovery', methodId: '', wrapped: k.b64(k.wrapAmk(k.recoveryWrapKey(rec), amk, admin.accountId, 'recovery')) }] })
        : url.endsWith('/club/roster') ? json({ entries: [{ seq: 1, entry: e.entry, sig: e.sig }], todo: [] }) : json({ scopes: [], wraps: [], keyedAdmins: 2 })))
    const fields = { clubId: club, current: new Map(), held: new Map(), readOnly: [1, 2, 3], keyedAdmins: 2, granted: [1] }
    resetKeys({ support: { clubName: 'TV Musterdorf', until: '2999-01-01T00:00:00Z' }, fields })
    await expect(unlockWithSheet(me, sheetText(rec))).rejects.toThrow('support_session')
    await expect(loadClub(me)).rejects.toThrow('support_session')
    expect(keyState().acct).toBeUndefined()
    expect(keyState().fields).toBe(fields)
    expect(setItem).not.toHaveBeenCalled()
  })

  it.each(['timer', 'waking tab'])('drops the scope keys when the grant runs out (%s)', async (how) => {
    const admin = k.newAccount(me.accountId)
    const e = makeEntry(club, null, { kind: 'member_added', accountId: admin.accountId, roles: ['club_admin'], xPk: admin.xPk, sPk: admin.sPk, at: '2026-01-01T00:00:00Z' }, admin)
    const now = Date.parse('2026-03-01T12:00:00Z')
    vi.useFakeTimers({ now })
    const doc = new EventTarget()
    vi.stubGlobal('document', doc)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/club/roster') ? json({ entries: [{ seq: 1, entry: e.entry, sig: e.sig }], todo: [] }) : json({ scopes: [{ scope: 1, epoch: 1 }], wraps: [], keyedAdmins: 2 }))))
    const ck = k.random(32)
    const b = buildGrant(club, { grant_id: grantCase.grant.grant_id, reason: 'x', scopes: [1], support_pk: supportPk, until: untilAt(now, 1) }, new Map([[1, { epoch: 1, ck }]]), admin)
    await enterSupport({ clubId: club, clubName: 'TV Musterdorf', active: true, signerAccountId: admin.accountId, ...b }, sk.slice(), now)
    const held = keyState().fields!.held.get('1.1')!
    expect(k.hex(held)).toBe(k.hex(ck))
    if (how === 'timer') vi.advanceTimersByTime(3600_000)
    else (vi.setSystemTime(now + 7200_000), doc.dispatchEvent(new Event('visibilitychange')))
    expect(keyState().support?.ended).toBe(true)
    expect(keyState().fields).toBeUndefined()
    expect(held.every((x) => x === 0)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('sealed feedback', () => {
  const [textCase, shotCase, wrongKey] = v.feedback
  const pk: string = textCase.feedback_x_pk
  const open = (t: string) => new TextDecoder().decode(openFeedbackBox(k.unb64(t), h(textCase.feedback_x_sk)))

  it('opens the vector boxes and refuses another key or suite', () => {
    for (const c of [textCase, shotCase]) expect(k.hex(openFeedbackBox(h(c.sealed), h(c.feedback_x_sk)))).toBe(c.plaintext)
    expect(() => openFeedbackBox(h(wrongKey.sealed), h(wrongKey.feedback_x_sk))).toThrow()
    expect(() => openFeedbackBox(h('02' + textCase.sealed.slice(2)), h(textCase.feedback_x_sk))).toThrow('unknown_suite')
  })
  it('takes only the secret of the built-in key', () => {
    expect(k.hex(feedbackSecret(` ${textCase.feedback_x_sk.toUpperCase()} `, pk)!)).toBe(textCase.feedback_x_sk)
    expect(feedbackSecret(wrongKey.feedback_x_sk, pk)).toBeNull()
    expect(feedbackSecret('nonsense', pk)).toBeNull()
    expect(feedbackSecret(textCase.feedback_x_sk, '')).toBeNull()
  })
  it('sends no plaintext when the key is set', async () => {
    const body = { kind: 'bug' as const, text: textCase.text as string }
    const jpeg = btoa('jpeg-bytes')
    const wire: any = await feedbackWire(body, jpeg, pk)
    expect(Object.keys(wire).sort()).toEqual(['kind', 'screenshotSealed', 'textSealed'])
    expect(JSON.stringify(wire)).not.toContain(jpeg)
    expect(open(wire.textSealed)).toBe(textCase.text)
    expect(open(wire.screenshotSealed.data)).toBe('jpeg-bytes')
    expect(await feedbackWire(body, jpeg, '')).toEqual({ ...body, screenshot: { type: 'image/jpeg', data: jpeg } })
  })
})
