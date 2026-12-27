import { FormEvent, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, Season } from './api'
import { Frozen, Live, useAct } from './act'
import { today } from './dates'
import { MONTH_NAMES, seasonLine } from './pay'
import { opts, Select } from './Select'
import { WithHelp } from './Help'

/** The club's season start, one setting shared by the J+S and Entschädigung tabs. `elsewhere` names the other tab that shows it. */
export function SeasonCard({ elsewhere }: { elsewhere: string }) {
  const q = useQuery({ queryKey: ['season'], queryFn: api.season })
  // Keyed by the saved values, so the fields show what the server holds after a save.
  return q.data ? <SeasonForm key={JSON.stringify(q.data)} s={q.data} elsewhere={elsewhere} /> : null
}

function SeasonForm({ s, elsewhere }: { s: Season; elsewhere: string }) {
  const { msg, run } = useAct()
  const [month, setMonth] = useState(String(s.startMonth))
  const [day, setDay] = useState(String(s.startDay))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(() => api.setSeason({ startMonth: +month, startDay: +day }), 'Gespeichert.')
  }
  return (
    <form className="card" onSubmit={submit}>
      <WithHelp id="saison"><h2>Saison</h2></WithHelp>
      <Frozen>
        <div className="fields">
          <label>Beginnt am, Tag<input type="number" inputMode="numeric" min={1} max={31} required value={day} onChange={(e) => setDay(e.target.value)} /></label>
          <Select label="Monat" value={month} options={opts(MONTH_NAMES.map((n, i) => [String(i + 1), n]))} onChange={setMonth} />
        </div>
        <p className="muted">{seasonLine(s, today())}</p>
        <p className="muted">Gilt für den ganzen Verein: J+S-Kurse, Entschädigung und «Meine Einsätze». Ändern dürfen J+S-Coaches und Vereinsadmins; dieselbe Einstellung steht unter «{elsewhere}».</p>
        <div data-write className="row end"><button className="btn primary">Speichern</button></div>
        {msg && <Live msg={msg} />}
      </Frozen>
    </form>
  )
}
