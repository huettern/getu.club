import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import manifest from '../../../packets/getu/manifest.json'
import { api, ApiError, ContestData, Me, Participant } from './api'
import { CATEGORIES, entryChanges, gradesOn, Loaded, rebase, settle, Start, toggled } from './contest'
import { Back, contestError, isManager, KeyNotice, useKeyProblem } from './contestUi'
import { today } from './dates'
import { Apparatus } from './icons'
import { apparatusName } from './planTable'
import { byName } from './names'
import { Select } from './Select'
import { useLeaveGuard } from './useLeaveGuard'

const ALL: string[] = manifest.resourceTypes.map((r) => r.code)
const PRESET: string[] = manifest.contest.disciplines
/** The packet's apparatus in the preset's order, then the others. */
const ORDER = [...PRESET, ...ALL.filter((c) => !PRESET.includes(c))]
const sortD = (l: Iterable<string>) => [...l].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
/** The starts by person id, so the same starts serialise the same whatever order they were toggled in. */
const byId = (s: Record<string, Start>) => Object.keys(s).sort().map((k) => [k, s[k]])

const loadedOf = (c: ContestData): Loaded => Object.fromEntries(c.entries.map((e) => [e.personId, { id: e.id, category: e.category, disciplines: e.disciplines }]))
const startsOf = (l: Loaded) => Object.fromEntries(Object.entries(l).map(([pid, { category, disciplines }]) => [pid, { category, disciplines }]))

/** The accessible name of a device toggle: it must hold the visible code (SR is not part of «Schaukelringe»). */
const deviceLabel = (d: string) => `${d}, ${apparatusName(d) ?? d}`

