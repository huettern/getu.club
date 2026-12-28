import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, Season } from './api'
import { EinsatzTable } from './Einsaetze'
import { PeriodControl, usePeriod } from './PeriodControl'

const SHOWN = 12

/** The caller's own Einsätze for a period: counts and days, never money. */
export function MeineEinsaetze() {
  const season = useQuery({ queryKey: ['season'], queryFn: api.season })
  if (season.data) return <Body season={season.data} />
  return season.isError ? <p role="alert" className="error">Die Einsätze konnten nicht geladen werden.</p> : <p role="status" className="muted">Lädt …</p>
}

function Body({ season }: { season: Season }) {
  const state = usePeriod(season)
  const [all, setAll] = useState(false)
  const [help, setHelp] = useState(false)
  const r = state.range
  const q = useQuery({ queryKey: ['einsaetze', r?.from, r?.to], queryFn: () => api.myEinsaetze(r!.from, r!.to), enabled: !!r })
  const d = q.data
  const rows = d ? [...d.rows].reverse() : []
  const tiles: [number, string][] = d ? [[d.counts.leiter + d.counts.hilfsleiter, 'Einsätze'], [d.counts.leiter, 'als Leitung'], [d.counts.hilfsleiter, 'als Hilfsleitung'], [d.counts.fahrten, 'Fahrten']] : []
  return (
    <>
      <h2>Statistik und Verlauf</h2>
      <section className="card"><PeriodControl state={state} /></section>
      {d && (
        <>
          <div className="tiles">{tiles.map(([n, l]) => <div key={l} className="tile"><strong>{n}</strong><span>{l}</span></div>)}</div>
          <p className="muted">
            <button type="button" className="link" aria-expanded={help} onClick={() => setHelp(!help)}>Wie wird gezählt?</button>
            {help && ' Jede Trainingszeit, in der du mindestens eine Gruppe leitest, aus der Anwesenheit. Zwei Gruppen zur gleichen Zeit zählen einmal, zwei Trainingszeiten am gleichen Tag zweimal.'}
          </p>
          <EinsatzTable rows={all ? rows : rows.slice(0, SHOWN)} months />
          {rows.length > SHOWN && !all && <p><button type="button" className="btn" onClick={() => setAll(true)}>Ältere Einsätze zeigen</button></p>}
          {rows.length === 0 && <p>In diesem Zeitraum bist du bei keiner Gruppe als Leitung erfasst.</p>}
          <p className="muted">Fehlt ein Tag? Er zählt erst, wenn du in der Anwesenheit bei einer Gruppe als Leitung erfasst bist. Ergänze dich dort beim richtigen Tag; hier erscheint er nach dem Speichern.</p>
        </>
      )}
      {q.isError && <p role="alert" className="error">Die Einsätze konnten nicht geladen werden.</p>}
    </>
  )
}
