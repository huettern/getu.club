import { WithHelp } from './Help'
import { keyState } from './crypto/store'
import { Fragment, MouseEvent, ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, Day, GroupSession, Me, Session } from './api'
import { addDays, canRelease, formatDay, formatWeek, isoWeek, mondayOf, releaseDeadline, today, formatHeading } from './dates'
import { Live, Run, useAct } from './act'
import { freedText } from './availability'
import { DayToggle, EditForm, LeaderUntil, SessionToggle } from './TrainingCard'
import { Sheet } from './Sheet'
import { Gdot } from './Gdot'
import { abbr, DNAME, buildRotated, buildTable, calendarText, canTake, filterDays, nextTraining, tableRange } from './planTable'
import { Select } from './Select'
import { Apparatus, ApparatusLegend } from './icons'
import { hasEnded } from './leiterplanung'
import { Absences } from './ParticipantAbsences'

const PHONE = '(max-width: 767px)'
/** Below 768 px; the same breakpoint as the stylesheet. */
export const usePhone = () =>
  useSyncExternalStore(
    (cb) => (matchMedia(PHONE).addEventListener('change', cb), () => matchMedia(PHONE).removeEventListener('change', cb)),
    () => matchMedia(PHONE).matches,
    () => false, // server render (tests): not a phone
  )

const short = (date: string) => `${formatDay(date).slice(0, 2)} ${Number(date.slice(8))}.`
/** Safari does not focus a button on tap, but the sheet needs a focused button to return focus to. */
const focusIt = (e: MouseEvent<HTMLElement>) => e.currentTarget.focus()

function Coaches({ g, me }: { g: GroupSession; me: Me }) {
  const named = g.slots.filter((x) => x.person)
  const open = named.length ? g.slots.length - named.length : Math.min(1, g.slots.length)
  const parts = [
    ...named.map((x) => (x.person!.id === me.id ? <b key={x.id}>{x.person!.name} (Du)</b> : <span key={x.id}>{x.person!.name}</span>)),
    ...Array.from({ length: open }, (_, i) => <span key={'o' + i} className="open">Offen</span>),
  ]
  return <span className="coaches">{parts.flatMap((p, i) => (i ? [', ', p] : [p]))}</span>
}

type Pick = { date: string; gsId: string }

function Row({ d, s, g, me, run, pick }: { d: Day; s: Session; g: GroupSession; me: Me; run: Run; pick: (e: MouseEvent<HTMLElement>) => void }) {
  const cancelled = s.status === 'cancelled' || g.status === 'cancelled'
  const take = canTake(d, s, g, me.id) && !hasEnded(s.date, s.endTime)
  const open = g.slots.find((x) => !x.person)
  return (
    <div className={'grow' + (g.slots.some((x) => x.person?.id === me.id) ? ' own' : '')}>
      <button type="button" className="gmain" aria-label={`${g.group.name}, ${formatDay(s.date)}, Details`} onClick={pick}>
        <span className="t">
          <span><Gdot color={g.group.color} /><b className={cancelled ? 'struck' : ''}>{g.group.name}</b> <span className="disc">{g.resources.map((c) => <Apparatus key={c} code={c} />)}</span>{cancelled && <span className="tag">Fällt aus</span>}</span>
          <Coaches g={g} me={me} />
        </span>
        {!take && <span className="chev" aria-hidden="true">›</span>}
      </button>
      {take && open && <button data-write className="btn primary" aria-label={`Übernehmen, ${g.group.name}, ${formatDay(s.date)}`} onClick={() => run(() => api.claim(open.id), 'Übernommen.')}>Übernehmen</button>}
    </div>
  )
}