export function WettkampfForm() {
  const me = useOutletContext<Me>()
  const { id } = useParams()
  const [search] = useSearchParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { problem, ready } = useKeyProblem()
  const people = useQuery({ queryKey: ['participants'], queryFn: api.participants, enabled: ready })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: ready })
  const existing = useQuery({ queryKey: ['contest', id], queryFn: () => api.contest(id!), enabled: ready && !!id, retry: false })
  const all = useQuery({ queryKey: ['contests', 'all'], queryFn: api.contestsAll, enabled: ready, retry: false })
  const [extra, setExtra] = useState<string[]>([])
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [discs, setDiscs] = useState<string[]>(PRESET)
  const [starts, setStarts] = useState<Record<string, Start>>({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(!id)
  const [base, setBase] = useState(() => JSON.stringify(['', '', PRESET, byId({})]))
  const old = existing.data
  const [from, setFrom] = useState<Loaded>({}) // The entries as the form was filled with them, not after a later refetch.
  const newIds = useRef(new Map<string, string>()) // Ids of added entries, so a repeated save adds nobody twice.
  const unanswered = useRef<ReturnType<typeof entryChanges>>(undefined) // A save of the entries that may or may not have arrived.
  // The latest category of each person from an earlier contest (the list is by date), to start them in it again.
  const prefill = new Map<string, string>()
  for (const c of all.data ?? []) if (c.id !== id) for (const e of c.entries) if (CATEGORIES.includes(e.category) && e.scores.length) prefill.set(e.personId, e.category)

  useEffect(() => {
    if (!old || loaded) return
    const entries = loadedOf(old)
    setName(old.name)
    setDate(old.date)
    setDiscs(old.disciplines)
    setStarts(startsOf(entries))
    setFrom(entries)
    setBase(JSON.stringify([old.name, old.date, old.disciplines, byId(startsOf(entries))]))
    setLoaded(true)
  }, [old, loaded])
  const leave = useLeaveGuard({ dirty: loaded && JSON.stringify([name, date, discs, byId(starts)]) !== base, summary: 'Der Wettkampf ist noch nicht gespeichert.' })

  if (!isManager(me)) return <div className="ct"><h1>Wettkampf anlegen</h1><p>Wettkämpfe legt die Hauptleitung an.</p></div>
  if (problem) return <div className="ct"><h1>{id ? 'Wettkampf bearbeiten' : 'Wettkampf anlegen'}</h1><KeyNotice problem={problem} me={me} /></div>

  const active = (people.data ?? []).filter((p: Participant) => !p.archived || starts[p.id])
  const byGroup = new Map<string, Participant[]>()
  for (const p of active) byGroup.set(p.groupIds[0] ?? '', [...(byGroup.get(p.groupIds[0] ?? '') ?? []), p])
  const gname = new Map((groups.data ?? []).map((g) => [g.id, g.name]))
  const cols = [...byGroup].filter(([g, l]) => extra.includes(g) || l.some((p) => starts[p.id])).map(([g, l]) => ({ g, name: gname.get(g) ?? 'Ohne Gruppe', people: l.sort((a, b) => byName(a.name, b.name)) })).sort((a, b) => byName(a.name, b.name))
  const n = Object.keys(starts).length
  const notes = Object.values(starts).reduce((s, x) => s + x.disciplines.length, 0)
  const perCat = CATEGORIES.map((c) => [c, Object.values(starts).filter((x) => x.category === c).length] as const).filter(([, k]) => k)

  const toggleDisc = (d: string) => {
    const on = discs.includes(d)
    if (on) {
      const k = gradesOn(old?.entries ?? [], d) // The question before the save deletes them.
      if (k && !confirm(`${k} ${k === 1 ? 'Note wird' : 'Noten werden'} gelöscht, weil das Gerät wegfällt. Fortfahren?`)) return
      setStarts(Object.fromEntries(Object.entries(starts).map(([pid, s]) => { const l = s.disciplines.filter((x) => x !== d); return [pid, { ...s, disciplines: l.length ? l : sortD(discs.filter((x) => x !== d)) }] })))
    }
    setDiscs(sortD(on ? discs.filter((x) => x !== d) : [...discs, d]))
  }
  /** The chip of a group: all its starters on (true), none (false) or some. */
  const groupState = (l: Participant[], d: string) => { const s = l.filter((p) => starts[p.id]); const k = s.filter((p) => starts[p.id].disciplines.includes(d)).length; return !s.length || !k ? false : k === s.length ? true : 'mixed' as const }
  const toggleGroup = (l: Participant[], d: string) => {
    const on = groupState(l, d) === true
    setStarts(Object.fromEntries(Object.entries(starts).map(([pid, s]) => {
      if (!l.some((p) => p.id === pid)) return [pid, s]
      const next = on ? s.disciplines.filter((x) => x !== d) : sortD([...s.disciplines, d])
      return [pid, { ...s, disciplines: next.length ? next : s.disciplines }] // an entry keeps at least one apparatus
    })))
  }
  const addGroup = (g: string) => {
    if (!g) return
    setExtra([...extra, g])
    setStarts({ ...starts, ...Object.fromEntries((byGroup.get(g) ?? []).filter((p) => prefill.has(p.id) && !starts[p.id]).map((p) => [p.id, { category: prefill.get(p.id)!, disciplines: discs }])) })
  }
  /** The category of every starter of one group. */
  const setGroupCategory = (l: Participant[], category: string) =>
    setStarts({ ...starts, ...Object.fromEntries(l.filter((p) => starts[p.id]).map((p) => [p.id, { ...starts[p.id], category }])) })
  /** One apparatus of one person; a person keeps at least one. Grades that would go with it, or with a removed person, are asked about when saving. */
  const togglePerson = (pid: string, d: string) => {
    const s = starts[pid]
    if (s.disciplines.includes(d) && s.disciplines.length === 1) return
    setStarts({ ...starts, [pid]: { ...s, disciplines: toggled(s.disciplines, d, ORDER) } })
  }
  const setCategory = (pid: string, category: string) => {
    if (category) return setStarts({ ...starts, [pid]: { category, disciplines: starts[pid]?.disciplines ?? discs } })
    const { [pid]: _gone, ...rest } = starts
    setStarts(rest)
  }

  /** Shows the user's changes on top of a list somebody else changed. */
  const show = (fresh: Loaded, r: ReturnType<typeof rebase>) => {
    const gone = r.gone.map((pid) => people.data?.find((p) => p.id === pid)?.name ?? 'gelöschte Person')
    setFrom(fresh)
    setStarts(r.starts)
    setErr(`Jemand anderes hat die Liste inzwischen geändert. Sie ist neu geladen, deine Änderungen stehen darauf. Prüfe und speichere nochmals.${gone.length ? ` Nicht mehr in der Liste: ${gone.join(', ')}. Deine Änderung dort ist verworfen.` : ''}`)
  }
  const reload = async (cid: string) => {
    const fresh = loadedOf(await api.contest(cid))
    show(fresh, rebase(from, starts, fresh))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!name.trim()) return setErr('Gib dem Wettkampf einen Namen.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setErr('Wähle ein Datum.')
    if (!discs.length) return setErr('Wähle mindestens ein Gerät.')
    const blank = (people.data ?? []).filter((p) => starts[p.id] && !starts[p.id].category)
    if (blank.length) return setErr(`Wähle die Kategorie von ${blank.map((p) => p.name).join(', ')}.`)
    setBusy(true)
    let cid = id
    try {
      let loadedNow = from
      if (id && unanswered.current) {
        const fresh = loadedOf(await api.contest(id))
        const r = settle(from, unanswered.current, starts, fresh, discs)
        unanswered.current = undefined
        if (r.theirs) return (show(fresh, r), setBusy(false))
        setFrom((loadedNow = fresh))
      }
      if (id) await api.patchContest(id, { name: name.trim(), date, disciplines: discs })
      else cid = (await api.createContest({ name: name.trim(), date, disciplines: discs })).id
      const { upsert, remove } = entryChanges(loadedNow, starts, discs, (pid) => newIds.current.get(pid) ?? newIds.current.set(pid, crypto.randomUUID()).get(pid)!)
      const patch = (dropGrades?: boolean) => api.patchContestEntries(cid!, upsert, remove, dropGrades).catch((x) => {
        if (!(x instanceof ApiError) || x.status >= 500) unanswered.current = { upsert, remove }
        throw x
      })
      try {
        await patch()
      } catch (x) {
        if (!(x instanceof ApiError && x.code === 'grades_exist')) throw x
        if (!confirm('Für eine Person oder ein Gerät, das wegfällt, sind schon Noten erfasst. Diese Noten werden gelöscht. Fortfahren?')) {
          qc.invalidateQueries({ queryKey: ['contest'] })
          qc.invalidateQueries({ queryKey: ['contests'] })
          setErr('Name, Datum und Geräte sind gespeichert, die Liste noch nicht.')
          return setBusy(false)
        }
        await patch(true)
      }
      qc.invalidateQueries({ queryKey: ['contest'] })
      qc.invalidateQueries({ queryKey: ['contests'] })
      void leave.allow(() => nav(`/wettkaempfe/${cid}`))
    } catch (x) {
      // Somebody else changed the list: read it again and put the user's changes on top.
      if (x instanceof ApiError && x.code === 'list_stale' && cid) await reload(cid).catch((e) => setErr(contestError(e)))
      else setErr(contestError(x))
      if (cid && !id) void leave.allow(() => nav(`/wettkaempfe/${cid}/bearbeiten`, { replace: true })) // the contest exists now; save the rest here
    }
    setBusy(false)
  }

  return (
    <form className="ct ct-form" onSubmit={submit}>
      <Back to={id ? `/wettkaempfe/${id}` : '/wettkaempfe'}>Wettkämpfe</Back>
      <h1>{id ? 'Wettkampf bearbeiten' : 'Wettkampf anlegen'}</h1>
      <p className="muted">Liegt das Datum in der Vergangenheit, trägst du die Noten danach in Ruhe nach.{search.get('nachtrag') && !date && ' Wähle das Datum des Wettkampfs.'}</p>
      <div className="ct-split">
      <div className="ct-main">
      <section className="card ct-top">
      <div className="fields">
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>
        <label>Datum<input type="date" value={date} max={search.get('nachtrag') ? today() : undefined} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <fieldset>
        <legend>Geräte</legend>
        <div className="ct-segs" role="group" aria-label="Geräte des Wettkampfs">
          {sortD(ALL).map((d) => <button key={d} type="button" aria-label={deviceLabel(d)} aria-pressed={discs.includes(d)} onClick={() => toggleDisc(d)}>{d}</button>)}
        </div>
        <p className="muted">Das gilt für den ganzen Wettkampf. Pro Gruppe kannst du Geräte weglassen.</p>
      </fieldset>
      </section>
      <h2>Wer startet?</h2>
      {people.isSuccess && active.length === 0 && <p className="muted">Es gibt noch keine Turner:innen. Lege sie unter «Optionen › Turner:innen» an.</p>}
      {people.isSuccess && active.length > 0 && cols.length === 0 && <p className="muted">Füge die Gruppen hinzu, die starten.</p>}
      {cols.map((col) => {
        const k = col.people.filter((p) => starts[p.id]).length
        return (
          <section key={col.g} className="card ct-group">
            <header className="ct-ghead"><h3>{col.name}</h3><span className="muted">{k} von {col.people.length}</span>
            <div className="ct-segs ct-gsegs" role="group" aria-label={`Geräte, ${col.name}`}>
              {discs.map((d) => <button key={d} type="button" aria-label={`${col.name}, ${deviceLabel(d)}`} aria-pressed={groupState(col.people, d)} onClick={() => toggleGroup(col.people, d)}>{d}</button>)}
            </div>
</header>
            {k > 0 && <Select label={`Kategorie für alle, ${col.name}`} hideLabel placeholder="Kategorie für alle"
              value={[...new Set(col.people.flatMap((p) => (starts[p.id] ? [starts[p.id].category] : [])))].join()}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))} onChange={(v) => setGroupCategory(col.people, v)} />}
            <div className="ct-people">
              {col.people.map((p) => (
                <div key={p.id} className="ct-person">
                  <label className="check"><input type="checkbox" checked={!!starts[p.id]} onChange={(e) => (e.target.checked ? setStarts({ ...starts, [p.id]: { category: prefill.get(p.id) ?? '', disciplines: discs } }) : setCategory(p.id, ''))} />{p.name}</label>
                  {starts[p.id]
                    ? <Select label={`Kategorie, ${p.name}`} hideLabel placeholder="Kategorie" value={starts[p.id].category} onChange={(v) => setCategory(p.id, v)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
                    : <span className="muted">startet nicht</span>}
                  {starts[p.id] && (
                    <details className="ct-pd" open={starts[p.id].disciplines.length !== discs.length || undefined}>
                      <summary>{starts[p.id].disciplines.length === discs.length ? 'Geräte' : `${starts[p.id].disciplines.length} von ${discs.length} Geräten`}</summary>
                      <div className="ct-segs" role="group" aria-label={`Geräte, ${p.name}`}>
                        {discs.map((d) => <button key={d} type="button" aria-label={`${p.name}, ${deviceLabel(d)}`} aria-pressed={starts[p.id].disciplines.includes(d)} onClick={() => togglePerson(p.id, d)}>{d}</button>)}
                      </div>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </section>
        )
      })}
      {(() => {
        const rest = [...byGroup].filter(([g]) => !cols.some((c) => c.g === g)).map(([g]) => ({ value: g, label: gname.get(g) ?? 'Ohne Gruppe' }))
        return rest.length > 0 && <Select label="Weitere Gruppe hinzufügen" placeholder="Weitere Gruppe hinzufügen" value="" onChange={addGroup} options={rest} hideLabel />
      })()}
      </div>
      <aside className="card ct-side" aria-label="Übersicht">
        <h3>Übersicht</h3>
        <p className="ct-n"><strong>{n}</strong> Turner:innen</p>
        <p className="ct-n"><strong>{notes}</strong> Noten</p>
        {perCat.length > 0 && <p className="muted">{perCat.map(([c, k]) => `${k} in ${c}`).join(', ')}</p>}
        {err && <p role="alert" className="error">{err}</p>}
        <button className="btn primary" disabled={busy || !loaded}>{busy ? 'Einen Moment …' : 'Wettkampf speichern'}</button>
        <p className="muted">Live schaltest du ihn am Wettkampftag. Dann können auch Leiterinnen und Leiter Noten erfassen.</p>
      </aside>
      </div>
      {leave.ui}
    </form>
  )
}
