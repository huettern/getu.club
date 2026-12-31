import { useState } from 'react'
import { Link, useOutletContext, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, ContestData, Me } from './api'
import { bestLabel, byCategory, type Contest, fmt, gymnastBests, gymnastHistory, rankSeason, topGrades } from './contest'
import { Back, ContestTabs, KeyNotice, NotesStrip, RankBadge, Seg, useKeyProblem, isManager } from './contestUi'
import { formatDate, today } from './dates'
import { Apparatus } from './icons'
import { apparatusName } from './planTable'
import { seasonOf, seasonOptions, seasonStarting } from './pay'
import { Select } from './Select'
import { useSeason } from './Wettkaempfe'
import { WithHelp } from './Help'

const usePeople = (on: boolean) => useQuery({ queryKey: ['participants'], queryFn: api.participants, enabled: on })
const cellsOf = (c: ContestData | undefined, personId: string) => {
  const e = c?.entries.find((x) => x.personId === personId)
  return e ? e.disciplines.map((code) => ({ code, value: e.scores.find((s) => s.discipline === code)?.value })) : []
}

type Row = { rank: number; personId: string; contestId: string; starts: number; score: number; meta: string }
function Lists({ title, sub, metric, rows, byId, name }: { title: string; sub: string; metric: string; rows: Row[]; byId: Map<string, ContestData>; name: (id: string) => string }) {
  const top = topGrades(rows.map((r) => cellsOf(byId.get(r.contestId), r.personId)))
  return (
    <section className="ct-rank">
      <div className="ct-title"><h2>{title}</h2><span className="muted">{sub}</span></div>
      <div className="scroll ct-tw">
        <table className="ct-t">
          <thead><tr><th scope="col">Rang</th><th scope="col">Turner:in</th><th scope="col">Noten im besten Wettkampf</th><th scope="col">{metric}</th><th scope="col">Wettkampf</th><th scope="col">Starts</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const c = byId.get(r.contestId)
              return (
                <tr key={r.personId}>
                  <td><RankBadge rank={r.rank} /></td>
                  <th scope="row"><Link to={`/wettkaempfe/turnerin/${r.personId}`}>{name(r.personId)}</Link><span className="muted block">{r.meta}</span></th>
                  <td><NotesStrip cells={cellsOf(c, r.personId)} top={top} /></td>
                  <td><span className="ct-score">{fmt(r.score)}</span></td>
                  <td>{c && <><Link to={`/wettkaempfe/${c.id}`}>{c.name}</Link><span className="muted block">{formatDate(c.date)}</span></>}</td>
                  <td>{r.starts}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function Jahresrangliste() {
  const me = useOutletContext<Me>()
  const { problem, ready } = useKeyProblem()
  const season = useSeason()
  const now = today()
  const [year, setYear] = useState('')
  const [view, setView] = useState('kategorie')
  const [cat, setCat] = useState('')
  const x = season.data && (year ? seasonStarting(season.data, +year) : seasonOf(season.data, now))
  const list = useQuery({ queryKey: ['contests', x?.from, x?.to], queryFn: () => api.contests(x!.from, x!.to), enabled: ready && !!x, retry: false })
  const people = usePeople(ready)
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: ready })
  const name = (id: string) => people.data?.find((p) => p.id === id)?.name ?? '–'
  const group = (id: string) => groups.data?.find((g) => g.id === people.data?.find((p) => p.id === id)?.groupIds[0])?.name ?? ''
  const contests = list.data ?? []
  const r = x ? rankSeason(contests, x) : { lists: [], club: [] }
  const closed = contests.filter((c) => c.status === 'closed' && c.date >= x!.from && c.date <= x!.to)
  const byId = new Map(contests.map((c) => [c.id, c]))
  const cats = [...new Set(r.lists.map((l) => l.category))].sort(byCategory)
  // People with at least one started entry in a closed contest of the season; someone who only has a live contest is not in the list yet.
  const persons = new Set(r.club.map((p) => p.personId)).size
  return (
    <div className="ct">
      <header className="ct-head"><WithHelp id="jahresrangliste"><h1>Wettkämpfe</h1></WithHelp></header>
      <ContestTabs />
      {problem ? <KeyNotice problem={problem} me={me} /> : season.isError || (list.isError && !list.data) ? <p role="alert" className="error">Die Wettkämpfe konnten nicht geladen werden.</p> : !list.data ? <p className="muted" role="status">Lädt …</p> : (
        <>
          {closed.length === 0 ? (
            <>
              {season.data && <div className="ct-row"><Select label="Saison" hideLabel value={String(x!.year)} options={seasonOptions(season.data, now).map(([value, label]) => ({ value, label: `Saison ${label}` }))} onChange={setYear} /></div>}
              <section className="card ct-empty">
                <h2>Noch kein abgeschlossener Wettkampf in dieser Saison</h2>
                <p>Sobald ein Wettkampf abgeschlossen ist, stehen seine Resultate hier. Frühere Wettkämpfe kannst du jederzeit nachtragen.</p>
                <div className="bar">{isManager(me) && <Link data-write className="btn primary" to="/wettkaempfe/neu">Wettkampf anlegen</Link>}{season.data && year !== '' && <button type="button" className="btn" onClick={() => setYear('')}>Saison {seasonOf(season.data, now).label} ansehen</button>}</div>
              </section>
            </>
          ) : (
            <>
              <div className="ct-row">
                {season.data && <Select label="Saison" hideLabel value={String(x!.year)} options={seasonOptions(season.data, now).map(([value, label]) => ({ value, label: `Saison ${label}` }))} onChange={setYear} />}
                <Seg label="Ansicht" value={view} onChange={setView} options={[['kategorie', 'Nach Kategorie'], ['verein', 'Ganzer Verein']]} />
                <span className="muted ct-aside">{closed.length} {closed.length === 1 ? 'Wettkampf' : 'Wettkämpfe'}, {persons} {persons === 1 ? 'Turner:in' : 'Turner:innen'}</span>
              </div>
              {view === 'kategorie' ? (
                <>
                  <div className="fchips" role="group" aria-label="Kategorie">
                    {['', ...cats].map((c) => <button key={c} type="button" className="fchip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c || 'Alle'}</button>)}
                  </div>
                  {r.lists.filter((l) => !cat || l.category === cat).map((l) => (
                    <Lists key={`${l.category}|${l.count}`} title={`${l.category}, ${l.count} Geräte`} sub="Bestes Total der Saison. Gleiches Total, gleicher Rang." metric="Total" byId={byId} name={name} rows={l.rows.map((p) => ({ rank: p.rank, personId: p.personId, contestId: p.contestId, starts: p.starts, score: p.total, meta: group(p.personId) }))} />
                  ))}
                </>
              ) : (
                <>
                  <p className="ct-lead"><strong>Gewertet wird der Durchschnitt pro Gerät.</strong> So zählen 4 und 5 Geräte gleich viel. Die Kategorien turnen verschieden schwere Übungen, darum steht sie bei jedem Namen.</p>
                  <Lists title="Ganzer Verein" sub="Bester Durchschnitt der Saison. Gleicher Wert, gleicher Rang." metric="Durchschnitt" byId={byId} name={name} rows={r.club.map((p) => ({ rank: p.rank, personId: p.personId, contestId: p.contestId, starts: p.starts, score: p.average, meta: `${p.category} · ${group(p.personId)}` }))} />
                </>
              )}
              <p className="muted ct-legend"><span aria-hidden="true" />{view === 'verein' ? 'Höchste Note am Gerät im ganzen Verein' : 'Höchste Note am Gerät in dieser Liste'}</p>
            </>
          )}
        </>
      )}
    </div>
  )
}

type Pt = { id: string; date: string; category: string; total: number }
/** The total per contest (those with the latest number of apparatus), one line per category with a dashed divider where it changes, as Turnerin.dc.html draws it. */
function Development({ pts, names, count }: { pts: Pt[]; names: Map<string, string>; count: number }) {
  if (pts.length < 2) return null
  const [W, L, R, T, B] = [1040, 44, 1016, 36, 176]
  const lo = Math.floor(Math.min(...pts.map((p) => p.total)) / 100)
  const hi = Math.max(lo + 1, Math.ceil(Math.max(...pts.map((p) => p.total)) / 100))
  const y = (v: number) => B - ((v / 100 - lo) / (hi - lo)) * (B - T)
  const x = (i: number) => 64 + (i * (996 - 64)) / (pts.length - 1)
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((_, i, a) => a.length <= 6 || i % Math.ceil(a.length / 6) === 0)
  const runs: Pt[][] = []
  pts.forEach((p, i) => (i && pts[i - 1].category === p.category ? runs[runs.length - 1].push(p) : runs.push([p])))
  const idx = (p: Pt) => pts.indexOf(p)
  const label = `Total pro Wettkampf: ${pts.map((p) => `${p.category} ${fmt(p.total)}`).join(', ')}`
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} 230`} style={{ width: '100%', height: 'auto', display: 'block', fontSize: 12, fill: 'var(--ink-muted)' }}>
      {ticks.map((t) => <g key={t}><path d={`M${L} ${y(t * 100)}H${R}`} style={{ stroke: 'var(--line)' }} /><text x={L - 8} y={y(t * 100) + 4} textAnchor="end">{t}</text></g>)}
      {runs.slice(1).map((r) => { const m = (x(idx(r[0])) + x(idx(r[0]) - 1)) / 2; return <g key={r[0].id}><path d={`M${m} 8V196`} style={{ stroke: 'var(--ink-muted)', strokeDasharray: '3 4' }} /><text x={m - 10} y={18} textAnchor="end" style={{ fontWeight: 700, fill: 'var(--ink)' }}>{pts[idx(r[0]) - 1].category}</text><text x={m + 10} y={18} style={{ fontWeight: 700, fill: 'var(--ink)' }}>{r[0].category}</text></g> })}
      {runs.map((r) => <path key={r[0].id} d={r.map((p, i) => `${i ? 'L' : 'M'}${x(idx(p))} ${y(p.total)}`).join('')} fill="none" style={{ stroke: 'var(--sport-getu)', strokeWidth: 2, strokeLinejoin: 'round' }} />)}
      {pts.map((p, i) => (
        <g key={p.id}>
          <circle cx={x(i)} cy={y(p.total)} r={5} style={{ fill: 'var(--sport-getu)', stroke: 'var(--surface-raised)', strokeWidth: 2 }}><title>{names.get(p.id)}, {formatDate(p.date)}: {fmt(p.total)}</title></circle>
          <text x={x(i)} y={y(p.total) - 12} textAnchor="middle" style={{ fontWeight: 600, fill: 'var(--ink)', stroke: 'var(--surface-raised)', strokeWidth: 4, paintOrder: 'stroke' }}>{fmt(p.total)}</text>
          <text x={x(i)} y={220} textAnchor="middle">{pts.length > 8 && i % 2 ? '' : formatDate(p.date)}</text>
        </g>
      ))}
      <title>{count} Geräte</title>
    </svg>
  )
}

/** One gymnast: the personal best per category (all seasons) and the season best, then every contest. A leader shows this page; gymnasts have no login. */
export function Turnerin() {
  const me = useOutletContext<Me>()
  const { personId = '' } = useParams()
  const { problem, ready } = useKeyProblem()
  const season = useSeason()
  const people = usePeople(ready)
  const q = useQuery({ queryKey: ['contests', 'person', personId], queryFn: () => api.contestsOf(personId), enabled: ready, retry: false })
  const [pick, setPick] = useState('')
  const p = people.data?.find((x) => x.id === personId)
  const s = season.data && seasonOf(season.data, today())
  const cs = q.data ?? []
  const hist = gymnastHistory(cs, personId)
  const last = hist[0]?.entry.category ?? ''
  const cat = pick || last
  const b = s ? gymnastBests(cs, personId, s) : { bests: [], disciplines: [] }
  const cats = [...new Set(b.bests.map((x) => x.category))].sort(byCategory)
  const names = new Map(cs.map((c) => [c.id, c.name]))
  const dates = new Map(cs.map((c) => [c.id, c.date]))
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: ready })
  const group = groups.data?.find((g) => g.id === p?.groupIds[0])?.name
  const bests = b.bests.filter((x) => x.category === cat)
  const catRows = hist.filter((h) => h.entry.category === cat)
  const top = topGrades(catRows.map((h) => h.entry.disciplines.map((code) => ({ code, value: h.entry.scores.find((x) => x.discipline === code)?.value }))))
  const tag = (c: Contest) => (season.data ? bestLabel(cs, c, personId, seasonOf(season.data, c.date)) : '')
  return (
    <div className="ct">
      <Back to="/wettkaempfe/jahresrangliste">Jahresrangliste</Back>
      <div className="ct-row">
        <div className="ct-grow">
          <h1>{p?.name ?? 'Turner:in'}</h1>
          {hist.length > 0 && <p className="muted">{group && `${/^gruppe\b/i.test(group) ? '' : 'Gruppe '}${group} · `}startet in {last} · {hist.length} {hist.length === 1 ? 'Wettkampf' : 'Wettkämpfe'} seit {hist[hist.length - 1].contest.date.slice(0, 4)}</p>}
        </div>
        {cats.length > 1 && <Seg label="Kategorie" value={cat} onChange={setPick} options={cats.map((c) => [c, c])} />}
      </div>
      {problem ? <KeyNotice problem={problem} me={me} /> : (q.isError && !q.data) || season.isError ? <p role="alert" className="error">Die Wettkämpfe konnten nicht geladen werden.</p> : !q.data || !season.data ? <p className="muted" role="status">Lädt …</p> : hist.length === 0 ? <p className="muted">Noch kein abgeschlossener Wettkampf mit Noten.</p> : (
        <>
          <div className="ct-two">
            <div className="ct-col">
              {bests.map((x) => (
                <div key={x.count} className="ct-col">
                  <section className="card ct-best ct-pb">
                    <h2>Bestleistung {x.category}{bests.length > 1 && `, ${x.count} Geräte`}</h2>
                    <p className="ct-big">{fmt(x.personal!.total)}</p>
                    <p>{names.get(x.personal!.contestId)}, {formatDate(dates.get(x.personal!.contestId)!)}</p>
                  </section>
                  <section className="card ct-best">
                    <h2>Saisonbest {s?.label}</h2>
                    {x.season ? <><p className="ct-big">{fmt(x.season.total)}</p><p>{names.get(x.season.contestId)}, {formatDate(dates.get(x.season.contestId)!)}</p>{x.season.total < x.personal!.total && <p><strong>{fmt(x.personal!.total - x.season.total)} unter der Bestleistung</strong></p>}</> : <p className="muted">In dieser Saison noch kein Start.</p>}
                  </section>
                </div>
              ))}
            </div>
            <div className="scroll ct-tw">
              <table className="ct-t ct-gt">
                <thead><tr><th scope="col">Gerät</th><th scope="col">Bestnote {cat}</th><th scope="col">Saisonbest</th></tr></thead>
                <tbody>
                  {b.disciplines.filter((d) => d.category === cat).map((d) => (
                    <tr key={d.discipline}>
                      <th scope="row">{apparatusName(d.discipline)}</th>
                      <td><span className="ct-v">{fmt(d.personal!.value)}</span><span className="muted block">{formatDate(dates.get(d.personal!.contestId)!)}</span></td>
                      <td>{d.season ? <><span className="ct-v">{fmt(d.season.value)}</span><span className="muted block">{formatDate(dates.get(d.season.contestId)!)}</span></> : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {hist.length > 1 && (
            <section className="card">
              <div className="ct-title"><h2>Entwicklung</h2><span className="muted">Total aus {hist[0].count} Geräten. Verschiedene Kategorien sind getrennt, weil die Übungen verschieden schwer sind.</span></div>
              <Development count={hist[0].count} names={names} pts={hist.filter((h) => h.count === hist[0].count).reverse().map((h) => ({ id: h.contest.id, date: h.contest.date, category: h.entry.category, total: h.total }))} />
            </section>
          )}
          <h2>Alle Wettkämpfe</h2>
          <div className="scroll ct-tw">
            <table className="ct-t">
              <thead><tr><th scope="col">Wettkampf</th><th scope="col">Kategorie</th><th scope="col">Noten</th><th scope="col">Total</th><th scope="col">Best</th></tr></thead>
              <tbody>
                {hist.map(({ contest, entry, total }) => (
                  <tr key={contest.id}>
                    <th scope="row"><Link to={`/wettkaempfe/${contest.id}`}>{names.get(contest.id)}</Link><span className="muted block">{formatDate(contest.date)}</span></th>
                    <td>{entry.category}</td>
                    <td><NotesStrip cells={entry.disciplines.map((code) => ({ code, value: entry.scores.find((x) => x.discipline === code)?.value }))} top={entry.category === cat ? top : new Map()} /></td>
                    <td><span className="ct-score">{fmt(total)}</span></td>
                    <td>{tag(contest) === 'Erster Start' ? tag(contest) : tag(contest) && <span className="tag">{tag(contest)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted ct-legend"><span aria-hidden="true" />Bestnote am Gerät in dieser Kategorie</p>
        </>
      )}
    </div>
  )
}
