import { useEffect, useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, Me } from './api'
import { errText } from './act'
import { today } from './dates'
import { courseStatus, CoursePerson, countsLine, ExportPreview, exportBounds, exportRangeError, exportUrl, groupNames, JsCourse, kindTiles, newCourseDefaults, numberError, peopleHead, ROLE_IN_COURSE, Season, shownPeople, warningLink, warningText, formatLong } from './jsCourse'
import { NdsImport } from './NdsImport'
import { SeasonCard } from './SeasonCard'
import { Segmented } from './Segmented'
import { Select } from './Select'
import { Sheet } from './Sheet'
import { usePhone } from './phone'

/** The J+S (Jugend und Sport) admin page: season, courses, people of a course with their numbers, and the NDS (Nationale Datenbank Sport) export. Only for J+S coaches. */
export function AdminJs() {
  const me = useOutletContext<Me>()
  if (!me.roles.includes('js_coach')) return <p role="alert" className="error">Nur für J+S-Coaches.</p>
  return <JsPage />
}

function JsPage() {
  const phone = usePhone()
  const [open, setOpen] = useState<string | null>(null) // Holds the course id, 'new' for a new course, or null.
  const [archived, setArchived] = useState(false)
  const [importing, setImporting] = useState(false)
  const active = useQuery({ queryKey: ['js-courses', false], queryFn: () => api.jsCourses(false) })
  const old = useQuery({ queryKey: ['js-courses', true], queryFn: () => api.jsCourses(true) })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups })
  const season = useQuery({ queryKey: ['season'], queryFn: api.season })
  const shown = (archived ? old.data : active.data) ?? []
  const names = (groups.data ?? []).map((g) => ({ id: g.id, name: g.name }))
  const course = [...(active.data ?? []), ...(old.data ?? [])].find((c) => c.id === open)
  return (
    <>
      <p className="muted">Nur für J+S-Coaches: J+S-Kurse, J+S-Nummern und der Export für die NDS. Admins ohne die Rolle J+S-Coach sehen diesen Tab nicht.</p>
      <SeasonCard elsewhere="Entschädigung" />

      <div className="seg"><h2>J+S-Kurse</h2><button type="button" className="btn" onClick={() => setImporting(true)}>J+S-Nummern aus NDS einlesen</button><button type="button" className="btn primary" disabled={open === 'new'} onClick={() => setOpen('new')}>+ Kurs</button></div>
      <p className="muted">Ein Kurs bündelt Gruppen für einen Zeitraum, so wie er in der NDS angelegt ist. Die Kursnummer kommt aus der NDS.</p>
      <Segmented label="Kurse" hideLabel value={archived ? 'old' : 'active'} onChange={(v) => setArchived(v === 'old')} options={[{ value: 'active', label: `Aktiv (${active.data?.length ?? 0})` }, { value: 'old', label: `Archiviert (${old.data?.length ?? 0})` }]} />
      {(active.isError || old.isError) && <p role="alert" className="error">{errText(active.error ?? old.error)}</p>}
      <div className="scroll">
        <table className="plan edit-table mid">
          <thead><tr>{['Kurs', 'NDS-Kursnummer', 'Zeitraum', 'Gruppen', 'Personen', 'J+S-Nummern', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id}>
                <th scope="row">{c.name}</th>
                <td>{c.ndsNumber ?? '–'}</td>
                <td>{formatLong(c.from)} – {formatLong(c.to)}</td>
                <td>{groupNames(c.groupIds, names) || '–'}</td>
                <td>{c.people}</td>
                <td className={c.missingNumbers ? 'js-warn' : 'js-ok'}>{courseStatus(c)}</td>
                <td><button type="button" className="link" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Schliessen' : c.archived ? 'Ansehen' : 'Bearbeiten'}</button></td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={7} className="muted">{archived ? 'Keine archivierten Kurse.' : 'Noch kein Kurs. Lege mit «+ Kurs» den ersten an.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {open === 'new' && season.data && <CourseForm key="new" course={null} groups={names} season={season.data} close={() => setOpen(null)} />}
      {course && open === course.id && (
        <div key={course.id}>
          <CourseForm course={course} groups={names} season={season.data} close={() => setOpen(null)} />
          <CoursePeople course={course} />
          <CourseExport course={course} />
          <Archive course={course} close={() => setOpen(null)} />
        </div>
      )}
      {importing && <Sheet label="J+S-Nummern aus NDS einlesen" modal={!phone} onClose={() => setImporting(false)} head={<h2>J+S-Nummern aus NDS einlesen</h2>}><NdsImport /></Sheet>}
    </>
  )
}

