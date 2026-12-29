import { KeyboardEvent, useEffect, useState, useSyncExternalStore } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, ContestEntry, ContestScore, GradeEnvelope, Me } from './api'
import { fmt, keyProblem, nextDown } from './contest'
import { keyState, useKeyState } from './crypto/store'
import { errText, FAILURES, toastText } from './act'
import { gradeSaver, GradeSaver } from './gradeSave'
import { Sheet } from './Sheet'
import { UnlockForm } from './KeyBar'

/** Creating, editing, going live and closing are for the head coach (ADR 0019 §4). */
export const isManager = (me: Me) => !keyState().support && me.roles.some((r) => r === 'head_coach' || r === 'club_admin')

const TEXT: Record<string, string> = {
  grade_unreadable: 'Hier ist schon eine Note gespeichert, die du nicht lesen kannst.',
  keys_locked: 'Dein Schlüssel ist gesperrt. Entsperre ihn und versuche es nochmals.',
  no_key: 'Der Verein kann das noch nicht speichern. Prüfe die Schlüssel unter «Optionen › Schlüssel».',
  read_only: 'Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das unter «Optionen › Schlüssel» lösen.',
  bad_value: 'Diese Eingabe ist nicht erlaubt.',
  contest_not_live: 'Der Wettkampf ist nicht live. Jetzt erfasst nur die Hauptleitung Noten.',
  key_setup_required: 'Für Noten und Kategorien braucht der Verein mindestens zwei Admins mit Schlüssel.',
  key_epoch_stale: 'Die Schlüssel des Vereins haben gewechselt. Lade die Seite neu.',
  list_stale: 'Jemand anderes hat gerade etwas geändert. Die Daten werden neu geladen.',
}
// `toastText` announces a text in FAILURES as an error, so the contest texts join it.
Object.values(TEXT).forEach((t) => FAILURES.add(t))
const known = (e: unknown) => TEXT[e instanceof ApiError ? e.code : e instanceof Error ? e.message : '']
export const contestError = (e: unknown) => known(e) ?? errText(e)

/** Runs a write, shows its outcome and reads the contests again. */
export function useRun() {
  const qc = useQueryClient()
  const [msg, setMsg] = useState('')
  const run = async <T,>(fn: () => Promise<T>, ok = '') => {
    try {
      const r = await fn()
      setMsg(ok)
      return r
    } catch (e) {
      setMsg(toastText(e) && contestError(e))
    } finally {
      qc.invalidateQueries({ queryKey: ['contest'] })
      qc.invalidateQueries({ queryKey: ['contests'] })
    }
  }
  return { msg, run }
}

/** Whether this club and tab can read and store contests (ADR 0019 amendment 7); `problem` is the text to show, 'locked' when only this tab's key is missing. */
export function useKeyProblem() {
  const keys = useQuery({ queryKey: ['contest-keys'], queryFn: api.clubKeys, retry: false })
  const { fields } = useKeyState()
  const problem = keys.data ? keyProblem(keys.data, !!fields) : keys.isError ? 'Die Wettkämpfe konnten nicht geladen werden.' : ''
  return { problem, ready: keys.isSuccess && !problem }
}

export function KeyNotice({ problem, me }: { problem: string; me: Me }) {
  const [open, setOpen] = useState(false)
  if (problem !== 'locked') return <p role="alert" className="card ct-notice error">{problem}</p>
  return (
    <div className="card ct-notice" role="alert">
      <p>Dein Schlüssel ist gesperrt. Entsperre ihn, damit du die Wettkämpfe lesen kannst.</p>
      <button type="button" className="btn primary" onClick={() => setOpen(true)}>Entsperren</button>
      {open && <Sheet label="Entsperren" modal head={<h2>Schlüssel entsperren</h2>} onClose={() => setOpen(false)}><UnlockForm me={me} /></Sheet>}
    </div>
  )
}

export const ContestTabs = () => (
  <nav className="tabs htabs ct-ptabs" aria-label="Wettkämpfe">
    <NavLink end to="/wettkaempfe" className="tab">Alle Wettkämpfe</NavLink>
    <NavLink to="/wettkaempfe/jahresrangliste" className="tab">Jahresrangliste</NavLink>
  </nav>
)

