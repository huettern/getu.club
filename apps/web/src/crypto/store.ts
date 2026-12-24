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
export const setKeyState = (p: KeyState) => {
  const next = { ...state, ...p }
  drop(state, next)
  state = next
  subs.forEach((f) => f())
}
export const resetKeys = (p: KeyState = {}) => {
  drop(state, p)
  state = p
  subs.forEach((f) => f())
}
export const useKeyState = () => useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), keyState, keyState)
