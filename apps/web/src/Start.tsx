import { Link, useOutletContext } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, GroupSession, Me, Session } from './api'
import { useState } from 'react'
import { addDays, formatDay, groupByDate, today, formatHeading } from './dates'
import { hasFeature } from './club'
import { myUpcoming, nextTrainingDay } from './planTable'
import { canUndo, coachParts, groupGaps, groupLabel, nextLabel, phaseOf, slotGroups } from './startLogic'
import { usePhone } from './phone'
import { Segmented } from './Segmented'
import { Live, useAct } from './act'
import { Apparatus } from './icons'
import { LiveTile } from './Wettkaempfe'
import { conflictQuestion } from './leiterplanung'

const Coaches = ({ g, me }: { g: GroupSession; me: Me }) => {
  const names = g.slots.flatMap((x) => (x.person ? [x.person.id === me.id ? 'Du' : x.person.name] : []))
  const open = g.slots.length - names.length
  if (!names.length) return <>Leitung offen</>
  return <>Leitung: {names.join(', ')}{open > 0 && ', offen'}</>
}
const disc = (g: GroupSession) => g.resources.flatMap((c, i) => [i > 0 && ' · ', <Apparatus key={c} code={c} />])
const detail = (s: Session, g: GroupSession, me: Me) => (
  <>{s.startTime}–{s.endTime} · {s.facility.name}{g.resources.length > 0 && <> · {disc(g)}</>} · <Coaches g={g} me={me} /></>
)
const Leitung = ({ g, me, end }: { g: GroupSession; me: Me; end: string }) => {
  const { names, open, untils } = coachParts(g, me.id, end)
  if (!names.length && !open) return <span className="muted">–</span>
  return (
    <>
      {names.map((n, i) => <span key={i}>{i > 0 && ', '}{n === 'Du' ? <b>Du</b> : n}</span>)}
      {open > 0 && <>{names.length > 0 && ', '}<b className="warn">{open > 1 && `${open}× `}Leitung offen</b> <Link to="/leiterplanung">Übernehmen</Link></>}
      {untils.map((u) => <small key={u} className="muted"><br />{u}</small>)}
    </>
  )
}
const Chev = () => <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>

