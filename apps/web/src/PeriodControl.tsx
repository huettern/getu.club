import { useState } from 'react'
import { Season } from './api'
import { today } from './dates'
import { initialPeriod, MAX_DAYS, Period, PeriodKind, resolve, seasonOptions, validRange, withKind, yearOptions } from './pay'
import { Segmented } from './Segmented'
import { opts, Select } from './Select'

/** The period of Entschädigung and Meine Einsätze, starting with the current season. `range` is what to ask the API for, or null while the dates are invalid. Call it once the season is loaded. */
export function usePeriod(season: Season) {
  const [period, setPeriod] = useState<Period>(() => initialPeriod(season, today()))
  const r = resolve(period, season)
  return { season, period, setPeriod, label: r.label, range: validRange(r.from, r.to) ? { from: r.from, to: r.to } : null }
}

export function PeriodControl({ state }: { state: ReturnType<typeof usePeriod> }) {
  const { season, period: p, setPeriod } = state
  const now = today()
  const r = resolve(p, season)
  return (
    <div className="stack">
      <Segmented label="Zeitraum" value={p.kind} options={opts([['season', 'Saison'], ['year', 'Jahr'], ['custom', 'Eigener Zeitraum']])} onChange={(k) => setPeriod(withKind(p, k as PeriodKind, season, now))} />
      {p.kind !== 'custom' ? (
        <div className="fields">
          <Select label={p.kind === 'season' ? 'Saison' : 'Jahr'} value={String(p.year)} options={opts(p.kind === 'season' ? seasonOptions(season, now) : yearOptions(now))} onChange={(y) => setPeriod({ ...p, year: +y })} />
          <span className="muted">{r.range}</span>
        </div>
      ) : (
        <div className="fields">
          <label>Von<input type="date" value={p.from} onChange={(e) => setPeriod({ ...p, from: e.target.value })} /></label>
          <label>Bis<input type="date" value={p.to} onChange={(e) => setPeriod({ ...p, to: e.target.value })} /></label>
        </div>
      )}
      {!state.range && <small role="alert" className="error">Von darf nicht nach Bis liegen, und der Zeitraum umfasst höchstens {MAX_DAYS} Tage.</small>}
    </div>
  )
}
