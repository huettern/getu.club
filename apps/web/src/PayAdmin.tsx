import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, PayRates, Season } from './api'
import { SettingsCard } from './SystemAdmin'
import { EinsatzTable } from './Einsaetze'
import { PeriodControl, usePeriod } from './PeriodControl'
import { SeasonCard } from './SeasonCard'
import { today } from './dates'
import { chf, einsatzDay, formula, parseRate } from './pay'

const SHOWN = 6
const rateField = (name: keyof PayRates, label: string, value: number) => (
  <label>{label}<span className="chf"><span aria-hidden="true">CHF</span><input name={name} inputMode="decimal" defaultValue={value.toFixed(2)} required /></span></label>
)

function Rates() {
  const q = useQuery({ queryKey: ['payRates'], queryFn: api.payRates })
  if (!q.data) return null
  // An unreadable value goes to the server as -1, which comes back as «Diese Eingabe ist nicht erlaubt» (this input is not allowed).
  const get = (f: FormData, k: keyof PayRates) => parseRate(String(f.get(k))) ?? -1
  return (
    <SettingsCard<PayRates>
      s={q.data} title="Ansätze" patch={(b) => api.setPayRates(b as PayRates)}
      hint="Ein Einsatz ist eine Trainingszeit, in der jemand mindestens eine Gruppe leitet: zwei Gruppen zur selben Zeit zählen einmal, 17:15 und 18:00 am selben Abend zweimal. Wettkampf, Trainingstag und Lagertag zählen einmal pro Tag. Ob Leitung oder Hilfsleitung, steht bei der Person unter «Personen und Logins»."
      parse={(f) => ({ leiter: get(f, 'leiter'), hilfsleiter: get(f, 'hilfsleiter'), fahrt: get(f, 'fahrt') })}
    >
      {(s) => <div className="fields">{rateField('leiter', 'Leitung, pro Einsatz', s.leiter)}{rateField('hilfsleiter', 'Hilfsleitung, pro Einsatz', s.hilfsleiter)}{rateField('fahrt', 'Fahrt, pro Fahrt', s.fahrt)}</div>}
    </SettingsCard>
  )
}

function Person({ id, name, from, to, label, onClose }: { id: string; name: string; from: string; to: string; label: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['payPerson', id, from, to], queryFn: () => api.payPerson(id, from, to) })
  const [all, setAll] = useState(false)
  const p = q.data
  const rows = p ? [...p.rows].reverse() : []
  return (
    <div className="stack pad">
      <div className="row"><h3>Einsätze von {name} · {label}</h3><button type="button" className="btn" onClick={onClose}>Schliessen</button></div>
      {p && (
        <>
          <p><strong>{formula(p.counts, p.rates, p.total)}</strong></p>
          <EinsatzTable rows={all ? rows : rows.slice(0, SHOWN)} year />
          {rows.length > SHOWN && !all && <div><button type="button" className="btn" onClick={() => setAll(true)}>Alle {rows.length} Einsätze zeigen</button></div>}
          <p className="muted">Stimmt etwas nicht, in der Anwesenheit beim Tag korrigieren; die Abrechnung rechnet dann neu.</p>
        </>
      )}
      {q.isError && <p role="alert" className="error">Die Einsätze konnten nicht geladen werden.</p>}
    </div>
  )
}

function Abrechnung({ season }: { season: Season }) {
  const state = usePeriod(season)
  const [open, setOpen] = useState<string | null>(null)
  const r = state.range
  const q = useQuery({ queryKey: ['pay', r?.from, r?.to], queryFn: () => api.pay(r!.from, r!.to), enabled: !!r })
  const d = q.data
  return (
    <section className="card">
      <div className="row"><h2>Abrechnung</h2>{r && <a className="btn" href={`/api/v2/pay.csv?from=${r.from}&to=${r.to}`} download>CSV herunterladen</a>}</div>
      <PeriodControl state={state} />
      <p className="muted">Stand: Anwesenheit bis {einsatzDay(today())}. Gezählt werden nur gespeicherte Tage.</p>
      {d && (
        <div className="scroll">
          <table className="plan edit-table mid">
            <thead><tr><th scope="col">Name</th><th scope="col" className="num">Einsätze Leitung</th><th scope="col" className="num">Einsätze Hilfsleitung</th><th scope="col" className="num">Fahrten</th><th scope="col" className="num">Total CHF</th><th scope="col">Aktion</th></tr></thead>
            <tbody>
              {d.rows.length === 0 && <tr><td colSpan={6}>Keine Einsätze in diesem Zeitraum.</td></tr>}
              {d.rows.map((x) => (
                <Fragment key={x.person.id}>
                  <tr>
                    <th scope="row">{x.person.name}</th><td className="num">{x.leiter}</td><td className="num">{x.hilfsleiter}</td><td className="num">{x.fahrten}</td><td className="num">{chf(x.total)}</td>
                    <td><button type="button" className="link" aria-expanded={open === x.person.id} onClick={() => setOpen(open === x.person.id ? null : x.person.id)}>{open === x.person.id ? 'Schliessen' : 'Einsätze'}</button></td>
                  </tr>
                  {open === x.person.id && <tr><td colSpan={6}><Person id={x.person.id} name={x.person.name} from={d.from} to={d.to} label={state.label} onClose={() => setOpen(null)} /></td></tr>}
                </Fragment>
              ))}
              {d.rows.length > 0 && (
                <tr className="sum">
                  <th scope="row">Total · {d.rows.length} {d.rows.length === 1 ? 'Person' : 'Personen'}</th><td className="num">{d.sum.leiter}</td><td className="num">{d.sum.hilfsleiter}</td><td className="num">{d.sum.fahrten}</td><td className="num">{chf(d.sum.total)}</td><td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {q.isError && <p role="alert" className="error">Die Abrechnung konnte nicht geladen werden.</p>}
      <p className="muted">Die CSV enthält diese Tabelle und pro Person die Einsätze mit Datum (Trennzeichen Semikolon, für Excel).</p>
    </section>
  )
}

export function AdminPay() {
  const season = useQuery({ queryKey: ['season'], queryFn: api.season }).data
  return (
    <>
      <p className="muted">Nur für Admins. Leiterinnen und Leiter sehen unter «Meine Einsätze» ihre eigenen Tage und Fahrten, aber keine Beträge.</p>
      <Rates />
      <SeasonCard elsewhere="J+S" />
      {season && <Abrechnung key={JSON.stringify(season)} season={season} />}
    </>
  )
}
