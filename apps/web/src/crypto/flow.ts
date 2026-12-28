import { api, ApiError, Me, RegistrationBody, RosterTodo } from '../api'
import * as k from './keys'
import { makeEntry, NIL, ownKeyProblem, rowsOf, scopesOf, signerRule, verifyRoster, type Roster } from './roster'
import type { FieldKeys } from './fields'
import { parseSheet, sheetText } from './sheet'
import { askUnlock, clubSession, keySession, keyState, resetKeys, setKeyState } from './store'

// The steps of the key flows: derive, set up, unlock, and the club's keys and roster. The UI is in KeyBar.tsx and Schluessel.tsx; the primitives are in keys.ts.
const NO_ID = new Uint8Array()
export class KdfRefused extends Error {}
/** A support session holds the grant's scope keys only (ADR 0024): the own keys stay locked and nothing about the club is written to the device. */
const notInSupport = () => {
  if (keyState().support) throw new Error('support_session')
}
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
const need = () => keyState().acct ?? (() => { throw new Error('locked') })()

async function derivePassword(email: string, password: string) {
  await k.loadSodium()
  const p = await api.prelogin(email.trim())
  const kdf = { salt: k.unb64(p.salt), ops: p.opsLimit, mem: p.memLimit }
  if (!k.kdfOk(kdf)) throw new KdfRefused()
  return k.derive(password, kdf)
}

/** Derive, then log in with `auth_key`; the keys stay for `settleKeys`. */
export async function login(email: string, password: string) {
  const d = await derivePassword(email, password)
  const me = await api.login(email.trim(), k.b64(d.authKey))
  resetKeys({ pending: d })
  return me
}

/** A new password: a fresh salt and the default parameters, sent as a verifier (`PasswordVerifier`). */
function newVerifier(password: string) {
  const kdf = { salt: k.random(16), ops: k.MIN_OPS, mem: k.MIN_MEM }
  const d = k.derive(password, kdf)
  return { d, verifier: { salt: k.b64(kdf.salt), opsLimit: kdf.ops, memLimit: kdf.mem, authKey: k.b64(d.authKey) } }
}

export async function acceptInvite(token: string, password: string) {
  await k.loadSodium()
  const { d, verifier } = newVerifier(password)
  const me = await api.acceptInvite(token, { password: verifier })
  resetKeys({ pending: d })
  return me
}

/** The first account and club (ADR 0026): like an accepted invite, the password stays on this device. */
export async function register(token: string, password: string, rest: Omit<RegistrationBody, 'password'>) {
  await k.loadSodium()
  const { d, verifier } = newVerifier(password)
  const me = await api.completeRegistration(token, { ...rest, password: verifier })
  resetKeys({ pending: d })
  return me
}

/** `auth_key` of the typed password, for requests that ask for it again. */
export const currentAuthKey = async (login: string, password: string) => k.b64((await derivePassword(login, password)).authKey)

/**
 * «Passwort ändern» (crypto spec §4.4): the account key is opened with the old password and goes to `PUT /account/password` wrapped under the new one, in the request that
 * carries the new verifier, so the server keeps the old pair or takes the new one. A wrong old password sends nothing.
 */
export async function changePassword(me: Me, oldPassword: string, newPassword: string) {
  notInSupport()
  const login = me.email ?? me.username
  if (!login || !me.accountId) throw new Error('no_email')
  const old = await derivePassword(login, oldPassword)
  const row = (await api.accountKey()).unlocks.find((u) => u.method === 'password')
  if (!row) throw new Error('recovery_needed')
  let amk: Uint8Array
  try {
    amk = k.unwrapAmk(old.unlockKey, me.accountId, 'password', NO_ID, k.unb64(row.wrapped))
  } catch {
    throw new Error('wrong_password')
  }
  const { d, verifier } = newVerifier(newPassword)
  await api.changePassword({ currentAuthKey: k.b64(old.authKey), password: verifier, wrapped: k.b64(k.wrapAmk(d.unlockKey, amk, me.accountId, 'password')) })
}

