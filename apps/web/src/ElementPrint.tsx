import { Link, Navigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { needsClub } from './club'
import { api, ElementList } from './api'
import { useKeyState } from './crypto/store'
import { errText } from './act'
import { cleanTitle, code, isHeld } from './elementSearch'
import { CAT_LABEL } from './listEdit'
import { pict } from './Element'
import { numericDate } from './dates'
import { NoSession } from './session'


function Handout({ l, who, leader, club }: { l: ElementList; who: string; leader: string; club: string }) {
  return (
    <article className="ph">
      <header>
        <div>
          <p className="ph-club">{club.toUpperCase()} · GERÄTETURNEN</p>
          <h1>{l.name}{l.category && ` · ${CAT_LABEL[l.category]}`}</h1>
        </div>
        <div className="ph-who">
          <div>Turner:in: <strong>{who || '…………………………'}</strong></div>
          <div>Leitung: {leader}</div>
          <div>Stand: {numericDate(new Date())}</div>
        </div>
      </header>
      <p>{l.items.length} Elemente{l.kind === 'routine' ? ' in Wettkampf-Reihenfolge' : ''} · Kästchen: abhaken, wenn das Element sitzt.</p>
      <ol className="ph-rows">
        {l.items.map(({ element: e, note }, i) => (
          <li key={i}>
            <span className="ph-n">{l.kind === 'routine' ? i + 1 : '•'}</span>
            <span className="ph-pic">{e.pictogram && <img alt="" src={pict(e.pictogram)} />}</span>
            <div>
              <p className="ph-t">{cleanTitle(e.title)}</p>
              <span className="ph-m">{[code(e.apparatus), e.difficulty, isHeld(e.title) && 'Halteelement', e.levels.slice(0, 3).join(', '), `Nr. ${e.id}`].filter(Boolean).join(' · ')}</span>
              {e.criteria.length > 0 && <ul>{e.criteria.slice(0, 2).map((c) => <li key={c}>{c}</li>)}</ul>}
              {note && <span className="ph-note">{note}</span>}
            </div>
            <span className="ph-box" aria-hidden="true" />
          </li>
        ))}
      </ol>
      <p className="ph-foot">Bilder und Kriterien: STV-Elementkatalog, nur für den internen Vereinsgebrauch. Erstellt mit GeTu.</p>
    </article>
  )
}

/** Outside the app shell, so no rail or bottom bar. One handout per assignee (people, then groups), otherwise one blank. */
export function ElementPrint() {
  const { id = '' } = useParams()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const q = useQuery({ queryKey: ['element-list', id], queryFn: () => api.elementList(id) })
  // Without a served name (after the contract release) one's own comes from the opened people, and a locked tab has nothing to print.
  const { fields } = useKeyState()
  const held = !!fields?.held.size && fields.clubId === me.data?.club?.id
  const people = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: held && me.data?.name === '' })
  if (me.isLoading) return null
  if (!me.data) return <NoSession q={me} />
  if (needsClub(me.data)) return <Navigate to="/verein" replace />
  if (me.data.name === '' && !held) return <p role="status" className="print-page">Zum Drucken muss dein Schlüssel offen sein. <Link to={`/elemente/uebungen/${id}`}>Zurück zur Übung</Link></p>
  const leader = me.data.name || (people.data?.find((p) => p.id === me.data!.id)?.name ?? '')
  const l = q.data
  const who = l ? [...l.people, ...l.groups].map((x) => x.name) : []
  return (
    <div className="print-page">
      <div className="ph-bar">
        <Link to={`/elemente/uebungen/${id}`}>‹ Zurück zur Übung</Link>
        <button type="button" className="btn primary" onClick={() => window.print()}>Drucken oder als PDF speichern</button>
      </div>
      {q.isLoading && <p role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {l && (who.length ? who : ['']).map((w, i) => <Handout key={i} l={l} who={w} leader={leader} club={me.data.club?.name ?? ''} />)}
    </div>
  )
}
