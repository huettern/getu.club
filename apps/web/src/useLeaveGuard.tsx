import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { setUnsavedGuard } from './act'
import { addDraft, dropDrafts, leave } from './drafts'
import { Sheet } from './Sheet'

/**
 * Asks before unsaved work is left: a navigation, a switch of view (ADR 0025) or closing the tab. Render `ui` once.
 * A form passes `dirty` as a boolean. Grades pass a function: they register their own drafts, survive a change of tab inside the page,
 * are sent without a question on leaving, and are asked about only if that fails or takes long.
 */
export function useLeaveGuard({ dirty, summary, save, busy }: { dirty: boolean | (() => boolean); summary: string; save?: () => Promise<boolean>; busy?: boolean }) {
  const grades = typeof dirty === 'function'
  const isDirty = typeof dirty === 'function' ? dirty : () => dirty
  const latest = useRef(isDirty)
  latest.current = isDirty
  const [held, setHeld] = useState<{ go: () => Promise<unknown> }>() // A switch of view that waits for the answer.
  const [slow, setSlow] = useState(false)
  const leaving = useRef(false) // Set while a navigation may pass although something is unsaved.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current && isDirty() && (!grades || currentLocation.pathname !== nextLocation.pathname))
  const edited = dirty === true
  useEffect(() => {
    if (!edited) return
    setUnsavedGuard((go) => setHeld({ go }))
    const remove = addDraft({})
    return () => (setUnsavedGuard(), remove())
  }, [edited])
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => !leave.confirmed && latest.current() && e.preventDefault()
    addEventListener('beforeunload', f)
    return () => removeEventListener('beforeunload', f)
  }, [])
  useEffect(() => {
    setSlow(false)
    if (!grades || blocker.state !== 'blocked') return
    let waiting = true
    const t = setTimeout(() => setSlow(true), 1000)
    void save!().then((ok) => waiting && (ok ? blocker.proceed() : setSlow(true)))
    return () => ((waiting = false), clearTimeout(t))
  }, [blocker.state])

  const allow = async (go: () => unknown) => {
    leaving.current = true
    try {
      await go()
    } finally {
      leaving.current = false
    }
  }
  const proceed = async () => {
    if (!held) return blocker.proceed?.()
    setHeld(undefined)
    await allow(held.go)
  }
  const stay = () => (held ? setHeld(undefined) : blocker.reset?.())
  const discard = () => {
    if (grades) dropDrafts()
    void proceed()
  }
  return {
    allow,
    ui: (held || (blocker.state === 'blocked' && (!grades || slow))) && (
      <Sheet label="Ungespeicherte Änderungen" modal onClose={stay} head={<h2>Ungespeicherte Änderungen</h2>}>
        <p>{summary}</p>
        {save && <button data-write type="button" className="btn primary" disabled={busy} onClick={async () => ((await save()) ? proceed() : stay())}>Änderungen speichern</button>}
        <button type="button" className="btn danger" onClick={discard}>Verwerfen</button>
        <button type="button" className="btn" data-autofocus onClick={stay}>Abbrechen</button>
      </Sheet>
    ),
  }
}