function open(accountId: string, key: Awaited<ReturnType<typeof api.accountKey>>, amk: Uint8Array, live: () => boolean) {
  const a = k.openAmk(amk, accountId, k.unb64(key.sealAmk))
  if (k.hex(a.xPk) !== k.hex(k.unb64(key.xPk)) || k.hex(a.sPk) !== k.hex(k.unb64(key.sPk)) || !k.selfSigOk(accountId, a.xPk, a.sPk, k.unb64(key.sig))) throw new Error('key_mismatch')
  notInSupport()
  if (live()) setKeyState({ acct: a, amk, pending: undefined, recoveryNeeded: false, error: undefined })
}

/** Set on this device while an account sheet is shown and not yet confirmed (never the sheet itself): the next unlock makes a new one. */
const unsavedSheet = (accountId: string) => `getu.sheetUnsaved.${accountId}`
function showSheet(accountId: string, rec: Uint8Array) {
  localStorage.setItem(unsavedSheet(accountId), '1')
  return { club: false, text: sheetText(rec) }
}
export function sheetSaved(accountId?: string) {
  if (accountId && !keyState().sheet?.club) localStorage.removeItem(unsavedSheet(accountId))
  setKeyState({ sheet: undefined })
}

/** First setup, or the replacement after a reset: a new key pair, a password row and a recovery row, and the sheet to show once. */
async function setup(accountId: string, d: k.Derived, live: () => boolean) {
  notInSupport()
  const a = k.newAccount(accountId)
  const amk = k.random(32)
  const rec = k.random(32)
  await api.putAccountKey({
    suite: k.SUITE, xPk: k.b64(a.xPk), sPk: k.b64(a.sPk), sig: k.b64(k.selfSig(a)), sealAmk: k.b64(k.sealAmk(amk, a)), currentAuthKey: k.b64(d.authKey),
    unlocks: [
      { method: 'password', methodId: '', wrapped: k.b64(k.wrapAmk(d.unlockKey, amk, accountId, 'password')) },
      { method: 'recovery', methodId: '', wrapped: k.b64(k.wrapAmk(k.recoveryWrapKey(rec), amk, accountId, 'recovery')) },
    ],
  })
  if (live()) setKeyState({ acct: a, amk, pending: undefined, recoveryNeeded: false, error: undefined, sheet: showSheet(accountId, rec) })
}

let settling: { done: Promise<void>; live: () => boolean } | undefined
/** After a login or an accepted link: set up the account key, or open it with the password just typed. Rejects with the reason; the caller shows it. */
export function settleKeys(me: Me) {
  const { pending, acct } = keyState()
  // While acting as a person no key is set up (ADR 0025); the real person's next own view does it.
  if (!pending || acct || me.actingBy) return Promise.resolve()
  if (settling?.live()) return settling.done // Never the promise of an earlier session: it writes nothing into this one.
  const live = keySession()
  const done: Promise<void> = run(me, pending, live, true).finally(() => { if (settling?.done === done) settling = undefined })
  settling = { done, live }
  return done
}
/** `verified`: the keys come from a login or an accepted link, so the server has checked the password; only those may replace a removed password row. */
async function run(me: Me, pending: k.Derived, live: () => boolean, verified = false) {
  if (!me.accountId) throw new Error('no_account_id')
  await k.loadSodium()
  let key = await api.accountKey().catch((e) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e)))
  if (!key) {
    try {
      return await setup(me.accountId, pending, live)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'password_upgrade_required') {
        // The mail is the way forward: the client never sends the password. `passwordResetEnabled` is false while the server cannot send it.
        const mails = !!me.email && !!(await api.loginPage().catch(() => null))?.passwordResetEnabled
        const sent = mails && (await api.passwordReset(me.email!).then(() => true, () => false))
        throw new Error(sent ? 'upgrade' : 'upgrade_no_mail')
      }
      if (!(e instanceof ApiError && e.code === 'key_exists')) throw e
      key = await api.accountKey() // A parallel setup won: open its key.
    }
  }
  const row = key.unlocks.find((u) => u.method === 'password')
  if (!row) {
    if (live()) setKeyState(verified ? { recoveryNeeded: true, pending } : { recoveryNeeded: true })
    return
  }
  open(me.accountId, key, k.unwrapAmk(pending.unlockKey, me.accountId, 'password', NO_ID, k.unb64(row.wrapped)), live)
  // A failure leaves the flag for the next unlock: this one has worked.
  if (live() && localStorage.getItem(unsavedSheet(me.accountId))) await newSheet(me, true).catch(() => {})
}

