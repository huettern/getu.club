import { WithHelp } from './Help'
import { useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Absence, api, Day, Me } from './api'
import { LABELS, NO_ANSWER, deadlineToday, leadsOn, nextAnswer, rangeError, rangeMessage } from './availability'
import { Item } from './Board'
import { hasFeature } from './club'
import { MeineEinsaetze } from './MeineEinsaetze'
import { hasEnded } from './leiterplanung'
import { addDays, canRelease, releaseDeadline, formatDay, groupByDate, mondayOf, today, trainingDates, formatHeading } from './dates'
import { Fade } from './Fade'
import { Live, useAct } from './act'
import { DayToggle, LeaderUntil, SessionCard } from './TrainingCard'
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
              <DayToggle date={d.date} sessions={table.data?.find((x) => x.date === d.date)?.sessions ?? []} me={me} run={run} />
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
            <div className="grid">{d.sessions.map((x) => <SessionCard key={x.id} s={x} me={me} run={run} absences={d.participantAbsences} />)}</div>
          </section>
        ))}
      </div>
      <Live msg={msg} />
    </>
  )
}

export function Mine() {
  const me = useMe()
  const { msg, run } = useAct()
  const from = today()
  const [shown, setShown] = useState(8)
  const [range, setRange] = useState({ from: '', to: '' })
  // Pages of 62 days, which take two plan calls because the plan takes at most 31 days each. The next page loads on «Weitere Tage laden» (load more days), up to about ten months.
  const plan = useInfiniteQuery({
    queryKey: ['mine', from],
    initialPageParam: from,
    queryFn: async ({ pageParam }) => [...(await api.plan(pageParam, addDays(pageParam, 30))), ...(await api.plan(addDays(pageParam, 31), addDays(pageParam, 61)))],
    getNextPageParam: (_l, _a, last) => (addDays(last, 62) > addDays(from, 300) ? undefined : addDays(last, 62)),
  })
  const all = plan.data?.pages.flat()
  const dates = trainingDates(all ?? [], shown)
  const last = dates[dates.length - 1]
  const more = trainingDates(all ?? [], shown + 1).length > shown || plan.hasNextPage
  const absences = useQuery({ queryKey: ['absences', from, last], queryFn: () => api.absences(from, last, true), enabled: !!last })
  const mine = (all ?? []).filter((d) => d.date <= addDays(from, 60)).flatMap((d) =>
    d.sessions.filter((x) => x.status === 'planned').flatMap((x) =>
      x.groups.filter((g) => g.status === 'planned').flatMap((g) => g.slots.filter((s) => s.person?.id === me.id && !hasEnded(x.date, x.endTime)).map((s) => ({ s, t: x, g }))),
    ),
  )
  const heads = useQuery({ queryKey: ['head-coaches'], queryFn: api.headCoaches }).data ?? []
  const kind = (date: string) => absences.data?.find((a) => a.date === date)?.kind
  const set = (date: string, k: Absence['kind'] | null) =>
    run(
      async () => {
        if (!k) return void (await api.clearAbsence(date))
        return (await api.setAbsence(date, k)).releasedSlots
      },
      (n) => (k === 'A' ? `Abwesend gesetzt. ${n} Trainings freigegeben.` : 'Gespeichert.'),
    )
  const rangeProblem = rangeError(range.from, range.to)
  const loadMore = () => {
    setShown(shown + 8)
    if (trainingDates(all ?? [], shown + 8).length < shown + 8 && plan.hasNextPage) plan.fetchNextPage()
  }
  return (
    <>
      <WithHelp id="meine-einsaetze"><h1>Meine Einsätze</h1></WithHelp>
      <h2>Meine nächsten Trainings</h2>
      {plan.isError && <p role="alert" className="error">Der Plan konnte nicht geladen werden.</p>}
      {plan.isLoading && <p role="status" className="muted">Lädt …</p>}
      {all && mine.length === 0 && <p>Du hast in den nächsten 60 Tagen keine Trainings.</p>}
      {groupByDate(mine, (x) => x.t.date).map(([date, items]) => (
        <section key={date} className="day">
          <h2>{formatHeading(date)}</h2>
          <div className="list">
            {items.map(({ s, t, g }) => {
              const ok = canRelease(t.date, t.startTime)
              return (
                <Item
                  key={s.id}
                  title={g.group.name}
                  lines={[`${t.training.name} · ${t.startTime}–${t.endTime}${g.resources.length ? ' · ' + g.resources.map(abbr).join(' ') : ''}`, <>{ok ? <>Abgeben möglich bis {releaseDeadline(t.date, t.startTime)}{deadlineToday(t.date, t.startTime, from) && <b className="until"> · {deadlineToday(t.date, t.startTime, from)}</b>}</> : <>Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung{heads.map((h, i) => <span key={h.id}>{i ? ', ' : ': '}{h.email ? <a href={`mailto:${h.email}`}>{h.name}</a> : h.name}</span>)}.</>} <LeaderUntil x={s} s={t} me={me} run={run} ended={false} /></>]}
                  action={ok && <button data-write className="btn take" aria-label={`Abgeben, ${g.group.name}, ${formatDay(t.date)}`} onClick={() => run(() => api.release(s.id), 'Abgegeben.')}>Abgeben</button>}
                />
              )
            })}
          </div>
        </section>
      ))}
      <h2>Meine Verfügbarkeit</h2>
      <section className="card stack range" aria-label="Zeitraum abwesend">
        <strong>Zeitraum abwesend (von–bis)</strong>
        <div className="row">
          <label>Von <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
          <label>Bis <input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
          <button data-write type="button" className="btn" disabled={!!rangeProblem} onClick={() => run(() => api.setAbsences(range.from, range.to, 'A'), (r) => rangeMessage(r.days, r.releasedSlots))}>Abwesend setzen</button>
        </div>
        {rangeProblem && range.from && range.to && <small role="alert" className="error">{rangeProblem}</small>}
        <small className="muted">Deine Trainings in diesem Zeitraum werden freigegeben.</small>
      </section>
      {all && dates.length === 0 && <p className="muted">Keine Trainingstage in den nächsten 60 Tagen.</p>}
      {dates.map((date) => {
        const k = kind(date)
        const day = all?.find((d) => d.date === date)
        const leads = leadsOn(day, me.id)
        return (
          <div key={date} className="card abs">
            <strong>{formatDay(date)}{day?.calendar.map((c) => <small key={c.id ?? c.label} className="muted block">{calendarText(c)}</small>)}</strong>
            <div className="seg" role="group" aria-label={`Verfügbarkeit ${formatDay(date)}`}>
              {(['A', 'E', 'P'] as const).map((x) => <button data-write key={x} className="btn" aria-pressed={k === x} onClick={() => set(date, nextAnswer(k, x))}>{LABELS[x]}</button>)}
            </div>
            <span className="st">
              {leads && <span className="tag">eingeteilt</span>}
              {k ? <button data-write type="button" className="link" onClick={() => set(date, null)}>zurücksetzen</button> : !leads && <span className="muted">{NO_ANSWER}</span>}
            </span>
          </div>
        )
      })}
      {more && <p><button type="button" className="btn" disabled={plan.isFetchingNextPage} onClick={loadMore}>Weitere Tage laden</button></p>}
      {hasFeature(me, 'attendance') && <MeineEinsaetze />}
      <Live msg={msg} />
    </>
  )
}
