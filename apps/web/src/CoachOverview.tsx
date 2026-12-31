import { ReactNode, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Day, Person } from './api'
import { errText } from './act'
import { addMonths, monthLabel } from './attendance'
import { candidates, coachOverview, Cell, GroupEntry, Row } from './coachOverviewLogic'
import { addDays, formatDate, formatDay, today, weekdayShort } from './dates'
import { Gdot } from './Gdot'
import { usePhone } from './phone'
import { abbr } from './planTable'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'

const WORD = { A: 'Abwesend', E: 'Eventuell' }
/** «Fr 08.01.» */
const short = (date: string) => `${weekdayShort(new Date(date + 'T00:00:00Z').getUTCDay())} ${formatDate(date).slice(0, 6)}`
const absent = (r: Row) => r.absences.map((a) => (a.kind === 'E' ? `${a.person.name}, eventuell` : a.person.name)).join('; ')

export function CoachOverview() {
  const [month, setMonth] = useState(today().slice(0, 7))
  const [params, setParams] = useSearchParams()
  const byPerson = params.get('nach') === 'person'
  const [from, to] = [`${month}-01`, addDays(`${addMonths(month, 1)}-01`, -1)]
  const plan = useQuery({ queryKey: ['plan', from, to], queryFn: () => api.plan(from, to) })
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const data = plan.data && people.data ? coachOverview(plan.data, people.data) : null
  const choose = (v: string) => setParams((p) => {
    if (v === 'person') p.set('nach', v)
    else p.delete('nach')
    return p
  }, { replace: true })
  return (
    <>
      <div className="row start">
        <div className="weeks">
          <button type="button" className="btn icon" aria-label="Vorheriger Monat" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
          <h2>{monthLabel(month)}</h2>
          <button type="button" className="btn icon" aria-label="Nächster Monat" onClick={() => setMonth(addMonths(month, 1))}>›</button>
        </div>
        {data && data.rows.length > 0 && <p role="status"><strong>{data.summary}</strong></p>}
        <Segmented hideLabel label="Darstellung" value={byPerson ? 'person' : 'gruppe'} options={[{ value: 'gruppe', label: 'Nach Gruppe' }, { value: 'person', label: 'Nach Person' }]} onChange={choose} />
      </div>
      {(plan.isError || people.isError) && <p role="alert" className="error">Die Übersicht konnte nicht geladen werden.</p>}
      {!data && !plan.isError && !people.isError && <p role="status" className="muted">Lädt …</p>}
      {data && data.rows.length === 0 && (byPerson || !data.closed.length) && <p>In diesem Monat gibt es keine geplanten Trainings.</p>}
      {data && byPerson && data.rows.length > 0 && <ByPerson data={data} />}
      {data && !byPerson && data.rows.length + data.closed.length > 0 && <ByGroup key={month} data={data} days={plan.data!} people={people.data!} month={monthLabel(month).split(' ')[0]} />}
    </>
  )
}

type Data = ReturnType<typeof coachOverview>