/** After a reload: the password opens the key again. A wrong password rejects and leaves nothing behind. */
export async function unlockWithPassword(me: Me, password: string) {
  if (!me.email) throw new Error('no_email')
  const live = keySession()
  await run(me, await derivePassword(me.email, password), live)
}

/**
 * The recovery sheet opens the key; after a reset the password row is written again, so the new password opens it from now on. After a reload no password is in memory:
 * `password` is then needed, and only the server can judge it (`PUT /account/password`, a change to the same password). Rejects on a sheet or password that does not match.
 */
export async function unlockWithSheet(me: Me, text: string, password?: string) {
  notInSupport()
  const live = keySession()
  await k.loadSodium()
  const secret = parseSheet(text)
  const key = await api.accountKey()
  const row = key.unlocks.find((u) => u.method === 'recovery')
  if (!secret || !row || !me.accountId) throw new Error('bad_sheet')
  const amk = k.unwrapAmk(k.recoveryWrapKey(secret), me.accountId, 'recovery', NO_ID, k.unb64(row.wrapped))
  const { pending } = keyState()
  if (!key.unlocks.some((u) => u.method === 'password')) {
    const wrapped = (unlockKey: Uint8Array) => k.b64(k.wrapAmk(unlockKey, amk, me.accountId!, 'password'))
    if (pending) await api.putUnlock({ method: 'password', methodId: '', wrapped: wrapped(pending.unlockKey) })
    else {
      if (!me.email || !password) throw new Error('password_needed')
      const typed = await derivePassword(me.email, password)
      const { d, verifier } = newVerifier(password)
      await api.changePassword({ currentAuthKey: k.b64(typed.authKey), password: verifier, wrapped: wrapped(d.unlockKey) })
    }
  }
  open(me.accountId, key, amk, live)
  localStorage.removeItem(unsavedSheet(me.accountId)) // Whoever typed the sheet has it.
}

/** After a reset without the sheet: a new key pair; a club admin has to share the club keys again. */
export async function newKeyAfterReset(me: Me, password?: string) {
  notInSupport()
  const live = keySession()
  // After a reload the typed password is derived again; `PUT /account/key` refuses a wrong one.
  const pending = keyState().pending ?? (me.email && password ? await derivePassword(me.email, password) : null)
  if (!pending || !me.accountId) throw new Error('password_needed')
  await setup(me.accountId, pending, live)
}

/** A new account recovery sheet; the old one stops working. */
export async function newSheet(me: Me, renewed = false) {
  notInSupport()
  const { amk } = keyState()
  if (!amk || !me.accountId) throw new Error('locked')
  const rec = k.random(32)
  const live = keySession()
  await api.putUnlock({ method: 'recovery', methodId: '', wrapped: k.b64(k.wrapAmk(k.recoveryWrapKey(rec), amk, me.accountId, 'recovery')) })
  if (live()) setKeyState({ sheet: { ...showSheet(me.accountId, rec), renewed } })
}

// ---- the club ----
const headKey = (clubId: string) => `getu.roster.${clubId}`
const storedHead = (clubId: string) => JSON.parse(localStorage.getItem(headKey(clubId)) ?? 'null') as Roster['head']

/** ADR 0023: per club, the highest epoch of a wrap this device opened under the first rule of spec §6.2. Plain local storage, never cleared at logout, never lowered. */
const floorKey = (clubId: string) => `getu.epochFloor.${clubId}`
export const readFloor = (clubId: string): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(floorKey(clubId)) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

