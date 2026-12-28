import { parseGrade } from './contest'
import { addDraft } from './drafts'

export type Grade = { text: string | null; state: 'idle' | 'saving' | 'failed' | 'invalid'; note: string }
/** `stored` is the grade the server holds; `newId` is the id a first grade is stored under; `why` names a refusal, empty for a plain failure. */
export type GradeIo = { stored: number | null; save: (value: number | null, newId: string) => Promise<unknown>; why: (e: unknown) => string }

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
  const forget = () => (off?.(), (off = undefined))
  const set = (next: Partial<Grade>) => {
    g = { ...g, ...next }
    if (g.text === null) forget()
    listeners.forEach((f) => f())
  }
  const send = async (text: string, io: GradeIo) => {
    if (dropped) return false
    const p = parseGrade(text)
    if ('error' in p) return (set({ state: 'invalid', note: p.error }), false)
    const value = 'clear' in p ? null : p.value
    // Text typed or queued after this save stays.
    const done = () => set({ state: 'idle', ...(g.text === text && pending?.text === text && { text: null }) })
    if (value === (saved !== undefined ? saved : io.stored)) return (done(), true)
    sentLast = text
    set({ state: 'saving' })
    try {
      await io.save(value, (newId ||= crypto.randomUUID()))
      saved = value
      done()
      return true
    } catch (e) {
      set({ state: 'failed', note: io.why(e) })
      return false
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
    focus: (shown: string) => void (g.text === null && set({ text: shown })),
    type: (text: string, shown: string) => {
      dropped = false
      // A switch of view sends the typed grade first (drafts.ts).
      if (text === shown && !pending) forget()
      else off ??= addDraft({ flush: () => (g.text === null ? Promise.resolve(true) : commit(g.text)), drop: () => ((dropped = true), forget()) })
      set({ text, ...(g.state !== 'saving' && { state: 'idle' }) })
    },
    blur: () => {
      if (g.text === null) return
      // Not edited, so without a draft: after a refresh the text from the focus is an old grade and must not be sent.
      if (!off) return set({ text: null })
      if (!(g.state === 'failed' && sentLast === g.text)) void commit(g.text)
    },
    retry: () => void (g.text !== null && commit(g.text)),
    forget,
  }
  return saver
}
export type GradeSaver = ReturnType<typeof gradeSaver>