function ByPerson({ data }: { data: Data }) {
  const [sel, setSel] = useState<{ anchor: HTMLElement; date: string; personId: string } | null>(null)
  const row = data.rows.find((r) => r.date === sel?.date)
  const person = data.columns.find((c) => c.id === sel?.personId)
  return (
    <>
      <div className="scroll covtab" tabIndex={0}>
        <table className="plan">
          <thead><tr><th scope="col">Datum</th>{data.columns.map((c) => <th key={c.id} scope="col">{c.name}</th>)}</tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.date} className={r.open ? 'gap' : ''}>
                <th scope="row">{short(r.date)}{r.open > 0 && <small className="amber">{r.open} offen</small>}</th>
                {data.columns.map((c) => {
                  const cell = r.cells.get(c.id)
                  if (!r.assignable.length) return <td key={c.id}><Content cell={cell} /></td>
                  const state = [cell?.groups.map((g) => g.name).join(', '), cell?.absence && WORD[cell.absence], `${r.open} offen`].filter(Boolean).join(', ')
                  return (
                    <td key={c.id}>
                      <button type="button" className="cellbtn" aria-haspopup="dialog" aria-label={`${c.name}, ${formatDay(r.date)}, ${state}, zuteilen`} onClick={(e) => (e.currentTarget.focus(), setSel({ anchor: e.currentTarget, date: r.date, personId: c.id }))}>
                        <Content cell={cell} /><span aria-hidden="true" className="muted"> +</span>
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Tippe an einem Tag mit offenen Plätzen auf eine Person, um sie zuzuteilen.</p>
      {sel && row && person && <Assign row={row} person={person} anchor={sel.anchor} onClose={() => setSel(null)} />}
    </>
  )
}

function ByGroup({ data, days, people, month }: { data: Data; days: Day[]; people: Person[]; month: string }) {
  const phone = usePhone()
  const [past, setPast] = useState(false)
  const [sel, setSel] = useState<{ id: string; from: HTMLElement } | null>(null)
  const now = today()
  const lines = [...data.rows.map((row) => ({ date: row.date, row, text: '' })), ...data.closed.map((c) => ({ ...c, row: null }))].sort((a, b) => a.date.localeCompare(b.date))
  const earlier = lines.filter((l) => l.date < now).length
  const shown = past ? lines : lines.filter((l) => l.date >= now)
  // Looked up in the current data, so the panel closes once the place is filled.
  const found = sel && data.rows.flatMap((row) => [...row.byGroup.values()].flat().map((e) => ({ row, e }))).find(({ e }) => e.id === sel.id && e.slot)
  const close = () => {
    if (sel?.from.isConnected) sel.from.focus()
    setSel(null)
  }
  const cell = (row: Row, group: string, entry: GroupEntry) => (
    <span key={entry.id} className="cov-cell">
      {entry.names.map((n) => <span key={n} className="nw">{n}</span>)}
      {Array.from({ length: entry.open }, (_, i) => entry.slot
        ? <button key={i} type="button" className="cov-open" aria-label={`${group}, ${formatDay(row.date)}, offen, Leitung zuteilen`} aria-expanded={sel?.id === entry.id} onClick={(e) => (e.currentTarget.focus(), setSel({ id: entry.id, from: e.currentTarget }))}>Offen</button>
        : <span key={i} className="muted">Offen</span>)}
    </span>
  )
  const slot = found?.e.slot
  const title = slot ? `Wer leitet ${slot.group.name}?` : ''
  const meta = found && slot ? [formatDay(found.row.date), `${slot.startTime}–${slot.endTime}`, ...(found.e.resources.length ? [found.e.resources.map(abbr).join(' ')] : [])].join(', ') : ''
  const list = found && slot && <Who key={found.e.id} slotId={slot.slotId} {...candidates(days, people, found.e.id, month)} onDone={() => setSel(null)} />
  const fold = earlier > 0 && <button type="button" className="link" aria-expanded={past} onClick={() => setPast(!past)}>{past ? 'Vergangene Tage ausblenden' : `${earlier === 1 ? '1 vergangenen Tag' : `${earlier} vergangene Tage`} anzeigen`}</button>
  return (
    <div className="cov-split">
      {phone ? (
        <div className="cov-main">
          {fold}
          {shown.map(({ date, row, text }) => (row ? (
            <section key={date} className="card pad">
              <h3>{formatDay(date)}</h3>
              {data.groups.filter((g) => row.byGroup.has(g.id)).map((g) => <div key={g.id} className="row"><strong><Gdot color={g.color} />{g.name}</strong><span>{row.byGroup.get(g.id)!.map((e) => cell(row, g.name, e))}</span></div>)}
            </section>
          ) : <p key={date} className="muted">{formatDay(date)}: {text}</p>))}
        </div>
      ) : (
        <div className="cov-main">
          <div className="scroll covtab" tabIndex={0}>
            <table className="plan">
              <thead><tr><th scope="col">Tag</th>{data.groups.map((g) => <th key={g.id} scope="col"><Gdot color={g.color} />{g.name}</th>)}<th scope="col">Abwesend</th></tr></thead>
              <tbody>
                {shown.map(({ date, row, text }) => (row ? (
                  <tr key={date}>
                    <th scope="row">{formatDay(date)}</th>
                    {data.groups.map((g) => <td key={g.id}>{row.byGroup.get(g.id)?.map((e) => cell(row, g.name, e))}</td>)}
                    <td className="muted">{absent(row)}</td>
                  </tr>
                ) : <tr key={date}><td colSpan={data.groups.length + 2} className="none">{formatDay(date)}: {text}</td></tr>))}
              </tbody>
            </table>
          </div>
          {fold}
        </div>
      )}
      {found && (phone
        ? <Sheet modal label={title} head={<><h2>{title}</h2><p className="muted">{meta}</p></>} onClose={close}>{list}</Sheet>
        : <Aside key={found.e.id} title={title} meta={meta} onClose={close}>{list}</Aside>)}
    </div>
  )
}

/** The panel beside the table: it takes the focus when it opens and closes on Escape. */
function Aside({ title, meta, onClose, children }: { title: string; meta: string; onClose: () => void; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => head.current?.focus(), [])
  return (
    <aside className="card pad cov-side" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="row"><h2 ref={head} tabIndex={-1}>{title}</h2><button type="button" className="btn icon" aria-label="Schliessen" onClick={onClose}>✕</button></div>
      <p className="muted">{meta}</p>
      {children}
    </aside>
  )
}

/** Assigns a slot; a lost race shows the server's `already_coaching` with the person's name and reloads. */
function useAssign(onDone: () => void) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const assign = async (slotId: string, person: { id: string; name: string }) => {
    setBusy(true)
    try {
      await api.assign(slotId, person.id)
      await qc.invalidateQueries()
      onDone()
    } catch (e) {
      setErr(e instanceof ApiError && e.code === 'already_coaching' ? `${person.name} leitet in dieser Zeit schon eine Gruppe.` : errText(e))
      setBusy(false)
      qc.invalidateQueries()
    }
  }
  return { busy, err, assign }
}

function Who({ slotId, free, cannot, onDone }: ReturnType<typeof candidates> & { slotId: string; onDone: () => void }) {
  const { busy, err, assign } = useAssign(onDone)
  return (
    <>
      {free.map((p, i) => (
        <div key={p.id} className="row">
          <span><strong>{p.name}</strong><small className="muted block">{p.text}</small></span>
          <button data-write type="button" className={'btn' + (i ? '' : ' primary')} disabled={busy} aria-label={`Zuteilen, ${p.name}`} onClick={() => assign(slotId, p)}>Zuteilen</button>
        </div>
      ))}
      {cannot && <details><summary>{cannot.summary}</summary><p className="muted">{cannot.reasons}</p></details>}
      {err && <p role="alert" className="error">{err}</p>}
    </>
  )
}

function Content({ cell }: { cell?: Cell }) {
  if (!cell) return null
  return (
    <>
      {cell.groups.map((g) => <span key={g.id} className="nw"><Gdot color={g.color} />{g.name} </span>)}
      {cell.absence && <small className="muted">{WORD[cell.absence]}</small>}
    </>
  )
}

function Assign({ row, person, anchor, onClose }: { row: Row; person: { id: string; name: string }; anchor: HTMLElement; onClose: () => void }) {
  const { busy, err, assign } = useAssign(onClose)
  const absence = row.cells.get(person.id)?.absence
  const title = `${person.name}, ${short(row.date)}`
  return (
    <Sheet modal anchor={anchor} label={title} head={<><h2>{title}</h2>{absence && <p className="muted">{person.name} hat «{WORD[absence]}» eingetragen.</p>}</>} onClose={onClose}>
      {row.assignable.map((x) => (
        <div key={x.slotId} className="row">
          <span><Gdot color={x.group.color} /><strong>{x.group.name}</strong><small className="muted block">{x.startTime}–{x.endTime}, {x.hall}</small></span>
          <button data-write type="button" className="btn" disabled={busy} aria-label={`Zuteilen, ${x.group.name}, ${x.startTime}`} onClick={() => assign(x.slotId, person)}>Zuteilen</button>
        </div>
      ))}
      {err && <p role="alert" className="error">{err}</p>}
    </Sheet>
  )
}
