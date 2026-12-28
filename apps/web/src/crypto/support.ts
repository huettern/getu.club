import { api, type GrantWrap, type SupportSession } from '../api'
import * as k from './keys'
import { canon, rowsOf, verifyRoster, type Roster } from './roster'
import { parseSheet } from './sheet'
import { armSupportExpiry, keySession, resetKeys } from './store'

// Support grants, their two logs and the support session's keys (crypto spec §9, ADR 0024).
export type Grant = { grant_id: string; reason: string; scopes: number[]; support_pk: string; until: string }
export const SCOPE_LABEL: Record<number, string> = { 1: 'Vereinstexte und Pläne', 2: 'Personen und Kontaktangaben', 3: 'J+S-Angaben' }
export const DURATIONS = [{ value: '1', label: '1 Stunde' }, { value: '24', label: '24 Stunden' }, { value: '72', label: '3 Tage' }, { value: '168', label: '7 Tage (Maximum)' }]
/** RFC 3339 UTC with `Z`, without a fraction. */
export const untilAt = (now: number, hours: number) => new Date(now + hours * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z')

const text = new TextDecoder('utf-8', { fatal: true })
const grantMsg = (clubId: string, grant: Uint8Array) => k.cat('getu/v1/grant|', k.uuidBytes(clubId), grant)
const wrapMsg = (clubId: string, grantId: string, w: { scope: number; epoch: number }, wrapped: Uint8Array) =>
  k.cat('getu/v1/grant-wrap|', k.uuidBytes(clubId), k.uuidBytes(grantId), [w.scope], k.u32(w.epoch), k.hash(wrapped))
const shapeOk = (g: Grant) =>
  !!g && Object.keys(g).sort().join() === 'grant_id,reason,scopes,support_pk,until' && Array.isArray(g.scopes) && g.scopes.length > 0 &&
  g.scopes.every((s, i) => [1, 2, 3].includes(s) && (i === 0 || g.scopes[i - 1] < s)) && typeof g.reason === 'string' && !Number.isNaN(Date.parse(g.until))

/** The body of `POST /club/grants`: one wrap per granted scope, with the current key of each. */
export function buildGrant(clubId: string, grant: Grant, keys: Map<number, { epoch: number; ck: Uint8Array }>, signer: k.Account) {
  if (!shapeOk(grant)) throw new Error('bad_grant') // also refuses scope 131: `bk_js` never goes to support
  const bytes = new TextEncoder().encode(canon(grant))
  const wraps: GrantWrap[] = grant.scopes.map((scope) => {
    const key = keys.get(scope)
    if (!key) throw new Error('no_key')
    const wrapped = k.cat([k.SUITE], k.boxSeal(key.ck, k.unhex(grant.support_pk)))
    return { scope, epoch: key.epoch, wrapped: k.b64(wrapped), sig: k.b64(k.sign(wrapMsg(clubId, grant.grant_id, { scope, epoch: key.epoch }, wrapped), signer.sSk)) }
  })
  return { grant: k.b64(bytes), sig: k.b64(k.sign(grantMsg(clubId, bytes), signer.sSk)), wraps }
}

export class LogError extends Error {}
export type LogRow = { seq: number; entry: Uint8Array }
export type Anchor = { seq: number; hash: Uint8Array } | null

/**
 * The chain of either log from the anchor on. `stored` is the head this device verified last (`seq:hash`): a chain that does not extend it is a fork
 * or truncation; one below the anchor cannot be checked any more, so the anchor is the new start and `pruned` says that older entries are gone.
 */
export function verifyLog(rows: LogRow[], anchor: Anchor, stored: string | null) {
  let seq = anchor?.seq ?? 0
  let head = anchor ? k.hex(anchor.hash) : '0'.repeat(64)
  const hashes = new Map([[seq, head]])
  const entries = rows.map((r) => {
    const e = JSON.parse(text.decode(r.entry))
    if (r.seq !== ++seq || e.seq !== seq || e.prev_hash !== head) throw new LogError('bad_chain')
    head = k.hex(k.hash(k.cat(k.unhex(head), r.entry)))
    hashes.set(seq, head)
    return e
  })
  let pruned = false
  if (stored) {
    const [at, hash] = stored.split(':')
    if (anchor && Number(at) < anchor.seq) pruned = true
    else if (hashes.get(Number(at)) !== hash) throw new LogError('fork')
  }
  return { entries, head: seq ? `${seq}:${head}` : null, pruned }
}

export type GrantState = Grant & { accountId: string; at: string; ended?: { at: string; accountId: string | null } }
/** The grants of a verified grant log. Each is signed by a key the roster gave its admin (they may have left since); `pruned` allows the end of a grant that is gone. */
export function readGrants(clubId: string, entries: any[], roster: Roster, pruned: boolean): GrantState[] {
  const grants = new Map<string, GrantState>()
  const ended = new Set<string>()
  for (const e of entries) {
    if (e.kind === 'grant') {
      const g = e.grant as Grant
      if (!shapeOk(g) || g.grant_id !== e.grant_id || grants.has(e.grant_id) || ended.has(e.grant_id)) throw new LogError('bad_entry')
      const msg = grantMsg(clubId, new TextEncoder().encode(canon(g)))
      if (!(roster.past.get(e.account_id) ?? []).some((pk) => k.verify(k.unhex(e.sig), msg, k.unhex(pk)))) throw new LogError('bad_signature')
      grants.set(e.grant_id, { ...g, accountId: e.account_id, at: e.at })
    } else {
      const g = grants.get(e.grant_id)
      if (e.kind !== 'end' || ended.has(e.grant_id) || (!g && !pruned)) throw new LogError('bad_entry')
      ended.add(e.grant_id)
      if (g) g.ended = { at: e.at, accountId: e.account_id }
    }
  }
  return [...grants.values()]
}
export const grantStatus = (g: GrantState, now: number): 'active' | 'expired' | 'ended' =>
  g.ended ? (g.ended.accountId ? 'ended' : 'expired') : Date.parse(g.until) > now ? 'active' : 'expired'

const PAGES: [RegExp, string][] = [
  [/^\/people|^\/participants/, 'Personen'], [/^\/plan|^\/sessions/, 'Trainingsplan'], [/^\/attendance/, 'Anwesenheit'], [/^\/(trainings|groups|facilities)|^\/packets\/getu\/groups/, 'Trainings, Gruppen und Hallen'],
  [/^\/calendar/, 'Kalender'], [/^\/coach-slots|^\/head-coaches/, 'Leiterplanung'], [/^\/contests/, 'Wettkämpfe'], [/^\/packets\/getu\/element-lists/, 'Übungen und Listen'], [/^\/packets/, 'Elemente'],
  [/^\/js/, 'J+S'], [/^\/pay/, 'Entschädigung'], [/^\/club\/(roster|keys)/, 'Schlüssel'], [/^\/club\/(grants|support-log)/, 'Supportprotokoll'], [/^\/settings/, 'Einstellungen'], [/^\/me|^\/support|^\/auth/, 'Konto und Sitzung'],
]
/** The page a logged route belongs to; an unknown route shows as it is. Query values are never logged, so no week or date range. */
export const pageName = (route: string) => PAGES.find(([re]) => re.test(route))?.[1] ?? route
export const accessText = (e: { account_name: string; method: string; route: string; status: number }) =>
  `Support (${e.account_name}) ${e.status >= 400 ? `wurde abgewiesen: ${pageName(e.route)}` : e.method === 'GET' || e.method === 'HEAD' ? `las ${pageName(e.route)}` : 'beendete die Sitzung'}`

/** The secret of a typed support sheet, only if it belongs to the built-in public key. */
export function supportSecret(sheet: string, supportPk = k.SUPPORT_PK) {
  const sk = parseSheet(sheet)
  return sk && supportPk && k.hex(k.scalarBase(sk)) === supportPk ? sk : null
}

/**
 * The wire body of `POST /feedback` (spec §9): with a feedback public key the text and the opted-in JPEG (base64) leave only sealed to it.
 * Without one they are sent as they are and the server decides what it stores.
 */
export async function feedbackWire<T extends { text: string }>(body: T, jpeg: string | null, pk = k.FEEDBACK_PK) {
  const type = 'image/jpeg'
  if (!pk) return { ...body, ...(jpeg ? { screenshot: { type, data: jpeg } } : {}) }
  await k.loadSodium()
  const seal = (plain: Uint8Array) => k.b64(k.cat([k.SUITE], k.boxSeal(plain, k.unhex(pk))))
  const { text, ...rest } = body
  return { ...rest, textSealed: seal(new TextEncoder().encode(text)), ...(jpeg ? { screenshotSealed: { type, data: seal(Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0))) } } : {}) }
}
/** The typed feedback secret key (64 hex), only if it belongs to the built-in public key. */
export function feedbackSecret(typed: string, pk = k.FEEDBACK_PK) {
  const t = typed.trim().toLowerCase()
  if (!pk || !/^[0-9a-f]{64}$/.test(t)) return null
  const sk = k.unhex(t)
  return k.hex(k.scalarBase(sk)) === pk ? sk : null
}
/** Opens a sealed feedback box; throws on an unknown suite or another key. */
export function openFeedbackBox(box: Uint8Array, sk: Uint8Array) {
  if (box[0] !== k.SUITE) throw new Error('unknown_suite')
  return k.boxSealOpen(box.subarray(1), k.scalarBase(sk), sk)
}