function CourseForm({ course, groups, season, close }: { course: JsCourse | null; groups: { id: string; name: string }[]; season?: Season; close: () => void }) {
  const qc = useQueryClient()
  const dflt = season ? newCourseDefaults(season, today()) : { from: today(), to: today() }
  const [name, setName] = useState(course?.name ?? '')
  const [nds, setNds] = useState(course?.ndsNumber ?? '')
  const [from, setFrom] = useState(course?.from ?? dflt.from)
  const [to, setTo] = useState(course?.to ?? dflt.to)
  const [ids, setIds] = useState(course?.groupIds ?? [])
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  const rest = groups.filter((g) => !ids.includes(g.id))
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = { name: name.trim(), ndsNumber: nds.trim() || null, from, to, groupIds: ids }
    try {
      if (course) await api.patchJsCourse(course.id, body)
      else await api.createJsCourse(body)
      setErr('')
      qc.invalidateQueries({ queryKey: ['js-courses'] })
      qc.invalidateQueries({ queryKey: ['js-missing'] })
      if (course) setOk(true)
      else close()
    } catch (x) {
      setErr(errText(x))
    }
  }
  return (
    <form className="card stack editor" onSubmit={save} aria-label="Kurs">
      <h2>Kurs</h2>
      <div className="row fields">
        <label>Name<input value={name} onChange={(e) => (setName(e.target.value), setOk(false))} required maxLength={100} /></label>
        <label>NDS-Kursnummer<input value={nds} onChange={(e) => (setNds(e.target.value), setOk(false))} maxLength={50} /></label>
        <label>Von<input type="date" value={from} onChange={(e) => (setFrom(e.target.value), setOk(false))} required /></label>
        <label>Bis<input type="date" value={to} onChange={(e) => (setTo(e.target.value), setOk(false))} required /></label>
      </div>
      <div className="stack">
        <span className="sel-l">Gruppen</span>
        <ul className="ue-pills">
          {ids.map((id) => {
            const n = groups.find((g) => g.id === id)?.name ?? '?'
            return <li key={id} className="ue-pill">{n} <button type="button" aria-label={`${n} entfernen`} onClick={() => (setIds(ids.filter((x) => x !== id)), setOk(false))}>×</button></li>
          })}
          {!ids.length && <li className="muted">Keine Gruppe gewählt</li>}
        </ul>
        <Select label="Gruppe hinzufügen" value="" options={rest.map((g) => ({ value: g.id, label: g.name }))} placeholder="Gruppe wählen …" onChange={(v) => v && (setIds([...ids, v]), setOk(false))} />
        <small className="muted">Eine Gruppe gehört im selben Zeitraum zu höchstens einem Kurs. Wer in diesen Gruppen turnt oder sie leitet, gehört zum Kurs.</small>
      </div>
      {err && <p role="alert" className="error">{err}</p>}
      {ok && <p role="status">Gespeichert.</p>}
      <div className="seg">
        <button className="btn primary" disabled={!name.trim() || !from || !to || from > to}>Speichern</button>
        {!course && <button type="button" className="btn" onClick={close}>Abbrechen</button>}
      </div>
    </form>
  )
}

