import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, PayRates, Season } from './api'
import { UNREADABLE } from './names'
import { SettingsCard } from './SystemAdmin'
import { EinsatzTable } from './Einsaetze'
import { PeriodControl, usePeriod } from './PeriodControl'
import { SeasonCard } from './SeasonCard'
import { today } from './dates'
import { buildPayCsv, chf, computePay, count, einsatzDay, formula, parseRate, total, type PersonEinsatz } from './pay'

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

function Person({ id, name, from, to, label, rates, onClose }: { id: string; name: string; from: string; to: string; label: string; rates: PayRates; onClose: () => void }) {
  const q = useQuery({ queryKey: ['payPerson', id, from, to], queryFn: () => api.payPerson(id, from, to) })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups }).data
  const [all, setAll] = useState(false)
  const p = groups && q.data
  const gname = new Map((groups ?? []).map((g) => [g.id, g.name]))
  const rows = p ? [...q.data!.rows].reverse().map((e) => ({ ...e, groups: e.groups.map((g) => ({ id: g.id, name: gname.get(g.id) ?? UNREADABLE })) })) : []
  return (
    <div className="stack pad">
      <div className="row"><h3>Einsätze von {name} · {label}</h3><button type="button" className="btn" onClick={onClose}>Schliessen</button></div>
      {p && (
        <>
          <p><strong>{formula(count(rows), rates, total(count(rows), rates))}</strong></p>
          <EinsatzTable rows={all ? rows : rows.slice(0, SHOWN)} year />
          {rows.length > SHOWN && !all && <div><button type="button" className="btn" onClick={() => setAll(true)}>Alle {rows.length} Einsätze zeigen</button></div>}
          <p className="muted">Stimmt etwas nicht, in der Anwesenheit beim Tag korrigieren; die Abrechnung rechnet dann neu.</p>
        </>
      )}
      {q.isError && <p role="alert" className="error">Die Einsätze konnten nicht geladen werden.</p>}
    </div>
  )
}

/** The overview and the CSV are computed here from each person's Einsätze, the opened rates and the names of the people list (ADR 0020 decision 6). */
function Abrechnung({ season }: { season: Season }) {
  const state = usePeriod(season)
  const [open, setOpen] = useState<string | null>(null)
  const r = state.range
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const rates = useQuery({ queryKey: ['payRates'], queryFn: api.payRates })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups })
  const q = useQuery({ queryKey: ['pay', r?.from, r?.to], queryFn: async () => (await Promise.all((await api.pay(r!.from, r!.to)).rows.map((x) => api.payPerson(x.person.id, r!.from, r!.to)))).map((p) => ({ id: p.person.id, rows: p.rows })), enabled: !!r })
  const rt = rates.data && !(rates.data as { unreadable?: boolean }).unreadable ? rates.data : undefined
  const byId = new Map((people.data ?? []).map((p) => [p.id, p]))
  const gname = new Map((groups.data ?? []).map((g) => [g.id, g.name]))
  const shown = (id: string) => byId.get(id)?.name ?? UNREADABLE // never the name the server sent along
  const es: PersonEinsatz[] = (q.data ?? []).flatMap((p) => p.rows.map((e) => ({ ...e, personId: p.id, name: shown(p.id), groups: e.groups.map((g) => ({ id: g.id, name: gname.get(g.id) ?? UNREADABLE })) })))
  const d = rt && q.data && people.data && groups.data ? { ...computePay(es, rt), from: r!.from, to: r!.to } : undefined
  const csv = () => {
    const full = new Map((people.data ?? []).map((p) => [p.id, p.firstName === undefined || p.lastName === undefined || p.name === UNREADABLE ? UNREADABLE : `${p.firstName} ${p.lastName}`.trim()]))
    const url = URL.createObjectURL(new Blob([buildPayCsv(es, rt!, d!.from, d!.to, full)], { type: 'text/csv;charset=utf-8' }))
    Object.assign(document.createElement('a'), { href: url, download: `abrechnung-${d!.from}-${d!.to}.csv` }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <section className="card">
      <div className="row"><h2>Abrechnung</h2>{d && <button type="button" className="btn" onClick={csv}>CSV herunterladen</button>}</div>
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
                  {open === x.person.id && <tr><td colSpan={6}><Person id={x.person.id} name={x.person.name} from={d.from} to={d.to} label={state.label} rates={rt!} onClose={() => setOpen(null)} /></td></tr>}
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
      {rates.data && !rt && <p role="alert" className="error">Die Ansätze sind nicht lesbar, die Abrechnung kann nicht gerechnet werden.</p>}
      {(q.isError || people.isError || rates.isError) && <p role="alert" className="error">Die Abrechnung konnte nicht geladen werden.</p>}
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
