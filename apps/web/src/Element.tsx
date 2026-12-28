import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Element, ElementHint, Me } from './api'
import { errText } from './act'
import { addDraft } from './drafts'
import { hasFeature } from './club'
import { cleanTitle, isHeld, levelName } from './elementSearch'
import { Apparatus } from './icons'
import { miniMarkdown } from './miniMarkdown'
import { usePhone } from './phone'
import { Segmented } from './Segmented'
import { useAddTo } from './AddToList'
import { stamp } from './dates'

const MAX = 4000
export const pict = (sha: string, thumb?: boolean) => `/api/v2/packets/getu/elements/pictograms/${sha}${thumb ? '?size=thumb' : ''}`

/** `all`: the detail view shows every level instead of «+N». In lists the hidden levels are in the title of «+N». */
export function Chips({ e, all }: { e: Element; all?: boolean }) {
  const shown = all ? e.levels : e.levels.slice(0, 2)
  const rest = e.levels.slice(2)
  return (
    <>
      <span className="ech strong">{e.apparatus ? <Apparatus code={e.apparatus} /> : '–'}</span>
      {e.difficulty && <span className="ech strong" title={`Schwierigkeit ${e.difficulty}`}>{e.difficulty}</span>}
      {isHeld(e.title) && <span className="ech">Halteelement</span>}
      {shown.map((l) => <span key={l} className="ech" title={levelName(l) ?? undefined}>{l}</span>)}
      {!all && rest.length > 0 && <span className="ech" title={rest.map((l) => levelName(l) ?? l).join(', ')}>+{rest.length}</span>}
    </>
  )
}


/** The Schreiben (write) and Vorschau (preview) editor. A set `hint` means that hint is being edited. */
function HintEditor({ elementId, hint, onDone }: { elementId: number; hint?: ElementHint; onDone: () => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState(hint?.body ?? '')
  const [tab, setTab] = useState('write')
  const dirty = text !== (hint?.body ?? '')
  // Registered as unsaved work, so a logout asks first.
  useEffect(() => {
    if (dirty) return addDraft({})
  }, [dirty])
  const save = useMutation({
    mutationFn: () => (hint ? api.updateHint(hint.id, text) : api.createHint(elementId, text)),
    onSuccess: () => (setText(''), onDone()),
    onSettled: () => qc.invalidateQueries({ queryKey: ['element', elementId] }),
  })
  const n = text.length
  const bad = !text.trim() || n > MAX
  const id = `hint-${hint?.id ?? 'new'}`
  return (
    <form data-write className="hedit" onSubmit={(e) => (e.preventDefault(), !bad && save.mutate())}>
      <Segmented label="Ansicht" value={tab} onChange={setTab} options={[{ value: 'write', label: 'Schreiben' }, { value: 'preview', label: 'Vorschau' }]} />
      {tab === 'write' ? (
        <>
          <label className="sr" htmlFor={id}>{hint ? 'Hinweis bearbeiten' : 'Neuer Hinweis'}</label>
          <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} aria-describedby={id + '-n'} placeholder="Was hilft beim Lernen? **fett**, *kursiv*, Listen mit «- »." />
        </>
      ) : (
        <div className="md hpreview" aria-label="Vorschau">{text.trim() ? miniMarkdown(text) : <p className="muted">Nichts zu zeigen.</p>}</div>
      )}
      <p id={id + '-n'} className={n > MAX ? 'error' : 'muted'}>{n} / {MAX}{n > MAX && ': zu lang'}</p>
      {save.isError && <p className="error" role="alert">{errText(save.error)}</p>}
      <div className="row2">
        <button type="submit" className="btn primary" disabled={bad || save.isPending}>{hint ? 'Speichern' : 'Hinweis speichern'}</button>
        {hint && <button type="button" className="btn" onClick={onDone}>Abbrechen</button>}
      </div>
    </form>
  )
}

function Hint({ h, admin }: { h: ElementHint; admin: boolean }) {
  const qc = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [sure, setSure] = useState(false)
  const del = useMutation({ mutationFn: () => api.deleteHint(h.id), onSettled: () => qc.invalidateQueries({ queryKey: ['element', h.elementId] }) })
  return (
    <li className="hint">
      <p className="muted hmeta"><strong>{h.author.name}</strong> · {stamp(h.createdAt)}{h.updatedAt !== h.createdAt && ' (bearbeitet)'}{h.mine && ' · von dir'}</p>
      {edit ? <HintEditor elementId={h.elementId} hint={h} onDone={() => setEdit(false)} /> : <div className="md">{miniMarkdown(h.body)}</div>}
      {!edit && (h.mine || admin) && (
        <div className="row2">
          {h.mine && <button data-write type="button" className="btn" aria-label={`Hinweis von ${h.author.name} bearbeiten`} onClick={() => setEdit(true)}>Bearbeiten</button>}
          {sure ? (
            <>
              <button data-write type="button" className="btn danger" disabled={del.isPending} onClick={() => del.mutate()}>Wirklich löschen</button>
              <button type="button" className="btn" onClick={() => setSure(false)}>Abbrechen</button>
            </>
          ) : (
            <button data-write type="button" className="link danger" aria-label={`Hinweis von ${h.author.name} löschen`} onClick={() => setSure(true)}>Hinweis löschen</button>
          )}
        </div>
      )}
      {del.isError && <p className="error" role="alert">{errText(del.error)}</p>}
    </li>
  )
}

