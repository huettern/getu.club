import { WithHelp } from './Help'
import { useEffect, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Absence, api, Day, Me } from './api'
import { LABELS, dayNote, deadlineToday, ledGroups, monthPage, nextAnswer, planChunks, rangeError, rangeMessage, rangeSentence, rangeSlots, freedText, releaseQuestion, untilWarning } from './availability'
import { hasFeature } from './club'
import { MeineEinsaetze } from './MeineEinsaetze'
import { hasEnded } from './leiterplanung'
import { addDays, canRelease, releaseDeadline, formatDay, mondayOf, today, trainingDates, formatHeading } from './dates'
import { Fade } from './Fade'
import { Live, Run, useAct } from './act'
import { DayTable, DayToggle, LeaderUntil, More } from './TrainingCard'
import { isManager } from './contestUi'
import { MONTH_NAMES } from './pay'
import { PhonePlan, usePhone } from './phone'
import { Gdot } from './Gdot'
import { abbr, DNAME, buildTable, calendarText, filterDays, tableRange } from './planTable'
import { Apparatus, ApparatusLegend } from './icons'

const useMe = () => useOutletContext<Me>()

const FILTER = (on: boolean) => ({ className: 'fchip', 'aria-pressed': on })

export function Plan() {
  const me = useMe()
  return usePhone() ? <PhonePlan me={me} /> : <DesktopPlan me={me} />
}

