import { keyState } from './crypto/store'
import { useEffect, useState } from 'react'
import { Link, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ContestData, ContestEntry, ContestScore, GradeConflict, Me, Participant, ResourceCode } from './api'
import { agoText, bestLabel, byCategory, fmt, missing, progress, rankContest, stats, topGrades } from './contest'
import { Back, focusBelow, GradeCell, GradeCells, NotesStrip, RankBadge, useTick, isManager, KeyNotice, SaveGrade, useKeyProblem, useRun } from './contestUi'
import { formatDate, today } from './dates'
import { apparatusName } from './planTable'
import { Apparatus } from './icons'
import { byName } from './names'
import { usePhone } from './phone'
import { seasonOf } from './pay'
import { useSeason } from './Wettkaempfe'
import { Live } from './act'
import { Sheet } from './Sheet'
import { WithHelp } from './Help'
import { flushDrafts, hasDrafts } from './drafts'
import { useLeaveGuard } from './useLeaveGuard'

type Who = { name: (id: string) => string; group: (id: string) => string }

/** One row per person: ordered by group, then name. */
const sorted = (c: ContestData, w: Who) => [...c.entries].sort((a, b) => byName(w.group(a.personId), w.group(b.personId)) || byName(w.name(a.personId), w.name(b.personId)))

type Grades = { c: ContestData; who: Who; save: SaveGrade; readOnly: boolean; cells: GradeCells }