/**
 * The scope keys of a support session: the grant and every wrap are signed by a current club admin of the verified roster, the grant names this
 * support key and has not run out. A wrap of another epoch than the scope's current one is left out (a rotation during the grant needs a new grant).
 */
export function openGrant(s: SupportSession, roster: Roster, current: Map<number, number>, supportSk: Uint8Array, now: number, supportPk = k.SUPPORT_PK) {
  const m = roster.members.get(s.signerAccountId)
  if (!m || m.removed || !m.roles.includes('club_admin')) throw new Error('bad_grant')
  const signer = k.unhex(m.sPk)
  const bytes = k.unb64(s.grant)
  if (!k.verify(k.unb64(s.sig), grantMsg(s.clubId, bytes), signer)) throw new Error('bad_grant')
  const grant = JSON.parse(text.decode(bytes)) as Grant
  if (!shapeOk(grant) || grant.support_pk !== supportPk || Date.parse(grant.until) <= now) throw new Error('bad_grant')
  const held = new Map<string, Uint8Array>()
  for (const w of s.wraps) {
    const wrapped = k.unb64(w.wrapped)
    if (!grant.scopes.includes(w.scope) || wrapped[0] !== k.SUITE || !k.verify(k.unb64(w.sig), wrapMsg(s.clubId, grant.grant_id, w, wrapped), signer)) throw new Error('bad_wrap')
    if (w.epoch === current.get(w.scope)) held.set(`${w.scope}.${w.epoch}`, k.boxSealOpen(wrapped.subarray(1), k.unhex(supportPk), supportSk))
  }
  return { grant, held }
}