function CoursePeople({ course }: { course: JsCourse }) {
  const people = useQuery({ queryKey: ['js-people', course.id], queryFn: () => api.jsCoursePeople(course.id) })
  const [gaps, setGaps] = useState<boolean | null>(null)
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set()) // Rows filled in this view stay until the page reloads.
  const all = people.data ?? []
  const missing = all.filter((p) => !p.jsNumber).length
  const onlyGaps = gaps ?? missing > 0
  return (
    <section className="card stack js-people" id="js-people" aria-labelledby="js-people-h">
      <h2 id="js-people-h">Personen im Kurs</h2>
      {people.isError && <p role="alert" className="error">{errText(people.error)}</p>}
      <p className="muted">{peopleHead(all.length, missing)}</p>
      <Segmented label="Anzeige" hideLabel value={onlyGaps ? 'gaps' : 'all'} onChange={(v) => setGaps(v === 'gaps')} options={[{ value: 'gaps', label: `Nur Lücken (${missing})` }, { value: 'all', label: `Alle (${all.length})` }]} />
      <div className="scroll">
        <table className="plan edit-table mid">
          <thead><tr>{['Name', 'Im Kurs als', 'Gruppe', 'J+S-Nummer', 'Status'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {shownPeople(all, onlyGaps, keep).map((p) => <PersonRow key={p.personId} p={p} saved={(id) => setKeep(new Set([...keep, id]))} />)}
            {!shownPeople(all, onlyGaps, keep).length && <tr><td colSpan={5} className="muted">{all.length ? 'Alle haben eine J+S-Nummer.' : 'Noch niemand: Wähle Gruppen für den Kurs.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <small className="muted">Eine Nummer wird gespeichert, sobald du das Feld verlässt. Sie gehört zur Person und gilt überall, auch unter «Personen und Logins» und «Turner:innen». Gerade ergänzte Zeilen bleiben bis zum Neuladen sichtbar.</small>
    </section>
  )
}

function PersonRow({ p, saved }: { p: CoursePerson; saved: (id: string) => void }) {
  const qc = useQueryClient()
  const [v, setV] = useState(p.jsNumber ?? '')
  const [state, setState] = useState<'' | 'saved' | 'error'>('')
  const [err, setErr] = useState('')
  useEffect(() => setV(p.jsNumber ?? ''), [p.jsNumber])
  const commit = async () => {
    const n = v.trim()
    if (n === (p.jsNumber ?? '')) return
    const bad = numberError(n)
    if (bad) { setState('error'); setErr(bad); return }
    try {
      await api.setJsNumber(p.personId, n || null)
      setState('saved')
      setErr('')
      saved(p.personId)
      qc.invalidateQueries({ queryKey: ['js-courses'] })
      qc.invalidateQueries({ queryKey: ['js-missing'] })
      qc.invalidateQueries({ queryKey: ['people'] })
    } catch (e) {
      setState('error')
      setErr(errText(e))
    }
  }
  return (
    <tr>
      <th scope="row">{p.name}</th>
      <td>{ROLE_IN_COURSE[p.inCourseAs]}</td>
      <td>{p.groups.map((g) => g.name).join(', ')}</td>
      <td>
        <input value={v} placeholder="J+S-Nummer" aria-label={`J+S-Nummer von ${p.name}`} inputMode="numeric" aria-invalid={state === 'error' ? true : undefined} onChange={(e) => setV(e.target.value)} onBlur={commit} />
        {err && <small role="alert" className="error block">{err}</small>}
      </td>
      <td>{state === 'error' ? <span className="js-bad">Nicht gespeichert</span> : state === 'saved' ? <span className="js-ok">Gespeichert</span> : !p.jsNumber ? <span className="js-warn">Fehlt</span> : '–'}</td>
    </tr>
  )
}

function CourseExport({ course }: { course: JsCourse }) {
  const t = today()
  const b = exportBounds(course, t)
  const [from, setFrom] = useState(b.from)
  const [to, setTo] = useState(b.to)
  const [pv, setPv] = useState<ExportPreview | null>(null)
  const [err, setErr] = useState('')
  const bad = exportRangeError(course, from, to, t)
  const top = useRef<HTMLElement>(null)
  const change = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => (set(e.target.value), setPv(null))
  const check = async () => {
    try {
      setPv(await api.jsExportPreview(course.id, from, to))
      setErr('')
    } catch (e) {
      setPv(null)
      setErr(errText(e))
    }
  }
  const warn = pv?.warnings ?? []
  return (
    <section className="card stack" ref={top} aria-labelledby="js-export">
      <h2 id="js-export">NDS-Export</h2>
      <p className="muted">Exportiert die Anwesenheit dieses Kurses für die NDS. Der Zeitraum liegt innerhalb des Kurses.</p>
      <div className="row fields">
        <label className="sel"><span className="sel-l">Von</span><input type="date" value={from} onChange={change(setFrom)} /></label>
        <label className="sel"><span className="sel-l">Bis</span><input type="date" value={to} onChange={change(setTo)} /></label>
      </div>
      {bad && <p role="alert" className="error">{bad}</p>}
      <div className="seg"><button type="button" className="btn" disabled={!!bad} onClick={check}>Vorschau prüfen</button></div>
      {err && <p role="alert" className="error">{err}</p>}
      {pv && (
        <div className="stack" role="status">
          <h3>Vorschau · {formatLong(pv.from)} – {formatLong(pv.to)}</h3>
          <p>{countsLine(pv.counts)}</p>
          <div className="tiles">{kindTiles(pv.counts).map((k) => <div key={k.label} className="card"><span className="big">{k.n}</span><span>{k.label}</span>{k.note && <span className="muted small">{k.note}</span>}</div>)}</div>
          {warn.length > 0 && <h3>{warn.length === 1 ? '1 Warnung' : `${warn.length} Warnungen`}</h3>}
          <ul className="stack">
            {warn.map((w, i) => {
              const link = warningLink(w)
              return (
                <li key={i}>
                  <b className="js-warn">Warnung</b> · {warningText(w)}{' '}
                  {link ? <Link to={link.to}>{link.label}</Link> : <button type="button" className="link" onClick={() => document.getElementById('js-people')?.scrollIntoView({ block: 'start' })}>Oben ergänzen</button>}
                </li>
              )
            })}
          </ul>
          <div className="seg">
            <a className="btn primary" href={exportUrl(course.id, 'nds', from, to)} download>NDS-Datei herunterladen</a>
            <a className="btn" href={exportUrl(course.id, 'sheet', from, to)} download>Als Tabelle herunterladen</a>
          </div>
          <small className="muted">Herunterladen geht auch mit Warnungen. Personen ohne J+S-Nummer fehlen dann in der Datei; nach dem Ergänzen einfach neu exportieren.</small>
        </div>
      )}
    </section>
  )
}

function Archive({ course, close }: { course: JsCourse; close: () => void }) {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const go = async (archived: boolean) => {
    try {
      await api.patchJsCourse(course.id, { archived })
      qc.invalidateQueries({ queryKey: ['js-courses'] })
      qc.invalidateQueries({ queryKey: ['js-missing'] })
      close()
    } catch (e) {
      setErr(errText(e))
    }
  }
  return (
    <section className="card stack">
      <p className="muted">Archivierte Kurse bleiben lesbar und lassen sich weiter exportieren. Ihre Gruppen werden frei für einen neuen Kurs.</p>
      {err && <p role="alert" className="error">{err}</p>}
      <div className="seg"><button type="button" className="btn" onClick={() => go(!course.archived)}>{course.archived ? 'Kurs wieder aktivieren' : 'Kurs archivieren'}</button></div>
    </section>
  )
}
