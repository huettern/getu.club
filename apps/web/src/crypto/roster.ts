import { b64, cat, hash, hex, sign, unhex, unb64, uuidBytes, verify, type Account } from './keys'

// The club roster (spec §6.3): an append-only, hash-chained, signed log of membership facts. Every client verifies it from the first entry.
export type Entry = { seq: number; prev_hash: string; kind: string; account_id: string; roles: string[]; at: string; x_pk: string; s_pk?: string }
export type Member = { roles: string[]; xPk: string; sPk: string; removed: boolean }
export type Roster = { members: Map<string, Member>; crk: string | null; crkS: string | null; crkSeq: number; past: Map<string, string[]>; head: { seq: number; hash: string } | null }
export class RosterError extends Error {
  constructor(public code: 'bad_chain' | 'bad_signature' | 'fork') {
    super(code)
  }
}
export const NIL = '00000000-0000-0000-0000-000000000000'
const ZERO = '0'.repeat(64)
const ROLES = ['coach', 'head_coach', 'club_admin', 'js_coach', 'participant']
const HEX64 = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const KINDS = ['member_added', 'role_changed', 'member_removed', 'key_changed', 'recovery_key']

/** Sorted keys, no spaces (spec §5). Every value of an entry is ASCII, so `JSON.stringify` is the RFC 8785 form. */
export const canon = (o: object) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
const rosterMsg = (clubId: string, entry: Uint8Array) => cat('getu/v1/roster|', uuidBytes(clubId), entry)
const bad = (code: RosterError['code'] = 'bad_chain') => new RosterError(code)

/** Field types of an entry; a recovery key entry has the nil account and no roles, and one of the old form no `s_pk` (stored clubs have such entries). */
const shapeOk = (e: Entry, recovery: boolean) =>
  !!e && typeof e === 'object' && Number.isInteger(e.seq) && typeof e.at === 'string' && HEX64.test(e.prev_hash) && HEX64.test(e.x_pk) && typeof e.kind === 'string' && KINDS.includes(e.kind) &&
  typeof e.account_id === 'string' && UUID.test(e.account_id) && Array.isArray(e.roles) && e.roles.every((r) => ROLES.includes(r)) &&
  Object.keys(e).every((x) => ['seq', 'prev_hash', 'kind', 'account_id', 'roles', 'at', 'x_pk', 's_pk'].includes(x)) &&
  (recovery && e.s_pk === undefined ? true : typeof e.s_pk === 'string' && HEX64.test(e.s_pk)) && (recovery ? e.account_id === NIL : e.account_id !== NIL) && (!recovery || !e.roles.length)

/**
 * The signer rule of spec §6.2 and ADR 0021 decision 1. `ok` checks the wrap's signature against one `ik_s.pk`. Scopes 1 to 3 at the current epoch or above need a signer who is a
 * club admin now; an older epoch and scope 131 also open for any key the signer had while an admin. `former`: the current epoch signed by such a former admin (skipped without a warning).
 */
export function signerRule(r: Roster, signerId: string, scope: number, epoch: number, current: number, ok: (pk: Uint8Array) => boolean): 'ok' | 'former' | 'no' {
  if (![1, 2, 3, 131].includes(scope)) return 'no'
  const m = r.members.get(signerId)
  if (m && !m.removed && m.roles.includes('club_admin') && ok(unhex(m.sPk))) return 'ok'
  const former = (r.past.get(signerId) ?? []).some((k) => ok(unhex(k)))
  if (scope >= 1 && scope <= 3 && epoch >= current) return former && epoch === current && current > 0 ? 'former' : 'no'
  return former ? 'ok' : 'no'
}

/** The club admins' signing keys of a verified roster. */
export const adminKeys = (r: Roster) => [...r.members.values()].filter((m) => !m.removed && m.roles.includes('club_admin')).map((m) => unhex(m.sPk))

const sameSet = (a: string[], b: string[]) => a.every((x) => b.includes(x)) && b.every((x) => a.includes(x))
/** The one entry `crk_s` may sign (spec §6.3, ADR 0028): a listed club admin's new key, with the same roles. */
function sheetRelease(r: Roster, e: Entry, sig: Uint8Array, msg: Uint8Array) {
  const m = r.members.get(e.account_id)
  return e.kind === 'key_changed' && !!m && !m.removed && m.roles.includes('club_admin') && sameSet(m.roles, e.roles) && !!r.crkS && verify(sig, msg, unhex(r.crkS))
}