/**
 * Turns this tab into a support session for the bound grant: the person's own keys leave memory, the scope keys of the grant are the only ones, nothing can be sealed.
 * The roster is trusted on first use and nothing is stored on the device. The support secret key is wiped here, whatever happens.
 */
export async function enterSupport(s: SupportSession, supportSk: Uint8Array, now: number) {
  try {
    await k.loadSodium()
    resetKeys()
    const live = keySession()
    const roster = verifyRoster(s.clubId, rowsOf((await api.roster()).entries), null)
    const keys = await api.clubKeys()
    const { grant, held } = openGrant(s, roster, new Map(keys.scopes.map((x) => [x.scope, x.epoch])), supportSk, now)
    if (!live()) return
    resetKeys({ support: { clubName: s.clubName, until: grant.until }, fields: { clubId: s.clubId, current: new Map(), held, readOnly: [1, 2, 3], keyedAdmins: keys.keyedAdmins, granted: grant.scopes } })
    armSupportExpiry()
  } finally {
    k.wipe(supportSk)
  }
}

/** Every page of a log, with the anchor of the first. */
export async function fetchLog(read: typeof api.grantLog) {
  const first = await read()
  const entries = [...first.entries]
  for (let page = first.entries; page.length === 500; ) entries.push(...(page = (await read(entries[entries.length - 1].seq)).entries)) // 500 is the server's default page size
  return { rows: entries.map((e) => ({ seq: e.seq, entry: k.unb64(e.entry) })), persons: entries.map((e) => e.personId ?? null), anchor: first.anchor ? { seq: first.anchor.seq, hash: k.unb64(first.anchor.hash) } : null }
}