function Grid({ c, who, save, readOnly, cells }: Grades) {
  const rows = sorted(c, who)
  const avail = rows.map((e) => c.disciplines.map((d) => e.disciplines.includes(d)))
  return (
    <div className="scroll ct-tw">
      <table className="ct-t ct-grid">
        <thead>
          <tr>
            <th scope="col">Turner:in</th>
            {c.disciplines.map((d) => <th key={d} scope="col">{apparatusName(d)}</th>)}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e, r) => (
            <tr key={e.id}>
              <th scope="row"><span className="ct-pn">{who.name(e.personId)}</span><small className="muted block">{e.category} · {who.group(e.personId)}</small></th>
              {c.disciplines.map((d, i) => (
                <td key={d}>
                  {avail[r][i]
                    ? <GradeCell cells={cells} entry={e} discipline={d} pos={`${r}:${i}`} readOnly={readOnly} label={`${who.name(e.personId)}, ${apparatusName(d) ?? d}`} save={save} onEnter={() => focusBelow(avail, r, i)} />
                    : <span className="muted">startet nicht</span>}
                </td>
              ))}
              <td><span className="ct-score">{fmt(stats(e).total)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** On a phone one apparatus at a time: the leaders stand at one apparatus and grade group after group. */
function ByApparatus({ c, who, save, readOnly, cells }: Grades) {
  const [d, setD] = useState(c.disciplines[0])
  const rows = sorted(c, who).filter((e) => e.disciplines.includes(d))
  const done = rows.filter((e) => e.scores.some((s) => s.discipline === d)).length
  const groups = [...new Set(rows.map((e) => who.group(e.personId)))]
  const avail = rows.map(() => [true])
  return (
    <>
      <div className="fchips scroll" role="group" aria-label="Gerät">
        {c.disciplines.map((x) => <button key={x} type="button" className="fchip" aria-pressed={x === d} onClick={() => setD(x)}><Apparatus code={x} /></button>)}
      </div>
      <h2>{apparatusName(d)}</h2>
      <p className="muted">{done} von {rows.length} Noten</p>
      {groups.map((g) => (
        <section key={g}>
          <p className="lab">{g}</p>
          <div className="slist ct-list">
            {rows.map((e, r) => who.group(e.personId) === g && (
              <div key={e.id} className="ct-person">
                <span><b>{who.name(e.personId)}</b><small>{e.category}</small></span>
                <GradeCell key={d} cells={cells} entry={e} discipline={d} pos={`${r}:0`} readOnly={readOnly} label={`${who.name(e.personId)}, ${apparatusName(d) ?? d}`} save={save} onEnter={() => focusBelow(avail, r, 0)} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}

function Ranking({ c, who, best, updatedAt, clock = Date.now }: { c: ContestData; who: Who; best: (personId: string) => string; updatedAt: number; clock?: () => number }) {
  const [cat, setCat] = useState('')
  useTick(5000)
  const { lists } = rankContest(c)
  const cats = [...new Set(lists.map((l) => l.category))].sort(byCategory)
  const byId = new Map(c.entries.map((e) => [e.personId, e]))
  const live = c.status === 'live'
  const p = progress(c)
  const shown = lists.filter((l) => !cat || l.category === cat)
  const cells = (pid: string) => byId.get(pid)!.disciplines.map((code) => ({ code, value: byId.get(pid)!.scores.find((s) => s.discipline === code)?.value }))
  return (
    <>
      <div className="ct-row">
        <div className="fchips" role="group" aria-label="Kategorie">
          {['', ...cats].map((x) => <button key={x} type="button" className="fchip" aria-pressed={cat === x} onClick={() => setCat(x)}>{x || 'Alle'}</button>)}
        </div>
        {live && <span className="muted ct-aside">Zwischenstand nach {p.done} von {p.all} Noten. Aktualisiert {agoText((clock() - updatedAt) / 1000)}.</span>}
      </div>
      {shown.map((l) => {
        const top = topGrades(l.rows.map((r) => cells(r.personId)))
        return (
          <section key={`${l.category}|${l.count}`} className="ct-rank">
            <h2>{l.category}, {l.count} Geräte</h2>
            <div className="scroll ct-tw">
              <table className="ct-t">
                <thead><tr><th scope="col">Rang</th><th scope="col">Turner:in</th><th scope="col">Noten</th><th scope="col">Total</th><th scope="col">{live ? 'Stand' : 'Best'}</th></tr></thead>
                <tbody>
                  {l.rows.map((r) => (
                    <tr key={r.personId}>
                      <td><RankBadge rank={r.rank} /></td>
                      <th scope="row"><Link to={`/wettkaempfe/turnerin/${r.personId}`}>{who.name(r.personId)}</Link><span className="muted block">{who.group(r.personId)}</span></th>
                      <td><NotesStrip cells={cells(r.personId)} top={top} /></td>
                      <td><span className="ct-score">{fmt(r.total)}</span></td>
                      <td>{live ? `${r.graded} von ${l.count} Geräten` : best(r.personId) === 'Erster Start' ? 'Erster Start' : best(r.personId) && <span className="tag">{best(r.personId)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
      <p className="muted ct-legend"><span aria-hidden="true" />Höchste Note am Gerät in dieser Liste</p>
    </>
  )
}

function CloseSheet({ c, who, onClose, onDone }: { c: ContestData; who: Who; onClose: () => void; onDone: () => void }) {
  const m = missing(c)
  return (
    <Sheet label="Abschliessen" modal head={<h2>In die Jahresrangliste aufnehmen</h2>} onClose={onClose}>
      <p>Der Wettkampf kommt in die Jahresrangliste. Danach korrigiert nur noch die Hauptleitung Noten.</p>
      {m.length > 0 && (
        <div role="alert">
          <p><b>{m.length === 1 ? '1 Note fehlt und zählt' : `${m.length} Noten fehlen und zählen`} als 0.00:</b></p>
          <ul>{m.map((x) => <li key={x.personId + x.discipline}>{who.name(x.personId)}, {apparatusName(x.discipline) ?? x.discipline}</li>)}</ul>
          <p className="muted">Hat jemand das Gerät gar nicht geturnt? Lass das Gerät bei der Person weg, dann zählt es nicht.</p>
        </div>
      )}
      <div className="bar">
        <button type="button" className="btn" onClick={onClose}>Zurück zu den Noten</button>
        <button type="button" className="btn primary" onClick={onDone}>In Jahresrangliste aufnehmen</button>
      </div>
    </Sheet>
  )
}

export function WettkampfPage() {
  const me = useOutletContext<Me>()
  const { id = '' } = useParams()
  const [search, setSearch] = useSearchParams()
  const phone = usePhone()
  const qc = useQueryClient()
  const { problem, ready } = useKeyProblem()
  const { msg, run } = useRun()
  const [sheet, setSheet] = useState<'close' | 'reopen' | null>(null)
  const q = useQuery({
    queryKey: ['contest', id], queryFn: () => api.contest(id), enabled: ready, retry: false,
    // 15 s while live (ADR 0019 decision 6); the browser answers an unchanged contest from its cache after a 304, and hidden tabs do not poll.
    refetchInterval: (x) => (x.state.data?.status === 'live' ? 15_000 : false),
  })
  const people = useQuery({ queryKey: ['participants'], queryFn: api.participants, enabled: ready })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: ready })
  const season = useSeason()
  const all = useQuery({ queryKey: ['contests', 'all'], queryFn: api.contestsAll, enabled: ready && q.data?.status === 'closed', retry: false })
  const c = q.data
  const [cells] = useState<GradeCells>(() => new Map())
  useEffect(() => () => cells.forEach((x) => x.forget()), [cells])
  const leave = useLeaveGuard({ dirty: hasDrafts, summary: 'Noch nicht alle Noten sind gespeichert.', save: flushDrafts })
  const names = new Map((people.data ?? []).map((p: Participant) => [p.id, p]))
  const gname = new Map((groups.data ?? []).map((g) => [g.id, g.name]))
  const who: Who = { name: (pid) => names.get(pid)?.name ?? '–', group: (pid) => gname.get(names.get(pid)?.groupIds[0] ?? '') ?? '' }
  const manager = isManager(me)
  const set = (next: ContestData) => qc.setQueryData(['contest', id], next)
  const status = (s: 'planned' | 'live' | 'closed', ok: string) => run(async () => (set(await api.patchContest(id, { status: s })), setSheet(null)), ok)

  // Each grade alone; a refresh that started before it must not bring the old value back.
  const save: SaveGrade = async (e: ContestEntry, discipline, env, base) => {
    await qc.cancelQueries({ queryKey: ['contest', id] })
    const put = (score: ContestScore | null) => qc.setQueryData(['contest', id], (old?: ContestData) => old && {
      ...old,
      entries: old.entries.map((x) => (x.id === e.id ? { ...x, scores: [...x.scores.filter((s) => s.discipline !== discipline), ...(score ? [score] : [])] } : x)),
    })
    try {
      const d = discipline as ResourceCode
      const saved = env ? await api.putContestScore(id, e.personId, d, env, base?.valueCt ?? null) : (await api.clearContestScore(id, e.personId, d, base?.valueCt), null)
      put(saved)
      return saved
    } catch (x) {
      if (x instanceof GradeConflict) put(x.current) // The field then shows the newer grade beside the typed one.
      throw x
    }
  }

  const past = !!c && c.status === 'planned' && c.date < today()
  const actions = c && (
    <div className="bar ct-actions">

        {manager && <Link className="btn" to={`/wettkaempfe/${id}/bearbeiten`}>Bearbeiten</Link>}
        {manager && c.status === 'planned' && !past && <button type="button" className="btn primary" onClick={() => status('live', 'Der Wettkampf ist live.')}>Live schalten</button>}
        {manager && c.status === 'planned' && past && <button type="button" className="btn primary" onClick={() => setSheet('close')}>In Jahresrangliste aufnehmen</button>}
        {manager && c.status === 'live' && <button type="button" className="btn primary" onClick={() => setSheet('close')}>Abschliessen</button>}
        {manager && c.status === 'closed' && <Link className="btn" to="?tab=noten">Noten korrigieren</Link>}
        {manager && c.status === 'closed' && <button type="button" className="btn" onClick={() => setSheet('reopen')}>Wieder öffnen</button>}
    </div>
  )
  const head = (
    <header className="ct-head">
      <div>
        <Back to="/wettkaempfe">Wettkämpfe</Back>
        <h1>{c?.name ?? 'Wettkampf'}</h1>
        {c && <p className="muted ct-meta">{c.status === 'closed' ? <span className="ct-ok"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg> In der Jahresrangliste</span> : <span className={'tag' + (c.status === 'live' ? ' ct-livetag' : '')}>{{ planned: 'Geplant', live: 'Live' }[c.status]}</span>} <span>{formatDate(c.date)}</span> <span>·</span> <span>{c.entries.length} Turner:innen</span></p>}
      </div>
      {actions}
    </header>
  )
  if (problem) return <div className="ct">{head}<KeyNotice problem={problem} me={me} />{leave.ui}</div>
  if (!c) return <div className="ct">{head}{q.isError ? <p role="alert" className="error">Der Wettkampf konnte nicht geladen werden.</p> : null}{leave.ui}</div>

  const writable = !keyState().support && (manager || c.status === 'live')
  const tab = search.get('tab') ?? (c.status === 'planned' ? 'noten' : 'rangliste')
  const p = progress(c)
  const tabs = c.status !== 'planned' && (
    <nav className="tabs htabs" aria-label="Ansicht">
      {[['noten', manager || c.status === 'live' ? 'Noten' : 'Noten ansehen'], ['rangliste', 'Rangliste']].map(([k, l]) => <button key={k} type="button" className={'tab' + (tab === k ? ' active' : '')} aria-current={tab === k ? 'page' : undefined} onClick={() => setSearch({ tab: k }, { replace: true })}>{l}</button>)}
    </nav>
  )
  return (
    <div className="ct">
      {head}
      {c.status === 'planned' && !past && manager && <p className="muted">Wenn du live schaltest, sieht der ganze Verein die Rangliste und alle Leiterinnen und Leiter können Noten erfassen. Bis dahin erfasst nur die Hauptleitung.</p>}
      {c.status === 'planned' && !manager && <p className="muted">Der Wettkampf ist noch nicht live. Noten erfasst bis dahin nur die Hauptleitung.</p>}
      {past && <p className="muted">Nachtrag zählt zur Saison des Datums. {p.all - p.done} Noten fehlen noch. Du kannst jederzeit unterbrechen. Fehlende Noten zählen beim Aufnehmen als 0.00.</p>}
      {c.unreadable > 0 && <p role="alert" className="error">{c.unreadable} Noten lassen sich nicht öffnen. Speichere hier nichts, bis ein Admin die Schlüssel geprüft hat.</p>}
      {tabs}
      {(c.status === 'planned' || tab === 'noten') ? (
        <>
          <p className="ct-hint"><progress max={p.all || 1} value={p.done} aria-hidden="true" /><strong>{p.done} von {p.all} Noten</strong><span className="muted">Tippe 935 für 9.35. Enter springt nach unten, Tab nach rechts. Jede Note wird sofort gespeichert.</span></p>
          {c.entries.length === 0 ? <p>Noch keine Turner:innen. {manager ? <Link to={`/wettkaempfe/${id}/bearbeiten`}>Turner:innen einteilen</Link> : 'Die Hauptleitung teilt sie im Web ein.'}</p>
            : phone ? <ByApparatus cells={cells} c={c} who={who} save={save} readOnly={!writable} /> : <Grid cells={cells} c={c} who={who} save={save} readOnly={!writable} />}
        </>
      ) : <Ranking c={c} who={who} updatedAt={q.dataUpdatedAt} best={(pid) => (all.data && season.data ? bestLabel(all.data, c, pid, seasonOf(season.data, c.date)) : '')} />}
      {sheet === 'close' && <CloseSheet c={c} who={who} onClose={() => setSheet(null)} onDone={() => status('closed', 'Der Wettkampf ist in der Jahresrangliste.')} />}
      {sheet === 'reopen' && (
        <Sheet label="Wieder öffnen" modal head={<WithHelp id="wieder-oeffnen"><h2>Wettkampf wieder öffnen</h2></WithHelp>} onClose={() => setSheet(null)}>
          <p>Der Wettkampf verschwindet aus der Jahresrangliste, bis du ihn wieder abschliesst.</p>
          <div className="bar">
            <button type="button" className="btn primary" onClick={() => status('live', 'Der Wettkampf ist live.')}>Wieder live schalten</button>
            <button type="button" className="btn" onClick={() => status('planned', 'Der Wettkampf ist wieder geplant.')}>Auf geplant setzen</button>
          </div>
        </Sheet>
      )}
      {leave.ui}
      <Live msg={msg} />
    </div>
  )
}