/**
 * Verifies the whole chain and returns its state. `stored` is the head this client saw last: a chain that is shorter, or has another hash at that `seq`,
 * is a fork or truncation (RosterError `fork`). The signer of an entry is the club admin whose key verifies it (or `crk_s`, see `sheetRelease`); the first entry signs itself.
 */
export function verifyRoster(clubId: string, rows: { entry: Uint8Array; sig: Uint8Array }[], stored?: { seq: number; hash: string } | null): Roster {
  const r: Roster = { members: new Map(), crk: null, crkS: null, crkSeq: 0, past: new Map(), head: null }
  const hashes: string[] = []
  rows.forEach(({ entry, sig }, i) => {
    let e: Entry
    try {
      e = JSON.parse(new TextDecoder().decode(entry))
    } catch {
      throw bad()
    }
    const recovery = e?.kind === 'recovery_key'
    if (!shapeOk(e, recovery)) throw bad()
    if (canon(e) !== new TextDecoder().decode(entry) || e.seq !== i + 1 || e.prev_hash !== (r.head?.hash ?? ZERO) ) throw bad()
    const msg = rosterMsg(clubId, entry)
    const signers = i === 0 ? (e.kind === 'member_added' && e.roles.includes('club_admin') ? [unhex(e.s_pk!)] : []) : adminKeys(r)
    if (!signers.some((k) => verify(sig, msg, k)) && !sheetRelease(r, e, sig, msg)) throw bad('bad_signature')
    if (recovery) (r.crk = e.x_pk, r.crkS = e.s_pk ?? null, r.crkSeq = e.seq)
    else r.members.set(e.account_id, { roles: e.roles, xPk: e.x_pk, sPk: e.s_pk!, removed: e.kind === 'member_removed' })
    if (!recovery && e.kind !== 'member_removed' && e.roles.includes('club_admin')) r.past.set(e.account_id, [...(r.past.get(e.account_id) ?? []), e.s_pk!]) // every key the chain listed for an admin while they were one (ADR 0021)
    r.head = { seq: e.seq, hash: hex(hash(cat(unhex(e.prev_hash), entry))) }
    hashes.push(r.head.hash)
  })
  if (stored && hashes[stored.seq - 1] !== stored.hash) throw bad('fork')
  return r
}

export const rowsOf = (list: { entry: string; sig: string }[]) => list.map((x) => ({ entry: unb64(x.entry), sig: unb64(x.sig) }))

/** A signed entry on top of `head`. `at` comes from the caller, so no test reads the clock. */
export function makeEntry(clubId: string, head: Roster['head'], e: { kind: string; accountId: string; roles: string[]; xPk: Uint8Array; sPk?: Uint8Array; at: string }, signer: Pick<Account, 'sSk'>) {
  const entry: Entry = { seq: (head?.seq ?? 0) + 1, prev_hash: head?.hash ?? ZERO, kind: e.kind, account_id: e.accountId, roles: e.roles, at: e.at, x_pk: hex(e.xPk), ...(e.sPk ? { s_pk: hex(e.sPk) } : {}) }
  const bytes = new TextEncoder().encode(canon(entry))
  return { entry: b64(bytes), sig: b64(sign(rosterMsg(clubId, bytes), signer.sSk)) }
}

/** The own-key check (spec §6.3): the roster's key for this account must be the account's own key. Null while the account is not in the roster yet. */
export function ownKeyProblem(r: Roster, me: Account) {
  const m = r.members.get(me.accountId)
  return m && !m.removed && (m.xPk !== hex(me.xPk) || m.sPk !== hex(me.sPk)) ? 'mismatch' : null
}

/** Scopes a role set receives (spec §3): coach and head_coach club and people, club_admin all and the blind index key, js_coach js and the blind index key. */
export const scopesOf = (roles: string[]) => [1, 2, 3, 131].filter((s) => roles.some((r) => (r === 'club_admin' ? true : r === 'js_coach' ? s >= 3 : (r === 'coach' || r === 'head_coach') && s <= 2)))