/** The element with its drawing, criteria, Hinweise (hints) and the lists that contain it. `bar` gives the phone page its fixed action bar. */
export function ElementView({ id, add, full, bar }: { id: number; add: (ids: number[]) => void; full?: boolean; bar?: boolean }) {
  const me = useOutletContext<Me>()
  const Title = full ? 'h2' : 'h1' // `full` is the panel beside the catalogue, which has its own h1.
  const q = useQuery({ queryKey: ['element', id], queryFn: () => api.element(id) })
  if (q.isLoading) return <p className="muted" role="status">Lädt …</p>
  if (q.isError) return <p className="error" role="alert">{q.error instanceof ApiError && q.error.status === 404 ? 'Dieses Element gibt es nicht.' : errText(q.error)}</p>
  const { element: e, hints, lists } = q.data!
  const listsOn = hasFeature(me, 'lists')
  const addBtn = listsOn && (
    <button data-write type="button" className="btn primary" onClick={(ev) => (ev.currentTarget.focus(), add([e.id]))}>Zu Übung oder Liste</button>
  )
  return (
    <div className="eview">
      {e.pictogram ? <img className="epic" src={pict(e.pictogram)} width={800} height={300} alt={`Piktogramm: ${cleanTitle(e.title)}`} /> : <div className="epic none muted">Kein Piktogramm</div>}
      <div>
        <Title className="etitle">{cleanTitle(e.title)}</Title>
        <div className="emeta big"><Chips e={e} all /></div>
        {e.levels.some(levelName) && <p className="muted">{e.levels.flatMap((l) => (levelName(l) ? [`${l} = ${levelName(l)}`] : [])).join(' · ')}</p>}
        <p className="muted">{e.groups.join(' / ') || 'Ohne Gruppe'} · STV-Nr. {e.id}</p>
        {e.withdrawn && <p className="error">Nicht mehr im Katalog.</p>}
      </div>
      <div>
        <h3>Ausführungskriterien</h3>
        {e.criteria.length ? <ul className="crit">{e.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul> : <p className="muted">Im STV-Katalog stehen für dieses Element keine Kriterien.</p>}
      </div>
      <section aria-labelledby={`hw${id}`}>
        <h3 id={`hw${id}`}>Hinweise der Leitung</h3>
        {hints.length === 0 ? <p className="muted">Noch keine Hinweise. Was hilft beim Lernen dieses Elements?</p> : <ul className="hints">{hints.map((h) => <Hint key={h.id} h={h} admin={me.roles.includes('club_admin')} />)}</ul>}
        <HintEditor key={id} elementId={id} onDone={() => {}} />
      </section>
      {listsOn && <section aria-labelledby={`hl${id}`}>
        <h3 id={`hl${id}`}>In Übungen und Listen</h3>
        {lists.length === 0 ? <p className="muted">Dieses Element steckt noch in keiner Übung oder Liste.</p> : (
          <ul className="crit">{lists.map((l) => <li key={`${l.id}-${l.position}`}><Link to={`/elemente/uebungen/${l.id}`}>{l.name}</Link> <span className="muted">({l.kind === 'routine' ? 'Übung' : 'Liste'})</span></li>)}</ul>
        )}
      </section>}
      {bar ? (
        // shortcut: no «Zuweisen» (assign) button here, assigning happens in the list editor reached from «In Übungen und Listen», upgrade if users ask for it on this page.
        listsOn && <div className="ebar" role="region" aria-label="Aktionen">{addBtn}</div>
      ) : (
        <div className="row2 wrap">
          {addBtn}
          {full && <Link className="btn" to={`/elemente/${e.id}`}>Ganze Seite öffnen</Link>}
        </div>
      )}
    </div>
  )
}

export function ElementPage() {
  const nav = useNavigate()
  const phone = usePhone()
  const { add, ui } = useAddTo()
  const id = Number(useParams().id)
  if (!Number.isInteger(id) || id < 1) return <Navigate to="/elemente" replace />
  return (
    <>
      <button type="button" className="link ebackbtn" onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav('/elemente'))}>‹ Katalog</button>
      <ElementView id={id} add={add} bar={phone} />
      {ui}
    </>
  )
}