export type SaveGrade = (entry: ContestEntry, discipline: string, env: GradeEnvelope | null, base: ContestScore | null) => Promise<ContestScore | null>
/** The grade fields of one page by entry and apparatus. */
export type GradeCells = Map<string, GradeSaver>

/** One grade, saved on its own when the field is left or Enter is pressed. A failed save keeps the text and says so right here. */
export function GradeCell({ entry, discipline, label, pos, save, onEnter, readOnly, cells }: { entry: ContestEntry; discipline: string; label: string; pos: string; save: SaveGrade; onEnter: () => void; readOnly?: boolean; cells?: GradeCells }) {
  const score = entry.scores.find((s) => s.discipline === discipline)
  const stored = score?.value
  const shown = stored === undefined ? '' : fmt(stored)
  const [own] = useState<GradeCells>(() => new Map())
  const all = cells ?? own
  const key = `${entry.id}:${discipline}`
  const saver = all.get(key) ?? gradeSaver()
  all.set(key, saver)
  saver.io = { stored: stored ?? null, base: score ?? null, save: (env, base) => save(entry, discipline, env, base), why: (e) => known(e) ?? '' } // a plain failure (network, server) shows only the retry
  const { text, state, note, theirs } = useSyncExternalStore(saver.subscribe, saver.get, saver.get)
  if (readOnly) return <span className="ct-val">{shown || '–'}</span>
  const enter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    onEnter() // the focus moves on and the blur saves
  }
  return (
    <span className={'ct-cell' + (state === 'failed' || state === 'invalid' ? ' bad' : '')}>
      <input
        inputMode="decimal" autoComplete="off" placeholder="–" aria-label={label} aria-invalid={state === 'failed' || state === 'invalid'} aria-busy={state === 'saving'} data-cell={pos}
        value={text ?? shown}
        onFocus={() => saver.focus(shown)}
        onChange={(e) => saver.type(e.target.value, shown)}
        onBlur={saver.blur}
        onKeyDown={enter}
      />
      {theirs && (
        <span role="alert">
          <small className="error">{theirs.score ? `Jemand anderes hat inzwischen ${fmt(theirs.score.value)} eingetragen.` : 'Jemand anderes hat die Note inzwischen gelöscht.'}</small>
          <button type="button" className="link ct-retry" onClick={saver.keepMine}>Meine Eingabe speichern</button>
          <button type="button" className="link ct-retry" onClick={saver.keepTheirs}>So lassen</button>
        </span>
      )}
      {state === 'failed' && !theirs && note !== TEXT.grade_unreadable && <button type="button" className="link ct-retry" onClick={saver.retry}>Nicht gespeichert, nochmals senden</button>}
      {(state === 'failed' || state === 'invalid') && note && <small className="error" role="alert">{note}</small>}
    </span>
  )
}

/** Moves the focus to the cell below that competes on the same apparatus; `avail[row][col]`. */
export const focusBelow = (avail: boolean[][], r: number, c: number) => {
  const n = nextDown(avail, r, c)
  if (n) document.querySelector<HTMLInputElement>(`[data-cell="${n[0]}:${n[1]}"]`)?.focus()
  else (document.activeElement as HTMLElement | null)?.blur()
}

/** The rank square of the boards: the first is filled. */
export const RankBadge = ({ rank }: { rank: number | null }) => <span className={'ct-rk' + (rank === 1 ? ' first' : '')}>{rank ?? '–'}</span>

/** A person's grades as one strip, apparatus code above the grade; the highest of the list is filled. */
export const NotesStrip = ({ cells, top }: { cells: { code: string; value?: number }[]; top: Map<string, number> }) => (
  <span className="ct-st">
    {cells.map((c) => <span key={c.code} className={'c' + (c.value !== undefined && top.get(c.code) === c.value ? ' top' : '')}><small>{c.code}</small>{c.value === undefined ? '–' : fmt(c.value)}</span>)}
  </span>
)

/** A re-render every `ms`, for notes like «vor 8 Sekunden». */
export function useTick(ms: number) {
  const [, set] = useState(0)
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

export const Back = ({ to, children }: { to: string; children: string }) => (
  <Link className="ct-back" to={to}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>{children}</Link>
)

/** Two or three options in one bordered strip, as the boards' `.seg`. */
export const Seg = ({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) => (
  <div className="ct-seg" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>
)