type Keys = Awaited<ReturnType<typeof api.clubKeys>>
/** `readOnly`: scopes whose current epoch is below this device's floor (ADR 0023): reading goes on, nothing of the scope is sealed or sent. */
export type ClubCtx = { roster: Roster; keys: Keys; todo: RosterTodo[]; crkAt: string | null; readOnly: number[] }
/** The verified roster (throws RosterError on a fork, a truncation or a bad chain) and the admin's todo. */
async function loadRoster(me: Me) {
  const clubId = me.club!.id
  const r = await api.roster()
  const roster = verifyRoster(clubId, rowsOf(r.entries), storedHead(clubId))
  notInSupport()
  if (roster.head) localStorage.setItem(headKey(clubId), JSON.stringify(roster.head))
  return { roster, todo: r.todo, crkAt: r.entries.find((x) => x.seq === roster.crkSeq)?.createdAt ?? null }
}

type Stored = Keys['wraps'][number]
const wrapOf = (w: Stored): k.Wrap => ({ scope: w.scope, epoch: w.epoch, accountId: w.accountId, wrapped: k.unb64(w.wrapped), sig: k.unb64(w.sig) })
const currentOf = (keys: Keys, scope: number) => keys.scopes.find((s) => s.scope === scope)?.epoch ?? 0
/** Opens one of the caller's own wraps by the signer rule of spec §6.2 (the epoch is judged against the scope's current epoch from `GET /club/keys`). Throws `WrapRefused`. */
const openOwn = (me: Me, roster: Roster, keys: Keys, w: Stored, as: { xPk: Uint8Array; xSk: Uint8Array } = need()) =>
  k.openWrap(me.club!.id, wrapOf(w), (ok) => signerRule(roster, w.signerAccountId, w.scope, w.epoch, currentOf(keys, w.scope), ok), as)
/** A wrap that does not open is skipped, so the other admins' wraps still work. */
const tryOpen = (me: Me, roster: Roster, keys: Keys, w: Stored, as?: { xPk: Uint8Array; xSk: Uint8Array }) => {
  try {
    return openOwn(me, roster, keys, w, as)
  } catch {
    return null
  }
}

/** Raises the floor from the wraps opened under the first rule (a current admin's wrap at the current epoch or above) and stores it before any key is used. */
function raiseFloor(me: Me, roster: Roster, keys: Keys) {
  const clubId = me.club!.id
  const floor = readFloor(clubId)
  let up = false
  for (const w of keys.wraps) {
    if (w.accountId !== need().accountId || w.scope < 1 || w.scope > 3 || w.epoch < currentOf(keys, w.scope) || w.epoch <= (floor[w.scope] ?? 0)) continue
    if (tryOpen(me, roster, keys, w)) (floor[w.scope] = w.epoch, (up = true))
  }
  notInSupport()
  if (up) localStorage.setItem(floorKey(clubId), JSON.stringify(floor))
  return floor
}

/** Loads the club and applies the floor: a scope below it is reloaded once (a rotation can land between the server's two queries), then stays read-only. */
export async function loadClub(me: Me): Promise<ClubCtx> {
  const live = clubSession(me.club!.id)
  let keys = await api.clubKeys()
  let { roster, todo, crkAt } = await loadRoster(me)
  let floor = raiseFloor(me, roster, keys)
  const below = (ks: Keys) => ks.scopes.filter((s) => s.scope <= 3 && s.epoch < (floor[s.scope] ?? 0)).map((s) => s.scope)
  if (below(keys).length) {
    keys = await api.clubKeys()
    ;({ roster, todo, crkAt } = await loadRoster(me))
    floor = raiseFloor(me, roster, keys)
  }
  const ctx = { roster, keys, todo, crkAt, readOnly: below(keys) }
  notInSupport()
  if (live()) setKeyState({ fields: fieldKeysOf(me, ctx) })
  return ctx
}

/**
 * The keys to seal a save with while this tab holds none of the club's: in a club with keys it asks for the unlock first, so nothing goes out in plaintext.
 * Rejects when the dialog is closed, or when no admin has released this person yet; with `sendUnreleased` such a person saves as before, without a question.
 * A club without keys saves as before.
 */
