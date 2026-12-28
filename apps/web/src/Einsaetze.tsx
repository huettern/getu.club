import { Einsatz } from './api'
import { byMonth, einsatzDay, einsatzWhen, functionLabel, groupNames } from './pay'
import { formatDay, formatDate } from './dates'
import { usePhone } from './phone'

/** The columns: Datum (date) · Tätigkeit (activity) · Gruppen · Zeit oder Dauer (time or duration) · Als (role) · Fahrt (ride). `months` adds a header row per month, newest first. On a phone each Einsatz (assignment) takes two lines. */
export function EinsatzTable({ rows, months, year }: { rows: Einsatz[]; months?: boolean; year?: boolean }) {
  const phone = usePhone()
  const day = (d: string) => (year ? einsatzDay(d) : formatDay(d))
  const parts: [string | null, Einsatz[]][] = months ? byMonth(rows) : [[null, rows]]
  if (phone) {
    return (
      <>
        {parts.map(([m, rs]) => (
          <section key={m ?? 'all'}>
            {m && <h2>{m}</h2>}
            <div className="list">
              {rs.map((e, i) => (
                <div key={e.date + i} className="it">
                  <span className="t">
                    <span className="g">{day(e.date)} · {e.kind}</span>
                    <span className="m">{groupNames(e)} · {einsatzWhen(e)}{e.function === 'hilfsleiter' ? ' · ' + functionLabel(e.function) : ''}</span>
                  </span>
                  {e.drove && <span className="tag">Fahrt</span>}
                </div>
              ))}
            </div>
          </section>
        ))}
      </>
    )
  }
  return (
    <div className="scroll">
      <table className="plan edit-table mid">
        <thead><tr><th scope="col">Datum</th><th scope="col">Tätigkeit</th><th scope="col">Gruppen</th><th scope="col">Zeit oder Dauer</th><th scope="col">Als</th><th scope="col">Fahrt</th></tr></thead>
        <tbody>
          {parts.flatMap(([m, rs]) => [
            m && <tr key={m}><th scope="colgroup" colSpan={6}>{m}</th></tr>,
            ...rs.map((e, i) => (
              <tr key={m + e.date + i}>
                <td>{formatDate(e.date)}</td><td>{e.kind}</td><td>{groupNames(e)}</td><td>{einsatzWhen(e)}</td><td>{functionLabel(e.function)}</td><td>{e.drove ? <span className="tag">Fahrt</span> : '–'}</td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </div>
  )
}
