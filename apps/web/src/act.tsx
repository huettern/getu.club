import { ReactNode, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from './api'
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
  person_in_use: 'Diese Person ist im Plan eingeteilt. Sperre stattdessen das Login.',
  already_member: 'Diese Person ist schon Mitglied in diesem Verein.',
  last_platform_admin: 'Es muss mindestens ein:e Plattform-Admin bleiben.',
  feature_off: 'Diese Funktion ist für deinen Verein ausgeschaltet.',
  club_suspended: 'Dieser Verein ist zurzeit gesperrt.',
  feature_dependency: 'Diese Funktion braucht eine andere, die ausgeschaltet ist.',
  slug_taken: 'Dieses Kürzel ist schon vergeben. Wähle ein anderes.',
  not_found: 'Das gibt es nicht (mehr).',
  acting_ended: 'Die Ansicht ist beendet. Das wurde nicht gespeichert.',
  unknown: 'Das hat nicht geklappt. Versuche es nochmals.',
}

export const errText = (e: unknown) => TEXT[e instanceof ApiError ? e.code : 'unknown'] ?? TEXT.unknown
/** For a toast: none for `acting_ended`, the notice in App.tsx already says it. */
export const toastText = (e: unknown) => (e instanceof ApiError && e.code === 'acting_ended' ? '' : errText(e))

type Go = () => Promise<unknown>
let guard: ((go: Go) => void) | undefined
/** A page with unsaved edits registers here, so that a switch of view asks first, as a navigation does. */
export const setUnsavedGuard = (g?: (go: Go) => void) => void (guard = g)
export const askUnsaved = (go: Go) => (guard ? guard(go) : void go())

/** Runs a mutation, turns API error codes into a message and refreshes all data afterwards. */
export function useAct() {
  const qc = useQueryClient()
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(''), 8000)
    return () => clearTimeout(t)
  }, [msg])
  const run = async <T,>(fn: () => Promise<T>, ok: string | ((r: T) => string) = '') => {
    try {
      const r = await fn()
      setMsg(typeof ok === 'function' ? ok(r) : ok)
    } catch (e) {
      setMsg(toastText(e))
    } finally {
      qc.invalidateQueries()
    }
  }
  return { msg, run }
}
export type Run = ReturnType<typeof useAct>['run']

/** Controls that show a value stay visible in a support session but cannot be changed (ADR 0024). */
export const Frozen = ({ children }: { children: ReactNode }) => <fieldset className="bare" disabled={!!keyState().support}>{children}</fieldset>

export const Live = ({ msg }: { msg: string }) => <p role="status" className="toast">{msg}</p>