export async function keysForWrite(sendUnreleased = false) {
  const { scopes, wraps } = await api.clubKeys()
  if (!scopes.length) return keyState().fields
  const me = await api.me()
  // Also while acting: `accountId` is the account that is logged in, whose wraps these are.
  if (sendUnreleased && !wraps.some((w) => w.accountId === me.accountId)) return keyState().fields
  // Another tab can switch the club or the view while the dialog waits: the form's values must not be sealed with other keys.
  const same = clubSession(me.club!.id)
  const who = (m: Me) => [m.club?.id, m.accountId, m.id, m.actingRole].join()
  await askUnlock()
  if (who(await api.me()) !== who(me)) throw new Error('club_changed')
  await loadClub(me)
  if (!same()) throw new Error('club_changed')
  const { fields } = keyState()
  if (!fields?.held.size) throw new Error('not_released')
  return fields
}

/** What the data layer seals and opens with: every held key, the current ones opened under the first rule (spec §6.2), `bk_js`, the floor and the keyed admins. */
function fieldKeysOf(me: Me, c: ClubCtx): FieldKeys {
  const held = heldKeys(me, c)
  return {
    clubId: me.club!.id,
    current: new Map([...currentKeys(c, held)].filter(([s]) => s <= 3).map(([s, h]) => [s, { epoch: h.epoch, ck: h.ck }])),
    held: new Map(held.map((h) => [`${h.scope}.${h.epoch}`, h.ck])),
    bk: held.find((h) => h.scope === 131)?.ck,
    readOnly: c.readOnly,
    // A person without any key is not released yet, which the save gate handles on its own.
    required: held.length ? c.keys.scopes.map((s) => s.scope).filter((s) => scopesOf(me.roles).includes(s)) : [],
    keyedAdmins: c.keys.keyedAdmins,
  }
}
export const ownKeyWarning = (c: ClubCtx) => ownKeyProblem(c.roster, need())

/** Every key of the caller's own wraps that opens: scope and epoch to key (spec §6.4: older epochs too, for member wraps and a new club recovery key). */
function heldKeys(me: Me, c: ClubCtx) {
  const out: { scope: number; epoch: number; ck: Uint8Array }[] = []
  for (const w of c.keys.wraps) {
    const ck = w.accountId === need().accountId ? tryOpen(me, c.roster, c.keys, w) : null
    if (ck) out.push({ scope: w.scope, epoch: w.epoch, ck })
  }
  return out
}
const currentKeys = (c: ClubCtx, held: ReturnType<typeof heldKeys>) => new Map(held.filter((h) => h.epoch === currentOf(c.keys, h.scope)).map((h) => [h.scope, h]))

/**
 * One key wrapped to every member of the roster who is entitled to the scope, and to the club recovery key. What still waits in `todo` is left out (ADR 0028):
 * no wrap to a key that is to change or an account that is to go, and for a role change only the scopes that both role sets give.
 */
function wrapsOf(clubId: string, { roster, todo }: ClubCtx, scope: number, epoch: number, ck: Uint8Array, signer: k.Account) {
  const waits = (id: string) => todo.some((t) => t.accountId === id && (t.action === 'key' || t.action === 'remove' || (t.action === 'role' && !scopesOf(t.roles).includes(scope))))
  const ws = [...roster.members].filter(([id, m]) => !m.removed && scopesOf(m.roles).includes(scope) && !waits(id)).map(([id, m]) => k.makeWrap(clubId, scope, epoch, id, k.unhex(m.xPk), ck, signer))
  return roster.crk ? [...ws, k.makeWrap(clubId, scope, epoch, null, k.unhex(roster.crk), ck, signer)] : ws
}

const SCOPES = [1, 2, 3, 131]
/**
 * Sends the wraps `build` makes from the club as it is now. A 409 `roster_stale` or `key_epoch_stale` (the roster or a rotation moved) reads both again and sends once more;
 * a replacement of the club recovery key whose own `recovery_key` entry is no longer the latest stops with `sheet_void` and rebuilds nothing (ADR 0023 decision 2).
 */
