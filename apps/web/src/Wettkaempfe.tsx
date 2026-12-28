import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, ContestData, Me } from './api'
import { progress } from './contest'
import { ContestTabs, isManager, KeyNotice, useKeyProblem } from './contestUi'
import { formatDate, today } from './dates'
import { seasonOf, seasonOptions, seasonStarting } from './pay'
import { usePhone } from './phone'
import { Apparatus } from './icons'
import { Select } from './Select'

export const useSeason = () => useQuery({ queryKey: ['season'], queryFn: api.season })

const Discs = ({ c }: { c: ContestData }) => <span className="disc">{c.disciplines.map((d) => <Apparatus key={d} code={d} />)}</span>

/** The contest that is live now, for the tile on Start and the list. */
export function LiveTile({ c }: { c: ContestData }) {
  const p = progress(c)
  return (
    <section className="card snext ct-live" aria-label="Wettkampf live">
      <div className="ct-live-main">
        <p className="ct-live-meta"><span className="tag ct-livetag">Live</span> Heute, {formatDate(c.date)}</p>
        <h2>{c.name}</h2>
        <p className="ct-live-prog"><progress max={p.all || 1} value={p.done} aria-hidden="true" /> {p.done} von {p.all} Noten</p>
      </div>
      <div className="bar">
        <Link className="btn" to={`/wettkaempfe/${c.id}?tab=rangliste`}>Rangliste ansehen</Link>
        <Link className="btn primary" to={`/wettkaempfe/${c.id}?tab=noten`}>Noten erfassen</Link>
      </div>
    </section>
  )
}

export function Wettkaempfe() {
  const me = useOutletContext<Me>()
  const phone = usePhone()
  const { problem, ready } = useKeyProblem()
  const season = useSeason()
  const now = today()
  const [year, setYear] = useState('')
  const x = season.data && (year ? seasonStarting(season.data, +year) : seasonOf(season.data, now))
  const list = useQuery({ queryKey: ['contests', x?.from, x?.to], queryFn: () => api.contests(x!.from, x!.to), enabled: ready && !!x, retry: false, refetchInterval: 15_000 })
  const all = list.data ?? []
  const live = all.filter((c) => c.status === 'live')
  const planned = all.filter((c) => c.status === 'planned')
  const closed = all.filter((c) => c.status === 'closed').sort((a, b) => (a.date < b.date ? 1 : -1))
  const manager = isManager(me)
  return (
    <div className="ct">
      <header className="ct-head">
        <h1>Wettkämpfe</h1>
        {manager && !phone && (
          <div className="bar">
            <Link className="btn" to="/wettkaempfe/neu?nachtrag=1">Vergangenen nachtragen</Link>
            <Link className="btn primary" to="/wettkaempfe/neu">Wettkampf anlegen</Link>
          </div>
        )}
      </header>
      <ContestTabs />
      {problem ? <KeyNotice problem={problem} me={me} /> : (
        <>
          {(season.isError || list.isError) && <p role="alert" className="error">Die Wettkämpfe konnten nicht geladen werden.</p>}
          {live.map((c) => <LiveTile key={c.id} c={c} />)}
          {season.data && <div className="ct-sel"><Select label="Saison" hideLabel value={String(x!.year)} options={seasonOptions(season.data, now).map(([value, label]) => ({ value, label: `Saison ${label}` }))} onChange={setYear} /></div>}
          {list.data ? (
            <>
              <h2>Geplant</h2>
              <Table phone={phone} rows={planned} now={now} empty="Noch kein geplanter Wettkampf in dieser Saison." />
              <h2>Abgeschlossen</h2>
              <Table phone={phone} rows={closed} now={now} empty="Noch kein abgeschlossener Wettkampf in dieser Saison." />
            </>
          ) : !season.isError && !list.isError && <p className="muted" role="status">Lädt …</p>}
          {manager && phone && <p className="muted">Anlegen und Turner:innen einteilen geht am Computer.</p>}
        </>
      )}
    </div>
  )
}

function Table({ rows, now, empty, phone }: { rows: ContestData[]; now: string; empty: string; phone: boolean }) {
  if (!rows.length) return <p className="muted">{empty}</p>
  if (!phone) {
    return (
      <div className="scroll ct-tw">
        <table className="ct-t ct-flat">
          <thead><tr><th scope="col">Wettkampf</th><th scope="col">Datum</th><th scope="col">Geräte</th><th scope="col">Turner:innen</th><th scope="col">Stand</th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const p = progress(c)
              const past = c.status === 'planned' && c.date < now
              return (
                <tr key={c.id}>
                  <th scope="row"><Link to={`/wettkaempfe/${c.id}`}>{c.name}</Link></th>
                  <td>{formatDate(c.date)}</td>
                  <td><Discs c={c} /></td>
                  <td>{c.entries.length || 'noch keine'}</td>
                  <td>{c.status === 'closed' ? <span className="ct-ok">In der Jahresrangliste</span> : past ? `Nachtrag, ${p.all - p.done} Noten fehlen` : 'Geplant'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }
  return (
    <div className="slist ct-list">
      {rows.map((c) => {
        const p = progress(c)
        const past = c.status === 'planned' && c.date < now
        const who = c.entries.length ? `${c.entries.length} ${c.entries.length === 1 ? 'Turner:in' : 'Turner:innen'}` : 'noch keine Turner:innen'
        const stand = past ? `Nachtrag, ${p.all - p.done} Noten fehlen` : who
        return (
          <Link key={c.id} to={`/wettkaempfe/${c.id}`}>
            <span><b>{c.name}</b><small>{formatDate(c.date)}, {stand}</small></span>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
          </Link>
        )
      })}
    </div>
  )
}
