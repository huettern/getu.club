import { FormEvent, ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ResourceCode, ElementListSummary } from './api'
import { APPARATUS } from './elementSearch'
import { norm } from './search'
import { Select } from './Select'
import { errText } from './act'
import { usePhone } from './phone'
import { Sheet } from './Sheet'

const MAX = 60
const RECENT = 5

function Picker({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: (r: { id: string; name: string }) => void }) {
  const qc = useQueryClient()
  const lists = useQuery({ queryKey: ['element-lists'], queryFn: api.elementLists })
  const els = useQuery({ queryKey: ['elements'], queryFn: api.elements, staleTime: Infinity })
  const [neu, setNeu] = useState<{ kind: 'routine' | 'list'; name: string; app: string } | null>(null)
  const [f, setF] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const sorted = [...(lists.data ?? [])].filter((l) => norm(l.name).includes(norm(f))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const rest = sorted.slice(RECENT).sort((a, b) => a.name.localeCompare(b.name, 'de'))

  const append = async (id: string, have: number) => {
    if (ids.length > MAX || have + ids.length > MAX) return setErr(`Eine Liste hat höchstens ${MAX} Elemente.`)
    setBusy(true)
    setErr('')
    try {
      const r = await api.appendToList(id, ids)
      onDone({ id, name: r.name })
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
      qc.invalidateQueries({ queryKey: ['element-lists'] })
      qc.invalidateQueries({ queryKey: ['element'] })
      qc.removeQueries({ queryKey: ['element-list', id] }) // The editor starts from the cached list and would show it without these elements.
    }
  }
  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!neu?.name.trim() || (neu.kind === 'routine' && !neu.app)) return
    if (ids.length > MAX) return setErr(`Eine Liste hat höchstens ${MAX} Elemente.`)
    setBusy(true)
    setErr('')
    try {
      const l = await api.createElementList(neu.name.trim(), neu.kind, (neu.app || null) as ResourceCode | null)
      setNeu(null) // The list exists now: a retry taps it above and must not create a second one.
      await append(l.id, 0)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  // A new Übung needs a Gerät, so preselect it when all chosen elements share one.
  const apps = new Set((els.data ?? []).filter((e) => ids.includes(e.id)).map((e) => e.apparatus))
  const common = apps.size === 1 ? [...apps][0] ?? '' : ''
  const item = (l: ElementListSummary) => (
    <li key={l.id}>
      <button type="button" className="eopt" disabled={busy} onClick={() => append(l.id, l.itemCount)}>
        <span>{l.name}</span><span className={'ebadge ' + l.kind}>{l.kind === 'routine' ? 'Übung' : 'Liste'}</span><small>{l.itemCount}</small>
      </button>
    </li>
  )
  return (
    <Sheet label="Zu Übung oder Liste" modal={!usePhone()} onClose={onClose} head={<><h2>Zu Übung oder Liste</h2><span>{ids.length === 1 ? '1 Element' : `${ids.length} Elemente`}</span></>}>
      {lists.isLoading && <p className="muted" role="status">Lädt …</p>}
      {lists.isError && <p className="error" role="alert">{errText(lists.error)}</p>}
      {(lists.data?.length ?? 0) > 0 && <input type="search" aria-label="Übungen und Listen suchen" placeholder="Suchen …" value={f} onChange={(e) => setF(e.target.value)} />}
      {lists.data && lists.data.length === 0 && <p className="muted">Es gibt noch keine Übung oder Liste. Leg unten die erste an.</p>}
      {sorted.length > 0 && (
        <>
          <h3 className="eph">Zuletzt geändert</h3>
          <ul className="eopts">{sorted.slice(0, RECENT).map(item)}</ul>
          {rest.length > 0 && <><h3 className="eph">Alle</h3><ul className="eopts">{rest.map(item)}</ul></>}
        </>
      )}
      {neu === null ? (
        <div className="row2">
          <button type="button" className="btn" onClick={() => setNeu({ kind: 'routine', name: '', app: common })}>Neue Übung</button>
          <button type="button" className="btn" onClick={() => setNeu({ kind: 'list', name: '', app: '' })}>Neue Liste</button>
        </div>
      ) : (
        <form className="stack" onSubmit={create}>
          <input data-autofocus aria-label={neu.kind === 'routine' ? 'Name der neuen Übung' : 'Name der neuen Liste'} maxLength={120} value={neu.name} onChange={(e) => setNeu({ ...neu, name: e.target.value })} placeholder={neu.kind === 'routine' ? 'Name der Übung' : 'Name der Liste'} />
          {neu.kind === 'routine' && <Select label="Gerät" value={neu.app} options={APPARATUS.map(([value, label]) => ({ value, label }))} onChange={(app) => setNeu({ ...neu, app })} />}
          <div className="row2">
            <button type="submit" className="btn primary" disabled={busy || !neu.name.trim() || (neu.kind === 'routine' && !neu.app)}>Anlegen</button>
            <button type="button" className="btn" onClick={() => setNeu(null)}>Abbrechen</button>
          </div>
        </form>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </Sheet>
  )
}

/** `add(ids)` opens the picker. Render `ui` once, next to the page content. */
export function useAddTo(): { add: (ids: number[]) => void; ui: ReactNode } {
  const [ids, setIds] = useState<number[] | null>(null)
  const [done, setDone] = useState<{ n: number; id: string; name: string } | null>(null)
  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(null), 8000)
    return () => clearTimeout(t)
  }, [done])
  return {
    add: setIds,
    ui: (
      <>
        {ids && <Picker ids={ids} onClose={() => setIds(null)} onDone={(r) => (setDone({ n: ids.length, ...r }), setIds(null))} />}
        <p role="status" className="toast">
          {done && <>{done.n === 1 ? '1 Element' : `${done.n} Elemente`} zu «{done.name}» hinzugefügt. <Link className="toast-link" to={`/elemente/uebungen/${done.id}`}>Öffnen</Link></>}
        </p>
      </>
    ),
  }
}