async function putWraps(me: Me, build: (c: ClubCtx) => k.Wrap[], replacing?: string, force = false) {
  let c = await loadClub(me)
  for (let i = 0; ; i++) {
    if (replacing && c.roster.crk !== replacing) throw new Error('sheet_void')
    const ws = build(c)
    if (!ws.length) return
    if (!force && ws.some((w) => c.readOnly.includes(w.scope))) throw new Error('read_only') // never seal below the floor (ADR 0023); only «Schlüssel erneuern» passes `force`
    try {
      return await api.putClubKeys(ws.map((w) => ({ scope: w.scope, epoch: w.epoch, accountId: w.accountId, wrapped: k.b64(w.wrapped), sig: k.b64(w.sig) })))
    } catch (err) {
      if (i === 1 || !(err instanceof ApiError && (err.code === 'roster_stale' || err.code === 'key_epoch_stale'))) throw err
      c = await loadClub(me)
    }
  }
}

type NewEntry = Parameters<typeof makeEntry>[2]
/** Appends on the head it has just read; once more when another admin was faster (409 `roster_stale`). A function judges each freshly read roster; null appends nothing. */
async function append(me: Me, e: NewEntry | ((roster: Roster) => NewEntry | null), signer: Pick<k.Account, 'sSk'> = need()) {
  for (let i = 0; ; i++) {
    const { roster } = await loadRoster(me)
    const entry = typeof e === 'function' ? e(roster) : e
    if (!entry) return
    const x = makeEntry(me.club!.id, roster.head, entry, signer)
    try {
      return await api.appendRoster(x.entry, x.sig)
    } catch (err) {
      if (i === 1 || !(err instanceof ApiError && err.code === 'roster_stale')) throw err
    }
  }
}

/** The next epochs of the scopes, one request each (the server takes only current + 1), wrapped to the entitled members and the club recovery key (spec §6.4). */
export async function rotate(me: Me, scopes: number[], force = false) {
  for (const s of scopes.filter((x) => x !== 131)) await putWraps(me, (c) => (currentOf(c.keys, s) ? wrapsOf(me.club!.id, c, s, currentOf(c.keys, s) + 1, k.random(32), need()) : []), undefined, force)
}
/** After an entry that marks rotation (spec §6.4: the appending client creates the next epochs itself). */
export const rotatePending = async (me: Me) => rotate(me, (await api.clubKeys()).scopes.filter((s) => s.rotate).map((s) => s.scope))

/**
 * «Schlüssel erneuern» (ADR 0023): for each read-only scope creates next epochs one at a time, at most floor − current of them, and stops at the first error.
 * A key created here is fresh, so its number does not matter for confidentiality.
 */
export async function renewKeys(me: Me) {
  const c = await loadClub(me)
  const floor = readFloor(me.club!.id)
  for (const s of c.readOnly) for (let n = floor[s] - currentOf(c.keys, s); n > 0; n--) await rotate(me, [s], true)
}

/**
 * The first admin sets the club up: the roster with themself, the club recovery key, then every scope's first key. Each step runs only when its result is
 * missing, so a failed run is finished by running it again. The club recovery sheet is shown before its entry is appended and withdrawn when the append fails.
 */
export async function setupClub(me: Me) {
  const a = need()
  const live = clubSession(me.club!.id)
  let { roster, keys } = await loadClub(me)
  if (roster.head && !roster.members.has(a.accountId)) throw new Error('already_set_up')
  if (!roster.head) {
    await append(me, { kind: 'member_added', accountId: a.accountId, roles: ['club_admin'], xPk: a.xPk, sPk: a.sPk, at: now() })
    roster = (await loadRoster(me)).roster
  }
  if (!roster.crk) {
    await newCrkEntry(me, live)
    roster = (await loadRoster(me)).roster
  }
  const missing = SCOPES.filter((s) => !keys.scopes.some((x) => x.scope === s))
  if (missing.length) await putWraps(me, (c) => missing.filter((s) => !c.keys.scopes.some((x) => x.scope === s)).flatMap((s) => wrapsOf(me.club!.id, c, s, 1, k.random(32), a)))
}

