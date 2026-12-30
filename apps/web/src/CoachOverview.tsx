import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './api'
import { errText } from './act'
import { addMonths, monthLabel } from './attendance'
import { coachOverview, Cell, OpenSlot, Row } from './coachOverviewLogic'
import { addDays, formatDate, formatDay, today, weekdayShort } from './dates'
import { Gdot } from './Gdot'
import { Sheet } from './Sheet'

const WORD = { A: 'Abwesend', E: 'Eventuell' }
/** «Fr 08.01.» */
const short = (date: string) => `${weekdayShort(new Date(date + 'T00:00:00Z').getUTCDay())} ${formatDate(date).slice(0, 6)}`

export function CoachOverview() {
  const [month, setMonth] = useState(today().slice(0, 7))
  const [from, to] = [`${month}-01`, addDays(`${addMonths(month, 1)}-01`, -1)]
  const plan = useQuery({ queryKey: ['plan', from, to], queryFn: () => api.plan(from, to) })
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const [sel, setSel] = useState<{ anchor: HTMLElement; date: string; personId: string } | null>(null)
  const data = plan.data && people.data ? coachOverview(plan.data, people.data) : null
  const row = data?.rows.find((r) => r.date === sel?.date)
  const person = data?.columns.find((c) => c.id === sel?.personId)
  return (
    <>
      <div className="weeks">
        <button type="button" className="btn icon" aria-label="Vorheriger Monat" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <h2>{monthLabel(month)}</h2>
        <button type="button" className="btn icon" aria-label="Nächster Monat" onClick={() => setMonth(addMonths(month, 1))}>›</button>
      </div>
      {(plan.isError || people.isError) && <p role="alert" className="error">Die Übersicht konnte nicht geladen werden.</p>}
      {!data && !plan.isError && !people.isError && <p role="status" className="muted">Lädt …</p>}
      {data && data.rows.length === 0 && <p>In diesem Monat gibt es keine geplanten Trainings.</p>}
      {data && data.rows.length > 0 && (
        <>
          <p role="status"><strong>{data.summary}</strong></p>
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
        </>
      )}
      {sel && row && person && <Assign row={row} person={person} anchor={sel.anchor} onClose={() => setSel(null)} />}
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
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const absence = row.cells.get(person.id)?.absence
  const assign = async (x: OpenSlot) => {
    setBusy(true)
    try {
      await api.assign(x.slotId, person.id)
      await qc.invalidateQueries()
      onClose()
    } catch (e) {
      setErr(e instanceof ApiError && e.code === 'already_coaching' ? `${person.name} leitet in dieser Zeit schon eine Gruppe.` : errText(e))
      setBusy(false)
      qc.invalidateQueries()
    }
  }
  const title = `${person.name}, ${short(row.date)}`
  return (
    <Sheet modal anchor={anchor} label={title} head={<><h2>{title}</h2>{absence && <p className="muted">{person.name} hat «{WORD[absence]}» eingetragen.</p>}</>} onClose={onClose}>
      {row.assignable.map((x) => (
        <div key={x.slotId} className="row">
          <span><Gdot color={x.group.color} /><strong>{x.group.name}</strong><small className="muted block">{x.startTime}–{x.endTime}, {x.hall}</small></span>
          <button data-write type="button" className="btn" disabled={busy} aria-label={`Zuteilen, ${x.group.name}, ${x.startTime}`} onClick={() => assign(x)}>Zuteilen</button>
        </div>
      ))}
      {err && <p role="alert" className="error">{err}</p>}
    </Sheet>
  )
}