export function Start() {
  const me = useOutletContext<Me>()
  const now = today()
  const to = addDays(now, 14)
  const [tp, att] = [hasFeature(me, 'trainingsplan'), hasFeature(me, 'attendance')]
  const plan = useQuery({ queryKey: ['plan', now, to], queryFn: () => api.plan(now, to), enabled: tp })
  const board = useQuery({ queryKey: ['board', now], queryFn: () => api.board(now, addDays(now, 60)), enabled: tp })
  const days = plan.data ?? []
  const upcoming = myUpcoming(days, now, me.id)
  const [next, ...after] = upcoming
  const nday = nextTrainingDay(days, now)
  const open = board.data ?? []
  // The tile of a contest that is live now; a club without keys, or a locked tab, has none.
  const contests = useQuery({ queryKey: ['contests', 'live'], queryFn: () => api.contests(), enabled: hasFeature(me, 'contests'), retry: false, refetchInterval: 15_000 })
  const liveContests = (contests.data ?? []).filter((c) => c.status === 'live')
  // A new club has no training yet: its admins get the first steps (ADR 0026 §6).
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings, enabled: tp && me.roles.includes('club_admin') })
  const { msg, run } = useAct()
  const [view, setView] = useState('')
  const manager = me.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  const tasks = useQuery({ queryKey: ['tasks'], queryFn: () => api.tasks(), enabled: att && manager })
  const [allTasks, setAllTasks] = useState(false)
  const phone = usePhone()
  const [allGroups, setAllGroups] = useState(false)
  const [done, setDone] = useState<{ id: string; label: string; undo: boolean } | null>(null)
  const gaps = tasks.data?.attendance ?? []
  const nMine = gaps.filter((t) => t.mine).length
  const mine = (view || (nMine ? 'mine' : 'all')) === 'mine'
  const shown = groupGaps(gaps, mine).flatMap(([, l]) => l)
  const hhmm = new Date().toTimeString().slice(0, 5)
  const phase = next ? phaseOf(next.day.date, next.session.startTime, next.session.endTime, now, hhmm) : 'upcoming'
  return (
    <div className="start">
      <header>
        <h1>{me.name ? `Hoi ${me.name.split(' ')[0]}` : 'Hoi'}</h1>
        <p className="muted">{formatHeading(today())}</p>
      </header>
      {plan.isError && <p role="alert" className="error">Der Plan konnte nicht geladen werden.</p>}
      {trainings.data?.length === 0 && (
        <section className="card" aria-label="Erste Schritte">
          <h2>Erste Schritte</h2>
          <ul>
            <li><Link to="/admin/trainingsplan">Halle und Training anlegen</Link></li>
            <li><Link to="/admin/personen">Personen einladen</Link></li>
            <li><Link to="/admin/personen">Einen zweiten Admin bestimmen</Link>: fällt jemand aus, bleibt der Verein bedienbar.</li>
          </ul>
        </section>
      )}
      <div className="scols">
        {(tp || gaps.length > 0 || liveContests.length > 0) && <div className="smain">
          {liveContests.map((c) => <LiveTile key={c.id} c={c} />)}
          {gaps.length > 0 && (
            <section className="card snext sgaps" aria-label="Offene Anwesenheiten">
              <p className="lab">Offene Anwesenheiten</p>
              {nMine > 0 && <Segmented label="Anzeigen" hideLabel value={mine ? 'mine' : 'all'} onChange={setView} options={[{ value: 'mine', label: `Meine (${nMine})` }, { value: 'all', label: `Alle (${gaps.length})` }]} />}
              {groupByDate(allTasks ? shown : shown.slice(0, 5), (t) => t.date).map(([d, list]) => (
                <div key={d}>
                  <h3 className="sdh">{formatHeading(d)}</h3>
                  <div className="slist">
                    {list.map((t) => (
                      <Link key={t.sessionId} to={`/anwesenheit?date=${t.date}&group=${t.group.id}`}>
                        <span><b>{t.group.name}{t.mine && <span className="tag">Deine</span>}</b><small className="open">{t.training.name} · {t.startTime} · nicht erfasst</small></span><Chev />
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
              {shown.length > 5 && <button type="button" className="link" onClick={() => setAllTasks(!allTasks)}>{allTasks ? 'Weniger anzeigen' : `Alle anzeigen (${shown.length})`}</button>}
            </section>
          )}
          {tp && <section className="card snext">
            <p className="lab">{nextLabel(phase, next?.day.date === now, att)}</p>
            {next ? (
              <>
                <h2>{formatHeading(next.day.date)} · {groupLabel(next.group.group)}</h2>
                <p className="muted">{detail(next.session, next.group, me)}</p>
                <div className="bar">
                  {att && next.day.date <= now && <Link className="btn primary" to={`/anwesenheit?date=${next.day.date}`}>Anwesenheit erfassen</Link>}
                  <Link className="btn" to="/trainingsplan">Trainingsplan</Link>
                </div>
              </>
            ) : (
              plan.data && (
                <>
                  <h2>Kein Training in den nächsten 14 Tagen</h2>
                  <div className="bar"><Link className="btn" to="/trainingsplan">Trainingsplan</Link></div>
                </>
              )
            )}
            {nday && phone && !allGroups && <button type="button" className="btn" onClick={() => setAllGroups(true)}>Alle Gruppen anzeigen</button>}
            {nday && (!phone || allGroups) && (
              <div className="sscroll">
                <table className="stbl" role="table">
                  <caption>Nächster Trainingstag · alle Gruppen · {formatHeading(nday.day.date)}{nday.day.date === now && ' (heute)'}</caption>
                  <thead><tr role="row"><th scope="col" role="columnheader">Zeit</th><th scope="col" role="columnheader">Gruppe</th><th scope="col" role="columnheader">Geräte</th><th scope="col" role="columnheader">Leitung</th></tr></thead>
                  <tbody>
                    {slotGroups(nday.rows).flatMap(({ time, rows }) => rows.map(({ session, group }, i) => (
                      <tr role="row" key={group.id} className={group.slots.some((x) => x.person?.id === me.id) ? 'own' : ''}>
                        <td role="cell">{i === 0 && time}</td>
                        <th scope="row" role="rowheader">{groupLabel(group.group)}</th>
                        <td role="cell">{group.resources.length ? disc(group) : <span className="muted">kein Geräteplan</span>}</td>
                        <td role="cell"><Leitung g={group} me={me} end={session.endTime} /></td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            )}
          </section>}

          {after.length > 0 && open.length > 0 && (
            <section>
              <h2>Danach</h2>
              <div className="slist">
                {after.slice(0, 3).map(({ day, session, group }) => (
                  <div key={group.id}>
                    <b>{formatDay(day.date)} · {groupLabel(group.group)}</b>
                    <span className="muted">{detail(session, group, me)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>}

        {tp && <section className="slinks">
          {done && (
            <p role="status" className="sdone">
              Übernommen: {done.label}.{' '}
              {done.undo && <button data-write type="button" className="link" onClick={() => run(async () => { await api.release(done.id); setDone(null) }, 'Rückgängig gemacht.')}>Rückgängig</button>}
            </p>
          )}
          {open.length > 0 ? (
            <>
              <h2>Offene Leitungsplätze ({open.length})</h2>
              <div className="slist">
                {open.slice(0, 3).map(({ slot, session: t, groupSession: g, myConflict }) => (
                  <div key={slot.id} className="sopen">
                    <span><b>{formatDay(t.date)} · {groupLabel(g.group)}</b><small>{t.startTime}–{t.endTime} · {t.training.name}</small>{myConflict && <small className="open">Du leitest dann schon {myConflict.group.name}</small>}</span>
                    <button data-write className="btn take" aria-label={`Übernehmen, ${groupLabel(g.group)}, ${formatDay(t.date)}`} onClick={() => (!myConflict || window.confirm(conflictQuestion(myConflict.group.name))) && run(async () => { await api.claim(slot.id); setDone({ id: slot.id, label: `${formatDay(t.date)} · ${groupLabel(g.group)}`, undo: canUndo(t.date, t.startTime) }) }, '', slot.id)}>Übernehmen</button>
                  </div>
                ))}
                <Link to="/leiterplanung"><b>Alle in der Leiterplanung</b><Chev /></Link>
              </div>
            </>
          ) : upcoming.length > 0 && (
            <>
              <h2>Meine nächsten Einsätze</h2>
              <div className="slist">
                {upcoming.slice(0, 3).map(({ day, session, group }) => (
                  <div key={group.id + day.date}><b>{formatDay(day.date)} · {groupLabel(group.group)}</b><span className="muted">{detail(session, group, me)}</span></div>
                ))}
              </div>
            </>
          )}
        </section>}
        <Live msg={msg} />
      </div>
    </div>
  )
}