/** A new club recovery key as a `recovery_key` entry. The sheet is shown before the append and withdrawn when it fails: a key that never landed must not be printed. */
async function newCrkEntry(me: Me, live: () => boolean) {
  if (!live()) throw new Error('locked') // The sheet could not be shown, so no key is added.
  const crk = k.boxKeypair()
  const { sPk, sSk } = k.crkSigner(crk.privateKey)
  k.wipe(sSk)
  setKeyState({ sheet: { club: true, text: sheetText(crk.privateKey) } })
  try {
    await append(me, { kind: 'recovery_key', accountId: NIL, roles: [], xPk: crk.publicKey, sPk, at: now() })
  } catch (e) {
    if (live()) setKeyState({ sheet: undefined })
    throw e
  }
  return k.hex(crk.publicKey)
}

/**
 * Signs the roster entry for one `todo` item (after verifying the member's key self-signature), then wraps every key it holds of the scopes they are entitled to
 * to that member only (all of them for `add` and `key`, the newly gained ones for `role`, older epochs too, spec §6.4), and creates the next epochs when the entry marks rotation.
 */
export async function approve(me: Me, t: RosterTodo) {
  const a = need()
  const c = await loadClub(me)
  const m = c.roster.members.get(t.accountId)
  if (t.action === 'add' || t.action === 'key') {
    if (!t.xPk || !t.sPk || !t.sig || !k.selfSigOk(t.accountId, k.unb64(t.xPk), k.unb64(t.sPk), k.unb64(t.sig))) throw new Error('bad_member_key')
  } else if (!m) throw new Error('not_in_roster')
  const xPk = t.xPk ? k.unb64(t.xPk) : k.unhex(m!.xPk)
  const sPk = t.sPk ? k.unb64(t.sPk) : k.unhex(m!.sPk)
  const kind = { add: 'member_added', key: 'key_changed', role: 'role_changed', remove: 'member_removed' }[t.action]
  await append(me, { kind, accountId: t.accountId, roles: t.action === 'remove' ? [] : t.roles, at: now(), xPk, sPk })
  if (t.action !== 'remove') {
    const had = t.action === 'role' ? scopesOf(m!.roles) : []
    const want = scopesOf(t.roles).filter((s) => !had.includes(s))
    if (want.length) await putWraps(me, (x) => heldKeys(me, x).filter((h) => want.includes(h.scope)).map((h) => k.makeWrap(me.club!.id, h.scope, h.epoch, t.accountId, xPk, h.ck, a)))
  }
  await rotatePending(me)
}

/** Switches platform escrow on: the club recovery sheet gives `crk.sk`, which must match the roster's club recovery key. */
export async function escrowOn(me: Me, text: string) {
  await k.loadSodium()
  const sk = parseSheet(text)
  const c = await loadClub(me)
  if (!sk || !k.ESCROW_PK || !c.roster.crk || k.hex(k.scalarBase(sk)) !== c.roster.crk) throw new Error('bad_sheet')
  const { sealed, sig } = k.sealEscrow(me.club!.id, sk, k.unhex(k.ESCROW_PK), need())
  await api.putEscrow(k.b64(sealed), k.b64(sig))
}

/** Stored epochs the caller holds a key of that the club recovery key has no wrap of. */
const crkGaps = (c: ClubCtx) => c.keys.wraps.filter((w) => w.accountId !== null && !c.keys.wraps.some((x) => x.accountId === null && x.scope === w.scope && x.epoch === w.epoch))
export const crkIncomplete = (c: ClubCtx) => !!c.roster.crk && crkGaps(c).length > 0

/**
 * Wraps every key the caller holds, of any epoch and scope 131 too, to the latest `crk.pk` of the roster (never one the server named). The server stores a wrap that lacks, replaces an older one
 * and drops the rest without an error, so this is also the resume of a replacement (ADR 0021 decision 3). A source wrap opens by the signer rule of spec §6.2 (a former admin's only below the current epoch).
 */
