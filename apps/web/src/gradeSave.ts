import { ApiError, ContestScore, GradeConflict, GradeEnvelope } from './api'
import { parseGrade } from './contest'
import { addDraft } from './drafts'

/** `theirs`: a save was refused because somebody else's grade (null: they removed it) is stored now; the user decides. */
export type Grade = { text: string | null; state: 'idle' | 'saving' | 'failed' | 'invalid'; note: string; theirs?: { score: ContestScore | null } }
/**
 * `stored` is the grade the server holds and `base` its row as read; `save` writes `env`, or clears the grade when it is null, and answers with the new row.
 * `why` names a refusal, empty for a plain failure.
 */
export type GradeIo = { stored: number | null; base: ContestScore | null; save: (env: GradeEnvelope | null, base: ContestScore | null) => Promise<ContestScore | null>; why: (e: unknown) => string }

/**
 * The text and the saves of one grade field. It lives outside the input, so a typed or refused grade is still there after the field was hidden (another apparatus, another tab).
 * `text` is set from the first focus on and only cleared after a save, so a refresh of the contest cannot replace it.
 */
export function gradeSaver() {
  let g: Grade = { text: null, state: 'idle', note: '' }
  const listeners = new Set<() => void>()
  let off: (() => void) | undefined
  let dropped = false
  let newId = '' // Kept over retries: a save whose answer was lost must not come back under a second id, which the server refuses.
  let tail: Promise<unknown> = Promise.resolve()
  let pending: { text: string; done: Promise<boolean> } | undefined
  let sentLast: string | null = null
  let saved: number | null | undefined // Newer than `io.stored` while saves are queued.
  // The stored row the user saw when editing began: a later refresh must not turn a save into a silent overwrite.
  let base: ContestScore | null | undefined
  let env: GradeEnvelope | undefined
  const sent = new Set<string>() // Envelopes that may have arrived although the answer did not.
  let unsure: ContestScore | undefined // The last of them: the server may hold it although the cell looks empty.
  const forget = () => (off?.(), (off = undefined))
  const set = (next: Partial<Grade>) => {
    g = { ...g, ...next }
    if (g.text === null) (forget(), (base = undefined))
    listeners.forEach((f) => f())
  }
  const send = async (text: string, io: GradeIo): Promise<boolean> => {
    if (dropped) return false
    const p = parseGrade(text)
    if ('error' in p) return (set({ state: 'invalid', note: p.error }), false)
    const value = 'clear' in p ? null : p.value
    // Text typed or queued after this save stays.
    const done = () => set({ state: 'idle', ...(g.text === text && pending?.text === text && { text: null }) })
    let seen = base === undefined ? io.base : base
    // A first grade whose answer was lost is cleared under its own envelope.
    if (value === null && !seen && unsure) seen = unsure
    // Clearing a field the user saw empty clears nothing, whatever somebody else entered meanwhile.
    else if (value === (saved !== undefined ? saved : io.stored) || (value === null && !seen)) return (done(), true)
    const id = seen?.id ?? (newId ||= crypto.randomUUID())
    const mine = value === null ? null : env?.value === value && env.id === id ? env : (env = { id, value })
    sentLast = text
    set({ state: 'saving', theirs: undefined })
    try {
      base = await io.save(mine, seen)
      saved = value
      unsure = undefined
      done()
      return true
    } catch (e) {
      // Without an answer from the server the envelope may have been stored.
      if (mine?.valueCt && !(e instanceof GradeConflict) && !(e instanceof ApiError && e.status < 500)) unsure = { id, discipline: '' as never, value: mine.value, valueCt: mine.valueCt, updatedAt: '' }
      if (!(e instanceof GradeConflict)) set({ state: 'failed', note: io.why(e) })
      // Our own save whose answer was lost, not somebody else's grade.
      else if (e.current?.valueCt && sent.has(e.current.valueCt)) return ((base = e.current), send(text, io))
      else set({ state: 'failed', note: '', theirs: { score: e.current } })
      return false
    } finally {
      if (mine?.valueCt) sent.add(mine.valueCt)
    }
  }
  /** One save at a time, in the order asked; leaving the field and a switch of view may ask for the same text at once, which is sent once. */
  const commit = (text: string): Promise<boolean> => {
    if (pending?.text === text) return pending.done
    const io = saver.io!
    const done = tail.then(() => send(text, io))
    tail = done
    pending = { text, done }
    void done.finally(() => pending?.done === done && ((pending = undefined), (saved = undefined)))
    return done
  }
  const saver = {
    io: undefined as GradeIo | undefined,
    get: () => g,
    subscribe: (f: () => void) => (listeners.add(f), () => void listeners.delete(f)),
    focus: (shown: string) => {
      if (g.text !== null) return
      base = saver.io!.base
      set({ text: shown })
    },
    type: (text: string, shown: string) => {
      dropped = false
      if (base === undefined) base = saver.io!.base
      // A switch of view sends the typed grade first (drafts.ts).
      if (text === shown && !pending && !unsure) forget()
      else off ??= addDraft({ flush: () => (g.text === null ? Promise.resolve(true) : commit(g.text)), drop: () => ((dropped = true), forget()) })
      set({ text, theirs: undefined, ...(g.state !== 'saving' && { state: 'idle' }) })
    },
    blur: () => {
      if (g.text === null) return
      // Not edited, so without a draft: after a refresh the text from the focus is an old grade and must not be sent.
      if (!off) return set({ text: null })
      if (!(g.state === 'failed' && sentLast === g.text)) void commit(g.text)
    },
    retry: () => void (g.text !== null && commit(g.text)),
    /** After a conflict: the typed grade replaces theirs, or theirs stays and the typed one goes. */
    keepMine: () => {
      if (!g.theirs || g.text === null) return
      base = g.theirs.score
      set({ state: 'idle', theirs: undefined })
      void commit(g.text)
    },
    keepTheirs: () => set({ text: null, state: 'idle', theirs: undefined }),
    forget,
  }
  return saver
}
export type GradeSaver = ReturnType<typeof gradeSaver>
