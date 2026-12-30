import { WithHelp } from './Help'
import { ReactNode, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, BoardEntry, Me } from './api'
import { addDays, foldDates, formatDay, groupByDate, mondayOf, today, formatHeading } from './dates'
import { conflictQuestion, coLeadersLine, hasEnded, isOpen, weekLabel } from './leiterplanung'
import { Live, useAct } from './act'
import { abbr } from './planTable'
import { Gdot } from './Gdot'
import { groupLabel } from './startLogic'
import { ApparatusLegend } from './icons'
import { Select } from './Select'
import { Segmented } from './Segmented'
import { isManager } from './contestUi'
import { CoachOverview } from './CoachOverview'

/** One list row: a colour square and a bold title, grey meta lines, and one action on the right. */
export function Item({ title, color, lines, action }: { title: string; color?: string | null; lines: ReactNode[]; action: ReactNode }) {
  return (
    <div className="it">
      <span className="t">
        <span className="g"><span className="sq" aria-hidden="true" /><Gdot color={color} />{title}</span>
        {/* Lines break only between their " · " parts, never inside a time or a discipline list. */}
        {lines.map((l, i) => <span key={i} className="m">{typeof l === 'string' ? l.split(' · ').map((p, k) => <span key={k}>{k > 0 && ' · '}<span className="nw">{p}</span></span>) : l}</span>)}
      </span>
      {action}
    </div>
  )
}

/** «Leiterplanung»: the open places, and for the head coach also the overview of who leads when. */
export function Board() {
  const me = useOutletContext<Me>()
  const [params, setParams] = useSearchParams()
  const manager = isManager(me)
  const over = manager && params.get('ansicht') === 'uebersicht'
  return (
    <>
      <WithHelp id="leiterplanung"><h1>Leiterplanung</h1></WithHelp>
      {manager && <Segmented hideLabel label="Ansicht" value={over ? 'uebersicht' : 'offen'} onChange={(v) => setParams(v === 'uebersicht' ? { ansicht: v } : {}, { replace: true })} options={[{ value: 'offen', label: 'Offene Plätze' }, { value: 'uebersicht', label: 'Übersicht' }]} />}
      {over ? <CoachOverview /> : <OpenPlaces />}
    </>
  )
}

function OpenPlaces() {
  const { msg, run } = useAct()
  const from = today()
  const board = useQuery({ queryKey: ['board', from], queryFn: () => api.board(from, addDays(from, 60)) })
  const [training, setTraining] = useState('')
  const [later, setLater] = useState(false)
  const [open, setOpen] = useState<string[]>([])
  const all = (board.data ?? []).filter((e) => !hasEnded(e.session.date, e.session.endTime))
  const trainings = [...new Map(all.map((e) => [e.session.training.id, e.session.training.name]))]
  const days = groupByDate(all.filter((e) => !training || e.session.training.id === training), (e) => e.session.date)
  const fold = foldDates(days.map(([d]) => d), from)
  const nextWeeks = groupByDate(fold.next, mondayOf)
  const by = new Map(days)
  const count = (d: string) => by.get(d)!.length
  const sum = (ds: string[]) => ds.reduce((n, d) => n + count(d), 0)
  const n = all.filter((e) => e.session.date < addDays(from, 14)).length

  const list = (entries: BoardEntry[]) => (
    <div className="list">
      {entries.map(({ slot, session: t, groupSession: g, myConflict }) => (
        <Item
          key={slot.id}
          title={groupLabel(g.group)}
          color={g.group.color}
          lines={[`${t.training.name} · ${t.startTime}–${t.endTime} · ${g.resources.length ? g.resources.map(abbr).join(' ') : 'ohne Geräteplan'}`, coLeadersLine(g.slots), ...(myConflict ? [`Du leitest dann schon ${myConflict.group.name}`] : [])]}
          action={
            <button data-write className="btn take" aria-label={`Übernehmen, ${groupLabel(g.group)}, ${formatDay(t.date)}`} onClick={() => (!myConflict || window.confirm(conflictQuestion(myConflict.group.name))) && run(() => api.claim(slot.id), 'Übernommen.', slot.id)}>Übernehmen</button>
          }
        />
      ))}
    </div>
  )
  const folded = (d: string) => {
    const on = isOpen(days.length, open.includes(d))
    return (
      <div key={d}>
        <button type="button" className="fold" aria-expanded={on} onClick={() => setOpen(on ? open.filter((x) => x !== d) : [...open, d])}>
          <b>{formatHeading(d)}</b>
          <span className="fr"><span className="cnt">{count(d)} offen</span><span aria-hidden="true">{on ? '⌃' : '⌄'}</span></span>
        </button>
        {on && list(by.get(d)!)}
      </div>
    )
  }

  return (
    <>
      {board.isError && <p role="alert" className="error">Die Leiterplanung konnte nicht geladen werden.</p>}
      {all.length === 0 && board.data && <p>Im Moment gibt es keine offenen Trainings.</p>}
      {all.length > 0 && (
        <div className="bsum">
          <p><strong>{n} {n === 1 ? 'offener Platz' : 'offene Plätze'}</strong> in den nächsten zwei Wochen. Deine eigenen Trainings findest du unter <Link to="/meine">Meine Einsätze</Link>.</p>
          <Select label="Training:" value={training} onChange={setTraining} options={[{ value: '', label: 'Alle Trainings' }, ...trainings.map(([value, label]) => ({ value, label }))]} />
        </div>
      )}
      {fold.open.map((d) => (
        <section key={d} aria-labelledby={'d' + d}>
          <h2 id={'d' + d} className="dayh">{formatHeading(d)} <span className="cnt">{count(d)} offen</span></h2>
          {list(by.get(d)!)}
        </section>
      ))}
      {nextWeeks.map(([w, ds]) => (
        <section key={w} aria-labelledby={'w' + w}>
          <h2 id={'w' + w} className="dayh sm">{weekLabel(ds[0], from)}</h2>
          {ds.map(folded)}
        </section>
      ))}
      {fold.later.length > 0 && (
        <div className="later">
          <button type="button" className="btn" aria-expanded={isOpen(days.length, later)} onClick={() => setLater(!later)}>Spätere Termine · {sum(fold.later)} offen</button>
          {isOpen(days.length, later) && fold.later.map(folded)}
        </div>
      )}
      <ApparatusLegend />
      <Live msg={msg} />
    </>
  )
}