function GroupSheet({ d, s, g, me, run, dname, onClose, onEdit }: { d: Day; s: Session; g: GroupSession; me: Me; run: Run; dname: Map<string, string>; onClose: () => void; onEdit: () => void }) {
  const cancelled = s.status === 'cancelled' || g.status === 'cancelled'
  const ended = hasEnded(s.date, s.endTime) // No actions once the session has taken place.
  const take = canTake(d, s, g, me.id) && !ended
  const holdsToday = d.sessions.some((x) => x.groups.some((y) => y.slots.some((z) => z.person?.id === me.id)))
  const manager = me.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  const act = (fn: () => Promise<unknown>, ok: string | ((r: any) => string)) => run(fn, ok).then(onClose)
  const what = `${g.group.name}, ${formatDay(s.date)}`
  return (
    <Sheet
      label={`${g.group.name}, ${formatDay(s.date)}`}
      onClose={onClose}
      head={
        <>
          <span className="trn"><span className="sq" aria-hidden="true" />{s.training.name}</span>
          <h2>{g.group.name} · {g.group.level}</h2>
          <span className="muted">{formatDay(s.date)} · {s.startTime}–{s.endTime} · {s.facility.name}</span>
          {cancelled && <span className="tag">Fällt aus</span>}
        </>
      }
    >
      {g.resources.length > 0 && (
        <div className="stack">
          <p className="lab">Geräte</p>
          <div className="sub">{g.resources.map((c) => <span key={c}><Apparatus code={c} /><small>{dname.get(c)}</small></span>)}</div>
        </div>
      )}
      <div>
        <p className="lab">Leitung</p>
        {g.slots.map((x) => {
          const own = x.person?.id === me.id
          const ok = canRelease(s.date, s.startTime)
          return (
            <div key={x.id} className="lr">
              <span className="col">
                {x.person ? <b className={own ? 'me' : ''}>{x.person.name}{own && ' (Du)'}</b> : <span className="chip open">Offen</span>}
                {x.person && x.origin === 'regular' && <small>Stammleitung</small>}
                {!cancelled && <LeaderUntil x={x} s={s} me={me} run={run} ended={ended} />}
                {own && !cancelled && !ended && <small>{ok ? `Abgeben möglich bis ${releaseDeadline(s.date, s.startTime)}` : 'Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung.'}</small>}
              </span>
              {own && !cancelled && !ended && ok && <button data-write className="btn" aria-label={`Abgeben, ${what}`} onClick={() => act(() => api.release(x.id), 'Abgegeben.')}>Abgeben</button>}
              {!x.person && take && <button data-write className="btn primary" aria-label={`Übernehmen, ${what}`} onClick={() => act(() => api.claim(x.id), 'Übernommen.')}>Übernehmen</button>}
            </div>
          )
        })}
      </div>
      <Absences s={s} g={g} me={me} absences={d.participantAbsences} />
      {holdsToday && !ended && (
        <button
          data-write
          type="button"
          className="link"
          onClick={() => window.confirm('Alle deine Trainings an diesem Tag werden freigegeben.') && act(async () => (await api.setAbsence(s.date, 'A')).releasedSlots, (n) => `Abwesend gesetzt. ${freedText(n)}`)}
        >
          Ich bin an diesem Tag abwesend
        </button>
      )}
      {manager && !ended && !keyState().support && (
        <div className="stack mgr">
          <p className="lab">Nur für die Hauptleitung</p>
          <button type="button" className="btn" onClick={onEdit}>Termin bearbeiten</button>
        </div>
      )}
    </Sheet>
  )
}

