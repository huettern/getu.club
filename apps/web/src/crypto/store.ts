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
  sheet?: { club: boolean; text: string }
  /** Club keys opened with the club recovery sheet (scope, epoch, key), until this tab locks. */
  recovered?: { scope: number; epoch: number; ck: Uint8Array }[]
  /** Keys to open and seal the club's fields with (spec §5), set by every club load; plaintext shows until then. */
  fields?: FieldKeys
  error?: string
  /** Set while this tab runs a support session (ADR 0024): read-only; `ended` once the grant is over. Then `fields` holds only the granted scope keys. */
  support?: { clubName: string; until: string; ended?: boolean }
}
let state: KeyState = {}
const subs = new Set<() => void>()
export const keyState = () => state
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
export const setKeyState = (p: KeyState) => {
  const next = { ...state, ...p }
  drop(state, next)
  state = next
  publish()
}
export const resetKeys = (p: KeyState = {}) => {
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
export const useKeyState = () => useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), keyState, keyState)
