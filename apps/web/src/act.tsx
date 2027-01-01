import { ReactNode, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from './api'
import { FEED_ERRORS } from './calendar'
import { keyState } from './crypto/store'

const TEXT: Record<string, string> = {
  slot_taken: 'Schon vergeben',
  already_coaching: 'Du leitest an diesem Tag schon eine Gruppe',
  too_late: 'Dafür ist es zu spät: Nur die Hauptleitung kann das jetzt noch ändern.',
  training_cancelled: 'Dieses Training fällt aus.',
  forbidden: 'Dafür fehlt dir die Berechtigung.',
  validation: 'Diese Eingabe ist nicht erlaubt.',
  list_stale: 'Jemand anderes hat diese Übung inzwischen geändert. Neu laden?',
  preview_stale: 'Die Regeln haben sich geändert. Vorschau neu geladen.',
  discipline_clash: 'Es gibt Gerätekonflikte. Nimm sie in Kauf oder passe die Regeln an.',
  email_taken: 'Diese E-Mail-Adresse gehört schon einer anderen Person.',
  js_number_taken: 'Diese J+S-Nummer gehört schon jemand anderem.',
  last_admin: 'Mindestens ein Admin muss aktiv bleiben.',
  cannot_lock_self: 'Das eigene Login lässt sich nicht sperren.',
  person_in_use: 'Diese Person ist noch im Plan eingeteilt (kommende Trainings oder Stammleitung). Nimm sie dort zuerst heraus.',
  account_shared: 'Dieses Login gehört nicht nur zu deinem Verein. Nur die Person selbst kann es ändern.',
  already_member: 'Diese Person ist schon Mitglied in diesem Verein.',
  last_platform_admin: 'Es muss mindestens ein:e Plattform-Admin bleiben.',
  feature_off: 'Diese Funktion ist für deinen Verein ausgeschaltet.',
  club_suspended: 'Dieser Verein ist zurzeit gesperrt.',
  feature_dependency: 'Diese Funktion braucht eine andere, die ausgeschaltet ist.',
  slug_taken: 'Dieses Kürzel ist schon vergeben. Wähle ein anderes.',
  not_found: 'Das gibt es nicht (mehr).',
  acting_ended: 'Die Ansicht ist beendet. Das wurde nicht gespeichert.',
  time_exists: 'Dieses Training hat an diesem Wochentag schon eine Zeit mit diesem Beginn.',
  mail_failed: 'Der Mailserver hat die Nachricht nicht angenommen. Prüfe die Mail-Einstellungen.',
  feed_limit: 'Mehr als 20 abonnierte Kalender sind nicht möglich.',
  ...Object.fromEntries(Object.entries(FEED_ERRORS).map(([code, text]) => [`feed_${code}`, text])),
  unknown: 'Das hat nicht geklappt. Versuche es nochmals.',
  // The rest are not server codes but the messages of errors thrown in this tab before anything is sent.
  keys_locked: 'Dein Schlüssel ist gesperrt. Entsperre ihn und versuche es nochmals.',
  no_key: 'Der Verein kann das noch nicht speichern. Prüfe die Schlüssel unter «Optionen › Schlüssel».',
  club_changed: 'Der Verein oder die Ansicht hat inzwischen gewechselt. Es wurde nichts gespeichert.',
  not_released: 'Ein Admin muss dich noch freigeben. Bis dahin kannst du das nicht speichern.',
  read_only: 'Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das unter «Optionen › Schlüssel» lösen.',
  bad_value: 'Diese Eingabe ist nicht erlaubt.',
  unreadable: 'Ein gespeicherter Wert lässt sich nicht lesen. Deshalb wurde nichts gespeichert. Wende dich an deinen Admin.',
}
// `Live` shows these as errors; every other message is a success.
export const FAILURES = new Set(Object.values(TEXT))

export const errText = (e: unknown) => TEXT[e instanceof ApiError ? e.code : e instanceof Error ? e.message : 'unknown'] ?? TEXT.unknown
/** For a toast: none for `acting_ended`, the notice in App.tsx already says it. */
export const toastText = (e: unknown) => (e instanceof ApiError && e.code === 'acting_ended' ? '' : errText(e))

type Go = () => Promise<unknown>
let guard: ((go: Go) => void) | undefined
/** A page with unsaved edits registers here, so that a switch of view asks first, as a navigation does. */
export const setUnsavedGuard = (g?: (go: Go) => void) => void (guard = g)
export const askUnsaved = (go: Go) => (guard ? guard(go) : void go())

/** While `key` is running, a second call gets the same promise: a double tap writes once. The key is free again after `after`. */
export function single(flying: Map<string, Promise<void>>, key: string | undefined, act: () => Promise<void>, after: () => Promise<unknown>) {
  const running = key === undefined ? undefined : flying.get(key)
  if (running) return running
  const p = act()
  const done = p.finally(after)
  if (key !== undefined) {
    flying.set(key, p)
    void done.finally(() => flying.delete(key))
  }
  return p
}

type Change = (v: unknown) => unknown
const queues = new Map<string, { saved: unknown; pending: Change[]; tail: Promise<unknown> }>()
/** The value of `key` as the saves still on their way will leave it, else `server`. */
export const queued = <T,>(key: string, server: T) => {
  const q = queues.get(key)
  return q ? (q.pending.reduce((v, change) => change(v), q.saved) as T) : server
}
/**
 * For a value that is saved whole (a list, a set of counts): the requests go out one after another, each one built from the last value the server accepted, so a refused change is not sent again.
 * `send` must resolve only once `server` is up to date again.
 */
export function queueSave<T>(key: string, server: T, change: (v: T) => T, send: (v: T) => Promise<unknown>) {
  const q = queues.get(key) ?? { saved: server as unknown, pending: [] as Change[], tail: Promise.resolve() as Promise<unknown> }
  queues.set(key, q)
  q.pending.push(change as Change)
  const p = q.tail.then(async () => {
    try {
      const value = change(q.saved as T)
      await send(value)
      q.saved = value
    } finally {
      q.pending.shift() // Saves settle in order, so the first change is this one.
    }
  })
  q.tail = p.catch(() => {})
  return p.finally(() => q.pending.length || queues.delete(key))
}

/** Runs a mutation, turns API error codes into a message and refreshes all data afterwards. A `key` keeps a double tap from writing twice. */
export function useAct() {
  const qc = useQueryClient()
  const flying = useRef(new Map<string, Promise<void>>())
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!msg || FAILURES.has(msg)) return // An error stays until it is closed.
    const t = setTimeout(() => setMsg(''), 8000)
    return () => clearTimeout(t)
  }, [msg])
  const run = <T,>(fn: () => Promise<T>, ok: string | ((r: T) => string) = '', key?: string) =>
    single(flying.current, key, async () => {
      setMsg('') // So that the same error a second time shows and is announced again.
      try {
        const r = await fn()
        setMsg(typeof ok === 'function' ? ok(r) : ok)
      } catch (e) {
        setMsg(toastText(e))
      }
    }, () => qc.invalidateQueries())
  return { msg, run }
}
export type Run = ReturnType<typeof useAct>['run']

/** Controls that show a value stay visible in a support session but cannot be changed (ADR 0024). */
export const Frozen = ({ children }: { children: ReactNode }) => <fieldset className="bare" disabled={!!keyState().support}>{children}</fieldset>

/** Always mounted, also while empty: a screen reader often misses a live region that arrives together with its text. */
export function Live({ msg }: { msg: string }) {
  const [closed, setClosed] = useState(false)
  useEffect(() => setClosed(false), [msg])
  const failed = FAILURES.has(msg)
  return (
    <>
      <p role="status" className="toast">{failed ? '' : msg}</p>
      <p role="alert" className="toast error">{failed && !closed && <>{msg} <button type="button" className="link" onClick={() => setClosed(true)}>Schliessen</button></>}</p>
    </>
  )
}