export async function wrapCrk(me: Me, replacing?: string) {
  await putWraps(me, (c) => (c.roster.crk ? heldKeys(me, c).map((h) => k.makeWrap(me.club!.id, h.scope, h.epoch, null, k.unhex(c.roster.crk!), h.ck, need())) : []), replacing)
}

/**
 * Replaces the club recovery key (ADR 0021 decision 3), each step resumable by running it again: 1 a new `recovery_key` entry (the server marks scopes 1 to 3 for rotation); 2 every held epoch to the new
 * key; 3 the next epochs of 1 to 3 (even where another admin created one: it may have wrapped to the old key). `resume`: step 1 is done. Step 2 stops with `sheet_void` when another admin replaced the key meanwhile.
 */
async function replaceCrk(me: Me, resume: boolean, live: () => boolean) {
  const crk = resume ? (await loadRoster(me)).roster.crk! : await newCrkEntry(me, live)
  await wrapCrk(me, crk)
  await rotate(me, [1, 2, 3])
}

/** Replaces the club recovery key for another reason (a lost or exposed sheet), only while escrow is off; with escrow on the switch-off below does it. */
export async function replaceRecoveryKey(me: Me) {
  notInSupport()
  const live = clubSession(me.club!.id)
  const { escrowAt } = await api.clubKeys()
  if (escrowAt) throw new Error('escrow_on')
  await replaceCrk(me, false, live)
}

/**
 * Switches escrow off (spec §7): the platform may have kept the box, so steps 1 to 3 of `replaceCrk` run first and the row is deleted last, so a failure leaves escrow on and the button works again.
 * A `recovery_key` entry newer than `escrowAt` is step 1 done (an unfinished switch-off): the wraps are sent again, then the rest.
 */
export async function escrowOff(me: Me) {
  const live = clubSession(me.club!.id)
  const c = await loadClub(me)
  const { escrowAt } = c.keys
  if (!escrowAt) return
  await replaceCrk(me, !!c.crkAt && Date.parse(c.crkAt) > Date.parse(escrowAt), live)
  await api.deleteEscrow()
}

/**
 * For an admin whose account key is new and who has only the club recovery sheet (spec §7, ADR 0028), each step safe to repeat: release the own key with `crk_s`,
 * create the epochs that release asks for, wrap what the sheet opens to the own account, and load the club from those wraps. Nothing opened with the sheet is kept.
 */
export async function recoverClubKeys(me: Me, text: string) {
  notInSupport()
  await k.loadSodium()
  const sk = parseSheet(text)
  if (!sk) throw new Error('bad_sheet')
  const a = need()
  const pk = k.scalarBase(sk)
  const crkS = k.crkSigner(sk)
  const check = (roster: Roster) => {
    if (roster.crk !== k.hex(pk)) throw new Error('bad_sheet')
  }
  try {
    await append(me, (roster) => {
      check(roster)
      const m = roster.members.get(a.accountId)
      if (!m || m.removed || !m.roles.includes('club_admin')) throw new Error('not_listed')
      if (!ownKeyProblem(roster, a)) return null
      if (!roster.crkS) throw new Error('old_sheet') // a sheet from before `crk_s` opens the keys but releases nothing
      return { kind: 'key_changed', accountId: a.accountId, roles: m.roles, xPk: a.xPk, sPk: a.sPk, at: now() }
    }, crkS)
    await rotatePending(me)
    await putWraps(me, (c) => {
      check(c.roster)
      const mine = (w: Stored) => c.keys.wraps.some((x) => x.accountId === a.accountId && x.scope === w.scope && x.epoch === w.epoch)
      return c.keys.wraps.filter((w) => w.accountId === null && !mine(w)).flatMap((w) => {
        const ck = tryOpen(me, c.roster, c.keys, w, { xPk: pk, xSk: sk })
        return ck ? [k.makeWrap(me.club!.id, w.scope, w.epoch, a.accountId, a.xPk, ck, a)] : []
      })
    })
    await loadClub(me)
  } finally {
    k.wipe(sk, crkS.sSk)
  }
}