function DesktopPlan({ me }: { me: Me }) {
  const { msg, run } = useAct()
  const now = today()
  const [from, setFrom] = useState(mondayOf(now))
  const [tid, setTid] = useState('all')
  const [mine, setMine] = useState(false)
  const [past, setPast] = useState(false)
  // One range for the table, the day list and the navigator: two weeks from `from`.
  const table = useQuery({ queryKey: ['plan', from, addDays(from, 13)], queryFn: () => api.plan(from, addDays(from, 13)) })
  const dname = DNAME
  const trainings = buildTable(table.data ?? [], from).trainings
  const flt = (days: Day[]) => {
    const x = tid === 'all' ? days : filterDays(days, tid, me.id)
    return mine ? filterDays(x, 'mine', me.id) : x
  }
  const t = buildTable(flt(table.data ?? []), from)
  const columns = t.trainings
  const cards = flt(table.data ?? []).filter((d) => d.sessions.length > 0 || (tid === 'all' && !mine && d.calendar.length > 0))
  const earlier = cards.filter((d) => d.date < now)
  const shownCards = past ? cards : cards.filter((d) => d.date >= now)
  const cols = columns.reduce((n, x) => n + x.groups.length, 0)
  return (
    <>
      <div className="row">
        <WithHelp id="trainingsplan"><h1>Trainingsplan</h1></WithHelp>
        <div className="weeks">
          <button className="btn icon" aria-label="Vorherige Woche" onClick={() => setFrom(addDays(from, -7))}>‹</button>
          <strong>{tableRange(from)}</strong>
          <button className="btn icon" aria-label="Nächste Woche" onClick={() => setFrom(addDays(from, 7))}>›</button>
          <button className="btn" onClick={() => setFrom(mondayOf(now))}>Heute</button>
        </div>
      </div>
      <Fade><div className="filters one" role="group" aria-label="Zeigen">
        <button type="button" className="btn" aria-pressed={mine} onClick={() => setMine(!mine)}>Nur meine</button>
        <span className="vsep" aria-hidden="true" />
        <button {...FILTER(tid === 'all')} onClick={() => setTid('all')}>Alle Trainings</button>
        {trainings.map((x) => (
          <button key={x.id} {...FILTER(tid === x.id)} onClick={() => setTid(x.id)}>
            <span className="sq" aria-hidden="true" />{x.name}
          </button>
        ))}
      </div></Fade>
      <ApparatusLegend />
      {table.isError && <p role="alert" className="error">Der Plan konnte nicht geladen werden.</p>}

      {table.data && cols === 0 && <p>Keine Trainings.</p>}
      {cols > 0 && (
        <Fade className="tbl"><div className="scroll">
          <table className="plan tplan">
            <thead>
              <tr>
                <th rowSpan={2} scope="col">Datum</th>
                {columns.map((x) => (
                  <th key={x.id} colSpan={x.groups.length} scope="colgroup" className="thead">
                    <span className="sq" aria-hidden="true" />{x.name}
                  </th>
                ))}
              </tr>
              <tr>{columns.flatMap((x) => x.groups.map((g) => <th key={g.id} scope="col"><Gdot color={g.color} />{g.name}<small className="muted block">{g.level}</small></th>))}</tr>
            </thead>
            {t.weeks.map((w) => (
              <tbody key={w.label}>
                <tr className="wk"><th colSpan={cols + 1} scope="rowgroup">{w.label}</th></tr>
                {w.rows.length === 0 && <tr><td colSpan={cols + 1} className="none">Keine Trainings</td></tr>}
                {w.rows.map((r) => (
                  <tr key={r.date} className={r.date === now ? 'today' : ''}>
                    <th scope="row">
                      {formatDay(r.date)}{r.date === now && <span className="tag">Heute</span>}
                      {r.notes.map((n) => <small key={n} className="muted">{n}</small>)}
                    </th>
                    {r.closed !== null ? (
                      <td colSpan={cols} className="none">{r.closed}</td>
                    ) : (
                      columns.flatMap((x) => x.groups.map((g) => {
                        const c = r.cells.get(g.id) ?? { kind: 'none' as const }
                        if (c.kind === 'none') return <td key={g.id} className="none" title="kein Training">–</td>
                        if (c.kind === 'cancelled') return <td key={g.id} className="none">Fällt aus</td>
                        if (c.resources.length === 0) return <td key={g.id} className="none free" title="Training ohne Geräteplan">frei</td>
                        return <td key={g.id}><div className="subs">{c.resources.map((d) => <Apparatus key={d} code={d} />)}</div></td>
                      }))
                    )}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div></Fade>
      )}

      <div className="noprint">
        <h2>Tage</h2>
        {earlier.length > 0 && <button type="button" className="btn" aria-expanded={past} onClick={() => setPast(!past)}>{past ? 'Frühere Tage ausblenden' : `Frühere Tage anzeigen (${earlier.length})`}</button>}
        {shownCards.map((d) => (
          <section key={d.date} className="day">
            <div className="dayhead">
              <h2>{formatHeading(d.date)}</h2>
              {d.sessions.length > 0 && <span className="muted">{[...new Set(d.sessions.map((x) => x.facility.name))].join(', ')}, {d.sessions.reduce((n, x) => n + x.groups.length, 0)} Gruppen</span>}
              <DayToggle date={d.date} sessions={table.data?.find((x) => x.date === d.date)?.sessions ?? []} me={me} run={run} />
              {(['A', 'E'] as const).map((k) => {
                const names = d.absences.filter((a) => a.kind === k).map((a) => a.person.name)
                return names.length > 0 && <span key={k} className="muted">{k === 'A' ? 'Abwesend' : 'Eventuell'}: {names.join(', ')}</span>
              })}
            </div>
            {d.calendar.map((c) => <p key={c.id ?? c.label} className="note">{calendarText(c)}</p>)}
            {d.clashes.length > 0 && (
              <div role="alert" className="clash clashbox">
                <div>
                  <b>{d.clashes.length} {d.clashes.length === 1 ? 'Gerätekonflikt' : 'Gerätekonflikte'}</b>
                  {d.clashes.map((c, i) => <div key={i}>{c.from}–{c.to}, {new Set(d.sessions.map((x) => x.facility.id)).size > 1 && `${c.facility.name}, `}{dname.get(c.resource) ?? abbr(c.resource)}: {c.groups.map((g) => g.group).join(' und ')}</div>)}
                </div>
                {isManager(me) && <Link className="btn" to="/admin/trainingsplan">Reihenfolge ändern</Link>}
              </div>
            )}
            {d.sessions.length > 0 && <DayTable day={d} me={me} run={run} />}
          </section>
        ))}
      </div>
      <Live msg={msg} />
    </>
  )
}

export function Mine() {
  const me = useMe()
  const [params] = useSearchParams()
  const stats = hasFeature(me, 'attendance')
  const view = stats && params.get('ansicht') === 'statistik' ? 'statistik' : 'planen'
  return (
    <>
      <WithHelp id="meine-einsaetze"><h1>Meine Einsätze</h1></WithHelp>
      {stats && (
        <nav className="tabs htabs" aria-label="Meine Einsätze">
          {([['planen', 'Planen', ''], ['statistik', 'Statistik', '?ansicht=statistik']] as const).map(([v, label, search]) => (
            <Link key={v} className={'tab' + (view === v ? ' active' : '')} aria-current={view === v ? 'page' : undefined} to={{ search }}>{label}</Link>
          ))}
        </nav>
      )}
      {view === 'statistik' ? <MeineEinsaetze /> : <Planning me={me} />}
    </>
  )
}

function Planning({ me }: { me: Me }) {
  const { msg, run } = useAct()
  const from = today()
  const [months, setMonths] = useState(1)
  const [holidays, setHolidays] = useState(false)
  // Slots given up on this screen, by date: after a reload the plan no longer says who held them.
  const [released, setReleased] = useState<Record<string, string[]>>({})
  // Pages of 62 days, which take two plan calls because the plan takes at most 31 days each, up to about ten months.
  const plan = useInfiniteQuery({
    queryKey: ['mine', from],
    initialPageParam: from,
    queryFn: async ({ pageParam }) => [...(await api.plan(pageParam, addDays(pageParam, 30))), ...(await api.plan(addDays(pageParam, 31), addDays(pageParam, 61)))],
    getNextPageParam: (_l, _a, last) => (addDays(last, 62) > addDays(from, 300) ? undefined : addDays(last, 62)),
  })
  const all = plan.data?.pages.flat()
  const { shown: dates, next } = monthPage(trainingDates(all ?? [], Infinity), months)
  // A shown month is complete once a later one is loaded, or nothing more can be.
  const { hasNextPage, isFetching, isError, fetchNextPage } = plan
  useEffect(() => { if (!next && hasNextPage && !isFetching && !isError) fetchNextPage() }, [next, hasNextPage, isFetching, isError, fetchNextPage])
  const last = dates[dates.length - 1]
  const absences = useQuery({ queryKey: ['absences', from, last], queryFn: () => api.absences(from, last, true), enabled: !!last, placeholderData: (p) => p })
  const mine = (all ?? []).filter((d) => d.date <= addDays(from, 60)).flatMap((d) =>
    d.sessions.filter((x) => x.status === 'planned').flatMap((x) =>
      x.groups.filter((g) => g.status === 'planned').flatMap((g) => g.slots.filter((s) => s.person?.id === me.id && !hasEnded(x.date, x.endTime)).map((s) => ({ s, t: x, g }))),
    ),
  )
  const heads = useQuery({ queryKey: ['head-coaches'], queryFn: api.headCoaches }).data ?? []
  const kind = (date: string) => absences.data?.find((a) => a.date === date)?.kind
  const set = (date: string, k: Absence['kind'] | null, led: string[]) => {
    if (k === 'A' && led.length && !window.confirm(releaseQuestion(led))) return
    run(
      async () => {
        if (!k) return void (await api.clearAbsence(date))
        const n = (await api.setAbsence(date, k)).releasedSlots
        if (n) setReleased((r) => ({ ...r, [date]: led }))
        return n
      },
      (n) => (k === 'A' ? `Abwesend gesetzt. ${freedText(n ?? 0)}` : 'Gespeichert.'),
    )
  }
  return (
    <>
      <h2>Meine nächsten Trainings</h2>
      {plan.isError && <p role="alert" className="error">Der Plan konnte nicht geladen werden.</p>}
      {plan.isLoading && <p role="status" className="muted">Lädt …</p>}
      {all && mine.length === 0 && <p>Du hast in den nächsten 60 Tagen keine Trainings.</p>}
      {mine.length > 0 && (
        <div className="list mt">
          {mine.map(({ s, t, g }) => {
            const ok = canRelease(t.date, t.startTime)
            const early = untilWarning(s.until, t.endTime)
            const due = ok && deadlineToday(t.date, t.startTime, from)
            const what = `${g.group.name}, ${formatDay(t.date)}`
            return (
              <div key={s.id} className="mtr">
                <span className="t">
                  <strong>{formatDay(t.date)}, {g.group.name}</strong>
                  <span className="muted">{t.startTime}–{t.endTime}, {t.facility.name}</span>
                  {early && <b className="until">{early}</b>}
                  {due && <b className="until">{due}</b>}
                  {!ok && <span className="muted">Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung{heads.map((h, i) => <span key={h.id}>{i ? ', ' : ': '}{h.email ? <a href={`mailto:${h.email}`}>{h.name}</a> : h.name}</span>)}.</span>}
                </span>
                <span className="subs">{g.resources.map((c) => <Apparatus key={c} code={c} />)}</span>
                <More label={`Früher gehen oder abgeben, ${what}`} head={<><h2>{g.group.name}</h2><span className="muted">{formatDay(t.date)}{ok && ` · Abgeben möglich bis ${releaseDeadline(t.date, t.startTime)}`}</span></>}>
                  {(close) => (
                    <>
                      <LeaderUntil x={s} s={t} me={me} run={run} ended={false} />
                      {ok && <button data-write type="button" className="btn" aria-label={`Abgeben, ${what}`} onClick={() => run(() => api.release(s.id), 'Abgegeben.').then(close)}>Abgeben</button>}
                    </>
                  )}
                </More>
              </div>
            )
          })}
        </div>
      )}
      {mine.length > 0 && <p className="muted">Abgeben geht bis 48 Stunden vorher. Danach melde dich bei der Hauptleitung.</p>}
      <div className="row">
        <h2>Wann kannst du?</h2>
        <button data-write type="button" className="btn" aria-expanded={holidays} onClick={() => setHolidays(!holidays)}>Ferien eintragen</button>
      </div>
      {all && dates.length === 0 && !hasNextPage && <p className="muted">Keine Trainingstage.</p>}
      {(holidays || dates.length > 0) && (
        <div className="list av">
          {holidays && <Holidays me={me} run={run} onClose={() => setHolidays(false)} />}
          {dates.map((date) => {
            const k = kind(date)
            const day = all?.find((d) => d.date === date)
            const led = ledGroups(day, me.id)
            const note = dayNote(released[date] ?? [], led)
            return (
              <div key={date} className="avr">
                <strong>{formatDay(date)}{day?.calendar.map((c) => <small key={c.id ?? c.label} className="muted block">{calendarText(c)}</small>)}</strong>
                <span className={!led.length && released[date] ? 'warnw' : 'muted'}>{note}</span>
                <div className="segm" role="group" aria-label={`Verfügbarkeit ${formatDay(date)}`}>
                  {(['P', 'E', 'A'] as const).map((x) => <button data-write key={x} type="button" aria-pressed={k === x} onClick={() => set(date, nextAnswer(k, x), led)}>{LABELS[x]}</button>)}
                </div>
              </div>
            )
          })}
          {next && <div className="avr"><button type="button" className="link" onClick={() => setMonths(months + 1)}>{MONTH_NAMES[Number(next.slice(5)) - 1]} anzeigen</button></div>}
        </div>
      )}
      <Live msg={msg} />
    </>
  )
}

function Holidays({ me, run, onClose }: { me: Me; run: Run; onClose: () => void }) {
  const [range, setRange] = useState({ from: '', to: '' })
  const chunks = planChunks(range.from, range.to)
  const plan = useQuery({ queryKey: ['plan-range', range.from, range.to], queryFn: async () => (await Promise.all(chunks.map(([a, b]) => api.plan(a, b)))).flat(), enabled: chunks.length > 0 })
  const slots = chunks.length > 0 && plan.data ? rangeSlots(plan.data, me.id, today()) : null
  const problem = rangeError(range.from, range.to)
  const n = slots?.trainings
  return (
    <div className="hol">
      <strong>Ferien eintragen</strong>
      <div className="row range">
        <label>Erster Tag <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label>Letzter Tag <input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
      </div>
      {problem && range.from && range.to && <small role="alert" className="error">{problem}</small>}
      <p role="status">{slots ? rangeSentence(slots) : 'Deine Trainings in diesem Zeitraum werden freigegeben.'}</p>
      <div className="row range">
        <button data-write type="button" className="btn primary" disabled={!!problem || plan.isFetching}
          onClick={() => run(async () => { const r = await api.setAbsences(range.from, range.to, 'A'); onClose(); return r }, (r) => rangeMessage(r.days, r.releasedSlots))}>
          {n ? `${n} ${n === 1 ? 'Tag' : 'Tage'} abwesend` : 'Abwesend setzen'}
        </button>
        <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
      </div>
    </div>
  )
}