export function PhonePlan({ me }: { me: Me }) {
  const { msg, run } = useAct()
  const now = today()
  const [from, setFrom] = useState(mondayOf(now))
  const [view, setView] = useState<'tage' | 'tabelle'>('tage')
  const [tid, setTid] = useState('all')
  const [mine, setMine] = useState(false)
  const [past, setPast] = useState(false)
  const [sel, setSel] = useState<Pick | null>(null)
  const [editing, setEditing] = useState(false)
  const to = addDays(from, 6)
  const [tFrom, tTo] = [mondayOf(now), addDays(mondayOf(now), 13)]
  const inside = from >= tFrom && to <= tTo
  const table = useQuery({ queryKey: ['plan', tFrom, tTo], queryFn: () => api.plan(tFrom, tTo) })
  const other = useQuery({ queryKey: ['plan', from, to], queryFn: () => api.plan(from, to), enabled: !inside })
  const dname = DNAME
  const all = table.data ?? []
  const week = inside ? all.filter((d) => d.date >= from && d.date <= to) : other.data
  const flt = (days: Day[]) => {
    const x = tid === 'all' ? days : filterDays(days, tid, me.id)
    return mine ? filterDays(x, 'mine', me.id) : x
  }
  const trainings = buildTable(all, now).trainings
  const cards = flt(week ?? []).filter((d) => d.sessions.length > 0 || (tid === 'all' && !mine && d.calendar.length > 0))
  const earlier = cards.filter((d) => d.date < now)
  const shownCards = past ? cards : cards.filter((d) => d.date >= now)
  const next = nextTraining(all, now, me.id)
  const rot = buildRotated(all, now, me.id, mine)
  const nextCol = rot.dates.findIndex((x) => x.date >= now)
  const wide = rot.dates.length > 4

  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const th = box.current?.querySelector<HTMLElement>('[data-next]')
    if (box.current && th && wide) box.current.scrollLeft = th.offsetLeft - 62
  }, [view, wide, nextCol, rot.dates.length])

  const day = sel && [...all, ...(other.data ?? [])].find((d) => d.date === sel.date)
  const session = day?.sessions.find((x) => x.groups.some((g) => g.id === sel!.gsId))
  const group = session?.groups.find((g) => g.id === sel!.gsId)
  const pick = (date: string, gsId: string) => (e: MouseEvent<HTMLElement>) => (focusIt(e), setSel({ date, gsId }))
  const close = () => (setSel(null), setEditing(false))

  const mineToggle = <button type="button" className="btn" aria-pressed={mine} onClick={() => setMine(!mine)}>Nur meine</button>
  return (
    <>
      <div className="phead">
        <WithHelp id="trainingsplan"><h1>Trainingsplan</h1></WithHelp>
        <button type="button" className="link" onClick={() => setFrom(mondayOf(now))}>Heute</button>
      </div>
      <div className="pbar">
        {view === 'tage' && (
          <div className="weeks">
            <button className="btn icon" aria-label="Vorherige Woche" onClick={() => setFrom(addDays(from, -7))}>‹</button>
            <strong>KW {isoWeek(from)} · {formatWeek(from).replace(/ \d{4}$/, '')}</strong>
            <button className="btn icon" aria-label="Nächste Woche" onClick={() => setFrom(addDays(from, 7))}>›</button>
          </div>
        )}
        <div className="filters">
          <div className="pseg" role="group" aria-label="Ansicht">
            <button type="button" aria-pressed={view === 'tage'} onClick={() => setView('tage')}>Tage</button>
            <button type="button" aria-pressed={view === 'tabelle'} onClick={() => setView('tabelle')}>Tabelle</button>
          </div>
          {view === 'tabelle' && mineToggle}
        </div>
        {view === 'tage' && (
          <div className="filters">
            {mineToggle}
            <Select label="Training" hideLabel value={tid} onChange={setTid} options={[{ value: 'all', label: 'Alle Trainings' }, ...trainings.map((x) => ({ value: x.id, label: x.name }))]} />
          </div>
        )}
      </div>
      <ApparatusLegend />
      {(table.isError || other.isError) && <p role="alert" className="error">Der Plan konnte nicht geladen werden.</p>}

      {view === 'tage' && (
        <>
          {next && (
            <button type="button" className="next" onClick={pick(next.day.date, next.group.id)}>
              <span className="lab">Dein nächstes Training</span>
              <b>{formatDay(next.day.date)} · {next.group.group.name} · {next.session.startTime}</b>
              <span className="muted">
                {[next.group.resources.map(abbr).join(' · '), (c => c.length ? 'mit ' + c.join(', ') : '')(next.group.slots.flatMap((x) => (x.person && x.person.id !== me.id ? [x.person.name] : [])))].filter(Boolean).join(' · ')}
              </span>
            </button>
          )}
          {week?.length === 0 && <p>Diese Woche gibt es keine Trainings.</p>}
          {earlier.length > 0 && <button type="button" className="btn" aria-expanded={past} onClick={() => setPast(!past)}>{past ? 'Frühere ausblenden' : `Frühere anzeigen (${earlier.length})`}</button>}
          {shownCards.map((d) => (
            <section key={d.date} className="pday">
              <div className="dayhead">
                <h2>{formatHeading(d.date)}</h2>
                <DayToggle date={d.date} sessions={week?.find((x) => x.date === d.date)?.sessions ?? []} me={me} run={run} />
                {(['A', 'E'] as const).map((k) => {
                  const names = d.absences.filter((a) => a.kind === k).map((a) => a.person.name)
                  return names.length > 0 && <span key={k} className="muted">{k === 'A' ? 'Abwesend' : 'Eventuell'}: {names.join(', ')}</span>
                })}
              </div>
              {d.calendar.map((c) => <p key={c.id ?? c.label} className="note">{calendarText(c)}</p>)}
              {d.clashes.map((c, i) => (
                <p key={i} role="alert" className="clash">
                  Gerätekonflikt: {c.from}–{c.to} · {c.facility.name} · {dname.get(c.resource) ?? abbr(c.resource)}: {c.groups.map((g) => g.group).join(' und ')}, die Halle hat nur {c.capacity}
                </p>
              ))}
              {d.sessions.map((s) => (
                <div key={s.id} className="psess">
                  <header className="thead">
                    <span className="sq" aria-hidden="true" />
                    <b className={s.status === 'cancelled' ? 'struck' : ''}>{s.training.name}</b>
                    <span className="muted">{s.startTime}–{s.endTime} · {s.facility.name}</span>
                    {s.status === 'cancelled' && <span className="tag">Fällt aus</span>}
                    <SessionToggle s={s} me={me} run={run} />
                  </header>
                  {s.groups.map((g) => (
                    <Fragment key={g.id}>
                      <Row d={d} s={s} g={g} me={me} run={run} pick={pick(d.date, g.id)} />
                      <Absences s={s} g={g} me={me} absences={d.participantAbsences} />
                    </Fragment>
                  ))}
                </div>
              ))}
            </section>
          ))}
        </>
      )}

      {view === 'tabelle' && (
        <>
          <h2>{tableRange(now)}</h2>
          {table.data && rot.trainings.length === 0 && <p>{mine ? 'Du hast in diesen zwei Wochen keine Trainings.' : 'Keine Trainings.'}</p>}
          {rot.trainings.length > 0 && (
            <div className="scroll ptab" ref={box}>
              <table className="plan" style={wide ? { width: 62 + rot.dates.length * 72 } : undefined}>
                <colgroup><col style={{ width: 62 }} />{rot.dates.map((x) => <col key={x.date} />)}</colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} scope="col" className="gr">Gruppe</th>
                    {rot.weeks.map((w) => <th key={w.label} colSpan={w.span} scope="colgroup">{w.label}</th>)}
                  </tr>
                  <tr>
                    {rot.dates.map((x, i) => (
                      <th key={x.date} scope="col" className={i === nextCol ? 'nx' : ''} {...(i === nextCol ? { 'data-next': '' } : {})}>
                        {short(x.date)}{x.closed && <small className="block">{x.closed}</small>}
                      </th>
                    ))}
                  </tr>
                </thead>
                {rot.trainings.map((t) => (
                  <tbody key={t.id}>
                    <tr className="trh">
                      <th colSpan={rot.dates.length + 1} scope="colgroup" className="thead"><span>{t.name} · {t.time}</span></th>
                    </tr>
                    {t.groups.map((g) => (
                      <tr key={g.id}>
                        <th scope="row" className={'gr' + (g.cells.some((c) => c.mine) ? ' own' : '')}>{g.name}</th>
                        {g.cells.map((c, i) => {
                          const date = rot.dates[i]
                          if (date.closed !== null || c.cell.kind === 'none') return <td key={date.date} className="none" title="kein Training">–</td>
                          const label = `${g.name}, ${formatDay(date.date)}`
                          return (
                            <td key={date.date} className={'c' + (c.mine ? ' own' : '')}>
                              <button type="button" className="cellbtn" aria-label={label} onClick={pick(date.date, c.gsId!)}>
                                {c.cell.kind === 'cancelled' ? <span className="none">Fällt aus</span> : c.cell.resources.length === 0 ? <span className="none">frei</span> : <span className="subs">{c.cell.resources.map((x) => <Apparatus key={x} code={x} size={12} />)}</span>}
                              </button>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          )}
        </>
      )}

      {sel && day && session && group && (
        <GroupSheet d={day} s={session} g={group} me={me} run={run} dname={dname} onClose={close} onEdit={() => setEditing(true)} />
      )}
      {sel && session && group && editing && (
        <Sheet full label="Termin bearbeiten" onClose={() => setEditing(false)} head={<><h2>Termin bearbeiten</h2><span className="muted">{group.group.name} · {formatDay(session.date)}</span></>}>
          <EditForm g={group} run={run} />
        </Sheet>
      )}
      <Live msg={msg} />
    </>
  )
}
