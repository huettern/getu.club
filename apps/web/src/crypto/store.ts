import { useSyncExternalStore } from 'react'
import type { FieldKeys } from './fields'
import { wipe, type Account, type Derived } from './keys'

/** What this tab knows after an unlock. Memory only: a reload locks it again (spec §10: keys only in memory or wrapped in IndexedDB). */
export type KeyState = {
  acct?: Account
  amk?: Uint8Array
  /** The keys derived from the password just typed, until the account key is set up or opened. */
  pending?: Derived
  /** The reset link removed the password row: the recovery sheet opens the key. */
  recoveryNeeded?: boolean
  /** A recovery sheet to show once, for the account or the club. */
  sheet?: { club: boolean; text: string; renewed?: boolean }
  /** Keys to open and seal the club's fields with (spec §5), set by every club load; plaintext shows until then. */
  fields?: FieldKeys
  error?: string
  /** The unlock dialog is open: from the banner, or because a save waits for the key. */
  unlock?: 'open' | 'save'
  /** Set while this tab runs a support session (ADR 0024): read-only; `ended` once the grant is over. Then `fields` holds only the granted scope keys. */
  support?: { clubName: string; until: string; ended?: boolean }
}
let state: KeyState = {}
const subs = new Set<() => void>()
export const keyState = () => state
export const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
/** Zeroes the secrets of `old` that `next` no longer holds. */
const drop = (old: KeyState, next: KeyState) => {
  if (old.acct && old.acct !== next.acct) wipe(old.acct.xSk, old.acct.sSeed, old.acct.sSk)
  if (old.amk !== next.amk) wipe(old.amk)
  if (old.fields && old.fields !== next.fields) wipe(...old.fields.held.values(), old.fields.bk)
  if (old.pending && old.pending !== next.pending) wipe(old.pending.authKey, old.pending.unlockKey)
}
/** Stops the expiry watch of a support session; set while one runs. */
let disarm: (() => void) | undefined
const publish = () => {
  if (!state.support || state.support.ended) (disarm?.(), (disarm = undefined))
  subs.forEach((f) => f())
}
// A flow that awaits takes a mark first and writes only while it holds: no key may land in a state that has moved on to another person or club.
let sessions = 0
let clubs = 0
let club = ''
/** Holds until the key state is reset (logout, lost session, new login). */
export const keySession = () => {
  const s = sessions
  return () => s === sessions
}
/** As `keySession`, and only until the club's keys are dropped or a flow of another club starts. */
export const clubSession = (id: string) => {
  if (id !== club) (club = id, clubs++)
  const same = keySession()
  const c = clubs
  return () => same() && c === clubs
}
export const setKeyState = (p: KeyState) => {
  // Not when another club is loading already: after a switch in another tab, its load starts before the shell drops the old keys.
  if ('fields' in p && !p.fields && (state.fields?.clubId ?? club) === club) clubs++
  const next = { ...state, ...p }
  drop(state, next)
  state = next
  publish()
}
export const resetKeys = (p: KeyState = {}) => {
  sessions++
  drop(state, p)
  state = p
  publish()
}
/** The end of a support session: the notice stays, the scope keys go. */
export const endSupport = () => state.support && setKeyState({ support: { ...state.support, ended: true }, fields: undefined })
/** Ends the running support session at `until`; a tab that slept past it ends as soon as it is shown again. */
export function armSupportExpiry() {
  const until = Date.parse(state.support!.until)
  let timer: ReturnType<typeof setTimeout>
  const check = () => {
    clearTimeout(timer)
    if (Date.now() >= until) return void endSupport()
    timer = setTimeout(check, until - Date.now())
  }
  globalThis.document?.addEventListener('visibilitychange', check)
  disarm = () => (clearTimeout(timer), globalThis.document?.removeEventListener('visibilitychange', check))
  check()
}
export const useKeyState = () => useSyncExternalStore(subscribe, keyState, keyState)

/** Opens the unlock dialog for a save and resolves once the account key is open; rejects when the dialog is closed or the session ends. */
export const askUnlock = () =>
  new Promise<void>((resolve, reject) => {
    if (state.acct) return resolve()
    const off = subscribe(() => {
      if (!state.acct && state.unlock) return
      off()
      state.acct ? resolve() : reject(new Error('keys_locked'))
    })
    setKeyState({ unlock: 'save' })
  })
