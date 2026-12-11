import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query'
import { APPARATUS_ICON, ApparatusLegend, Icon } from './icons'
import { Affected, api, Feature, ApiError, CalendarBody, CalendarEntry, CalendarKind, ResourceCode, Group, GroupPlan, Facility, Me, PlanMode, PlanPreview, PlanSummary, Training, TrainingColor } from './api'
import { defaultNoTraining, filterEntries, KINDS, Period, scopeBody, scopeValue } from './calendar'
import { errText, Live, Run, useAct } from './act'
import { addDays, formatDate, formatDay, mondayOf, seasonEnd, today, weekdayShort } from './dates'
import { abbr, DNAME, RESOURCE_CODES } from './planTable'
import { buildPreview, STATUS, subCells } from './previewTable'
import { trainingSummary } from './rules'
import { tint } from './TrainingCard'
import { opts, Select } from './Select'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { hasFeature } from './club'
import { generateLabel } from './gymnasts'

const CODES = RESOURCE_CODES
const COLORS: [TrainingColor, string][] = [['petrol', 'Petrol'], ['slate', 'Schiefer'], ['plum', 'Pflaume']]
const dayOptions: [string, string][] = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'].map((n, i) => [String(i + 1), n])

// ---- shell: title, tabs by role ----

type Tab = { to: string; label: string; admin: boolean; feature?: Feature; js?: boolean }
const GROUPS: { label: string; tabs: Tab[] }[] = [
  { label: 'Training', tabs: [
    { to: 'trainingsplan', label: 'Trainingsplan', admin: false, feature: 'trainingsplan' },
    { to: 'kalender', label: 'Kalender', admin: false, feature: 'trainingsplan' },
    { to: 'gruppen', label: 'Gruppen', admin: false },
  ] },
  { label: 'Personen', tabs: [
    { to: 'turnerinnen', label: 'Turner:innen', admin: false },
    { to: 'personen', label: 'Personen und Logins', admin: true },
  ] },
  { label: 'Verein', tabs: [
    { to: 'js', label: 'J+S', admin: false, feature: 'attendance', js: true },
    { to: 'entschaedigung', label: 'Entschädigung', admin: true, feature: 'attendance' },
    { to: 'verein', label: 'Verein', admin: true },
    { to: 'elemente', label: 'Elemente-Verwaltung', admin: true, feature: 'elements' },
  ] },
]

export function Admin() {
  const me = useOutletContext<Me>()
  const { pathname } = useLocation()
  const nav = useRef<HTMLElement>(null)
  // phone: the tab row scrolls sideways, keep the active tab visible
  useEffect(() => { nav.current?.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [pathname])
  const isAdmin = me.roles.includes('club_admin')
  const manager = isAdmin || me.roles.includes('head_coach')
  const js = me.roles.includes('js_coach') // a J+S-Coach without an admin role sees the J+S tab only
  if (!manager && !js) return <Navigate to="/" replace />
  const groups = GROUPS.map((g) => ({ label: g.label, tabs: g.tabs.filter((t) => (t.js ? js : manager && (isAdmin || !t.admin)) && (!t.feature || hasFeature(me, t.feature))) })).filter((g) => g.tabs.length)
  const tabs = groups.flatMap((g) => g.tabs)
  const current = pathname.split('/')[2]
  // an admin without the role may open /admin/js: the page says «Nur für J+S-Coaches»
  if (!tabs.length || (current && !tabs.some((t) => t.to === current) && !(current === 'js' && isAdmin))) return <Navigate to={tabs.length ? `/admin/${tabs[0].to}` : '/'} replace />
  return (
    <>
      <h1>Admin</h1>
      <div className="admin-shell">
        <nav ref={nav} className="tabs" aria-label="Admin">
          {groups.map((g) => (
            <div key={g.label} className="tgroup" role="group" aria-label={g.label}>
              <span className="tglabel" aria-hidden="true">{g.label}</span>
              {g.tabs.map((t) => <NavLink key={t.to} to={t.to} className="tab">{t.label}</NavLink>)}
            </div>
          ))}
        </nav>
        <div className="admin-main"><Outlet context={me} /></div>
      </div>
    </>
  )
}

// ---- auto-saving fields ----

function useGuard() {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  /** Runs a save, shows the API refusal inline, refreshes data; resolves to success. */
  const go = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      setErr('')
      return true
    } catch (e) {
      setErr(errText(e))
      return false
    } finally {
      qc.invalidateQueries()
    }
  }
  return { err, go }
}
const Err = ({ err }: { err: string }) => (err ? <small role="alert" className="error">{err}</small> : null)

/** One field that saves on blur (text, number, time) or on select. `bare` hides the label (table cells). */
function Auto({ label, value, save, type = 'text', options, bare }: {
  label: string
  value: string
  save: (v: string) => Promise<unknown>
  type?: 'text' | 'number' | 'time' | 'date'
  options?: [string, string][]
  bare?: boolean
}) {
  const { err, go } = useGuard()
  const [v, setV] = useState(value)
  const [saved, setSaved] = useState(false)
  useEffect(() => setV(value), [value])
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(t)
  }, [saved])
  const commit = async (x: string) => { if (x !== value && (await go(() => save(x)))) setSaved(true) }
  const common = { value: v, 'aria-label': bare ? label : undefined, 'aria-invalid': err ? true : undefined }
  const pick = (x: string) => (setV(x), commit(x))
  const input = options ? (
    options.length <= 3 ? <Segmented label={label} hideLabel={bare} value={v} options={opts(options)} onChange={pick} /> : <Select label={label} hideLabel={bare} value={v} options={opts(options)} onChange={pick} />
  ) : (
    <input {...common} type={type} min={type === 'number' ? 0 : undefined} onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)} />
  )
  const ok = saved && !err ? <small role="status" className="saved">Gespeichert {'\u2713'}</small> : null
  return bare ? <div className="auto">{input}<Err err={err} />{ok}</div> : options ? <div className="stack">{input}<Err err={err} />{ok}</div> : <label>{label}{input}<Err err={err} />{ok}</label>
}

const Table = ({ children, wide, cards }: { children: ReactNode; wide?: boolean; cards?: boolean }) => (
  <div className="scroll"><table className={'plan edit-table' + (wide ? ' wide' : '') + (cards ? ' stack' : '')}>{children}</table></div>
)

// ---- trainings ----

function Colors({ t }: { t: Training }) {
  const { err, go } = useGuard()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const close = () => { setOpen(false); btn.current?.focus() }
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  const id = 'color-' + t.id
  return (
    <div className="colors" ref={root} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close() } }}>
      <span id={id} className="lbl">Farbe</span>
      <button ref={btn} type="button" className="swatch-btn" aria-labelledby={`${id} ${id}-cur`} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="sq" aria-hidden="true" /><span id={id + '-cur'}>{COLORS.find(([k]) => k === t.color)?.[1]}</span>
      </button>
      {open && (
        <ul className="popover" role="listbox" aria-labelledby={id}>
          {COLORS.map(([k, name]) => (
            <li key={k} role="presentation" style={tint(k)}>
              <button type="button" role="option" aria-selected={t.color === k} autoFocus={t.color === k} onClick={async () => { if (t.color === k || (await go(() => api.patchTraining(t.id, { color: k })))) close() }}>
                <span className="sq" aria-hidden="true" />{name}{t.color === k && <span aria-hidden="true"> {'\u2713'}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Err err={err} />
    </div>
  )
}

function RotationCell({ g, plans }: { g: Group; plans: UseQueryResult<GroupPlan[]> }) {
  const { err, go } = useGuard()
  const [open, setOpen] = useState(false)
  const p = plans.data?.find((x) => x.groupId === g.id) ?? { rotation: [] as string[], perSession: 0 }
  const [rot, setRot] = useState(p.rotation)
  const [n, setN] = useState(String(p.perSession))
  const move = (i: number, d: number) => setRot((r) => { const c = [...r]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c })
  const save = async () => {
    if (await go(() => api.setGroupPlan(g.id, { rotation: rot, perSession: Math.min(Number(n) || 0, rot.length) }))) setOpen(false)
  }
  if (plans.isError) return <span role="alert" className="error">Rotation konnte nicht geladen werden.</span>
  if (!plans.data) return <span className="muted">…</span>
  return (
    <div>
      <span className="disc">{p.rotation.map(abbr).join(' ') || '–'}</span>
      <small className="muted block">{p.perSession} pro Training · <button className="link" aria-expanded={open} onClick={() => (setRot(p.rotation), setN(String(p.perSession)), setOpen(!open))}>Ändern</button></small>
      {open && (
        <Sheet modal label={`Geräte-Rotation, ${g.name}`} head={<h2>Geräte-Rotation, {g.name}</h2>} onClose={() => setOpen(false)}>
          <ol className="rot">
            {rot.map((c, i) => (
              <li key={c}>
                <span className="disc">{abbr(c)}</span>
                <button className="link" aria-label={`${abbr(c)} nach vorn`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className="link" aria-label={`${abbr(c)} nach hinten`} disabled={i === rot.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="link" aria-label={`${abbr(c)} entfernen`} onClick={() => setRot(rot.filter((x) => x !== c))}>×</button>
              </li>
            ))}
          </ol>
          <div className="seg">
            {CODES.filter((c) => !rot.includes(c)).map((c) => <button key={c} className="btn" aria-label={`${abbr(c)} hinzufügen`} onClick={() => setRot([...rot, c])}>+ {abbr(c)}</button>)}
          </div>
          <label>Pro Training<input type="number" min={0} max={rot.length} value={n} onChange={(e) => setN(e.target.value)} /></label>
          <button className="btn primary" onClick={save}>Übernehmen</button>
          <Err err={err} />
        </Sheet>
      )}
    </div>
  )
}

function CoachCell({ g, timeId, people }: { g: Group; timeId: string; people: { id: string; name: string }[] }) {
  const { err, go } = useGuard()
  const [open, setOpen] = useState(false)
  const own = g.regularCoaches.filter((r) => r.timeId === timeId)
  const toggle = (id: string, on: boolean) =>
    go(() => api.setRegularCoaches(g.id, [
      ...g.regularCoaches.filter((r) => r.timeId !== timeId || r.person.id !== id).map((r) => ({ timeId: r.timeId, personId: r.person.id })),
      ...(on ? [{ timeId, personId: id }] : []),
    ]))
  return (
    <div>
      <span>{own.map((r) => r.person.name).join(', ') || '–'}</span>
      <small className="muted block"><button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>Ändern</button></small>
      {open && (
        <Sheet modal label={`Stammleitung, ${g.name}`} head={<h2>Stammleitung, {g.name}</h2>} onClose={() => setOpen(false)}>
          {people.map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={own.some((r) => r.person.id === p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />{p.name}</label>
          ))}
          <Err err={err} />
        </Sheet>
      )}
    </div>
  )
}

function TrainingEditor({ t, halls, people, plans, run }: { t: Training; halls: Facility[]; plans: UseQueryResult<GroupPlan[]>; people: { id: string; name: string }[]; run: Run }) {
  const times = [...t.times].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
  const groups = t.groups.filter((g) => !g.archived)
  const hallOptions = (cur: string): [string, string][] => halls.filter((h) => !h.archived || h.id === cur).map((h) => [h.id, h.name])
  const addTime = () => run(() => api.createTime(t.id, { weekday: 1, startTime: '18:00', endTime: '20:00', facilityId: halls.find((h) => !h.archived)?.id ?? '' }))
  return (
    <div className="card training" style={tint(t.color)}>
      <header className="thead edit-head">
        <Auto label="Name des Trainings" value={t.name} save={(name) => api.patchTraining(t.id, { name })} />
        <Colors t={t} />
        <button className="link" onClick={() => run(() => api.patchTraining(t.id, { archived: true }), 'Archiviert.')}>Archivieren</button>
      </header>
      <div className="pad">
        <div className="row"><h4>Trainingszeiten</h4><button className="btn" onClick={addTime}>+ Zeit</button></div>
        <Table>
          <thead><tr><th>Tag</th><th>Von</th><th>Bis</th><th>Halle</th><th><span className="sr">Aktion</span></th></tr></thead>
          <tbody>
            {times.map((x) => (
              <tr key={x.id}>
                <td><Auto bare label="Tag" value={String(x.weekday)} options={dayOptions} save={(v) => api.patchTime(x.id, { weekday: Number(v) })} /></td>
                <td><Auto bare label="Von" type="time" value={x.startTime} save={(v) => api.patchTime(x.id, { startTime: v })} /></td>
                <td><Auto bare label="Bis" type="time" value={x.endTime} save={(v) => api.patchTime(x.id, { endTime: v })} /></td>
                <td>{hallOptions(x.facility.id).length > 1 ? <Auto bare label="Halle" value={x.facility.id} options={hallOptions(x.facility.id)} save={(v) => api.patchTime(x.id, { facilityId: v })} /> : <span className="static">{x.facility.name}</span>}</td>
                <td><button className="link" onClick={() => run(() => api.deleteTime(x.id), 'Entfernt.')}>Entfernen</button></td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="row"><h4>Gruppen</h4><button className="btn" onClick={() => run(() => api.createGroup(t.id, { name: `Gruppe ${groups.length + 1}`, level: '', coachesNeeded: 1 }))}>+ Gruppe</button></div>
        <Table wide>
          <thead>
            <tr>
              <th>Gruppe</th><th>Stufe</th><th>Leitung benötigt</th><th>Geräte-Rotation</th>
              {times.map((x) => <th key={x.id}>Stammleitung {weekdayShort(x.weekday)} {x.startTime}</th>)}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <td><Auto bare label="Gruppe" value={g.name} save={(name) => api.patchGroup(g.id, { name })} /></td>
                <td><Auto bare label="Stufe" value={g.level} save={(level) => api.patchGroup(g.id, { level })} /></td>
                <td><Auto bare label="Leitung benötigt" type="number" value={String(g.coachesNeeded)} save={(v) => api.patchGroup(g.id, { coachesNeeded: Number(v) })} /></td>
                <td><RotationCell key={g.id} g={g} plans={plans} /></td>
                {times.map((x) => <td key={x.id}><CoachCell g={g} timeId={x.id} people={people} /></td>)}
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="muted">Kommt eine dritte Trainingszeit dazu, erscheint hier eine dritte Stammleitungs-Spalte.</p>
      </div>
    </div>
  )
}

function Trainings({ trainings, halls, run }: { trainings: Training[]; halls: Facility[]; run: Run }) {
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const plans = useQuery({ queryKey: ['group-plans'], queryFn: api.groupPlans })
  const coaches = (people.data ?? []).filter((p) => p.roles.includes('coach'))
  const [params] = useSearchParams()
  const [open, setOpen] = useState<string | null>(params.get('training')) // the Gruppen tab links here
  return (
    <section>
      <div className="row"><h2>Trainings</h2><button className="btn" onClick={() => run(async () => setOpen((await api.createTraining({ name: 'Neues Training' })).id))}>+ Training</button></div>
      {trainings.filter((t) => !t.archived).map((t) =>
        open === t.id ? (
          <TrainingEditor key={t.id} t={t} halls={halls} people={coaches} plans={plans} run={run} />
        ) : (
          <button key={t.id} className="card trow" style={tint(t.color)} aria-expanded="false" onClick={() => setOpen(t.id)}>
            <span className="sq" aria-hidden="true" /><strong>{t.name}</strong><span className="muted">{trainingSummary(t)}</span>
          </button>
        ),
      )}
    </section>
  )
}

// ---- halls ----

function Halls({ halls, run }: { halls: Facility[]; run: Run }) {
  return (
    <section>
      <div className="row"><h2>Hallen</h2><button className="btn" onClick={() => run(() => api.createFacility({ name: 'Neue Halle' }))}>+ Halle</button></div>
      <p className="muted">Eine Halle stellt Geräte bereit. Der Plan prüft, dass nie mehr Gruppen gleichzeitig an einem Gerät sind, als die Halle davon hat. Änderungen werden beim Verlassen eines Feldes gespeichert.</p>
      <div className="halls"><Table>
        <thead><tr><th>Halle</th>{CODES.map((c) => <th key={c}><Icon name={APPARATUS_ICON[c]} size={18} /> {abbr(c)}</th>)}</tr></thead>
        <tbody>
          {halls.filter((h) => !h.archived).map((h) => (
            <tr key={h.id}>
              <td><Auto bare label="Halle" value={h.name} save={(name) => api.patchFacility(h.id, { name })} /></td>
              {CODES.map((c) => (
                <td key={c}><Auto bare label={`${h.name}, ${abbr(c)}`} type="number" value={String(h.resources[c])} save={(v) => api.patchFacility(h.id, { resources: { ...h.resources, [c]: Number(v) } })} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table></div>
    </section>
  )
}

// ---- plan generation ----

function Generate({ sig, dname }: { sig: string; dname: Map<string, string> }) {
  const qc = useQueryClient()
  const [from, setFrom] = useState(addDays(mondayOf(today()), 7))
  const [to, setTo] = useState(seasonEnd(today(), addDays(mondayOf(today()), 7)))
  const [params] = useSearchParams()
  const [mode, setMode] = useState<PlanMode>(params.get('modus') === 'rebuild' ? 'rebuild' : 'fill')
  const [pv, setPv] = useState<{ data: PlanPreview; key: string; sig: string; from: string; to: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [allow, setAllow] = useState(false)
  const [done, setDone] = useState<PlanSummary | null>(null)
  const range = { from, to: to < from ? from : to, mode }
  const key = JSON.stringify(range)
  const stale = !!pv && (pv.key !== key || pv.sig !== sig) // inputs or rules changed since the preview
  const table = useMemo(() => (pv ? buildPreview(pv.data, pv.from, pv.to) : null), [pv])

  const load = async () => {
    setBusy(true)
    setNote('')
    try {
      setPv({ data: await api.preview(range), key, sig, from: range.from, to: range.to })
      setAllow(false)
      setErr('')
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const generate = async () => {
    if (!pv) return
    setBusy(true)
    try {
      setDone(await api.generate({ ...range, token: pv.data.token, allowClashes: allow }))
      setPv(null)
      setErr('')
      qc.invalidateQueries()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'preview_stale') {
        await load()
        setNote(errText(e))
      } else setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const clashes = pv?.data.clashes ?? []
  const s = pv?.data.summary
  const ncols = table?.columns.reduce((n, c) => n + c.groups.length, 0) ?? 0
  return (
    <section>
      <h2>Plan generieren</h2>
      <p className="muted">Nichts wird automatisch erzeugt. Die Vorschau zeigt, was sich ändern würde; erst «Plan generieren» schreibt es.</p>
      <div className="row gen-inputs">
        <label>Von<input type="date" value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Bis<input type="date" value={to} min={from} max={addDays(from, 365)} onChange={(e) => setTo(e.target.value)} /></label>
        <fieldset>
          <legend>Modus</legend>
          <label className="check"><input type="radio" name="mode" checked={mode === 'fill'} onChange={() => setMode('fill')} />Nur fehlende Termine ergänzen</label>
          <label className="check"><input type="radio" name="mode" checked={mode === 'rebuild'} onChange={() => setMode('rebuild')} />Bestehende Termine an die Regeln anpassen</label>
        </fieldset>
        {mode === 'rebuild' && <p role="note" className="note">Achtung: Bestehende Termine in diesem Zeitraum werden überschrieben oder entfernt, auch wenn die Regeln sie anders vorsehen. Von Hand geänderte Termine bleiben. Prüfe die Vorschau, bevor du generierst.</p>}
        <div className="row gen-actions">
          <button className="btn" disabled={busy} onClick={load}>{pv ? 'Vorschau aktualisieren' : 'Vorschau'}</button>
          <button className="btn primary" disabled={!pv || stale || busy || (clashes.length > 0 && !allow)} onClick={generate}>{s && !stale ? generateLabel(s.create + s.update) : 'Plan generieren'}</button>
        </div>
      </div>
      {err && <p role="alert" className="error">{err}</p>}
      {note && <p role="status" className="note">{note}</p>}
      {done && (
        <p role="status" className="note">
          Plan erstellt: {done.create} neu, {done.update} überschrieben, {done.remove} entfernt. <Link to="/trainingsplan">Zum Trainingsplan</Link>
        </p>
      )}

      {pv && table && s && (
        <>
          <h3>Vorschau: {formatDate(pv.from)} bis {formatDate(pv.to)}</h3>
          {stale && <p role="status" className="note">Die Vorschau ist veraltet. Aktualisiere sie, bevor du generierst.</p>}
          <div className={stale ? 'stale' : ''}>
            <p className="legend-row">
              <span className="st-create">+ Neu ({s.create})</span>
              <span className="st-update">≠ Wird überschrieben ({s.update})</span>
              <span>= Bleibt ({s.unchanged})</span>
              <span className="st-kept">Von Hand geändert, bleibt ({s.kept})</span>
              {s.remove > 0 && <span className="st-remove">− Entfällt ({s.remove})</span>}
              <span className="muted">– Kein Training ({pv.data.skipped.length})</span>
            </p>
            <div className="scroll">
              <table className="plan preview">
                <thead>
                  <tr>
                    <th rowSpan={2} scope="col">Datum</th>
                    {table.columns.map((c) => (
                      <th key={c.name} colSpan={c.groups.length} scope="colgroup" className="thead" style={tint(c.color)}><span className="sq" aria-hidden="true" />{c.name}</th>
                    ))}
                    <th rowSpan={2} scope="col">Kalender</th>
                  </tr>
                  <tr>{table.columns.flatMap((c) => c.groups.map((g) => <th key={g.key} scope="col">{g.name}</th>))}</tr>
                </thead>
                <tbody>
                  {table.rows.map((r) => (
                    <tr key={r.date}>
                      <th scope="row">{formatDay(r.date)}</th>
                      {r.closed ? (
                        <td colSpan={ncols} className="none">–</td>
                      ) : (
                        table.columns.flatMap((c) => c.groups.map((g) => {
                          const cell = r.cells.get(g.key)
                          if (!cell) return <td key={g.key} className="none">–</td>
                          return (
                            <td key={g.key} className={'st-' + cell.action}>
                              <div className="subs">
                                {subCells(cell).map((x, i) => (
                                  <span key={i}>
                                    {x.old && <s className="muted">{abbr(x.old)}</s>}{x.old && x.text && ' '}
                                    {x.text && (x.old ? <strong>{abbr(x.text)}</strong> : abbr(x.text))}
                                  </span>
                                ))}
                              </div>
                              <small className="status">{STATUS[cell.action]}</small>
                            </td>
                          )
                        }))
                      )}
                      <td>{r.labels.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {clashes.length > 0 && (
              <div className="clash" role="alert">
                <strong>{clashes.length} {clashes.length === 1 ? 'Gerätekonflikt' : 'Gerätekonflikte'}</strong>
                <ul>
                  {clashes.map((c, i) => (
                    <li key={i}>{formatDate(c.date).slice(0, 6)} · {c.facility.name} · {c.from}–{c.to} · {dname.get(c.resource) ?? abbr(c.resource)}: {c.groups.map((g) => g.group).join(' und ')}, die Halle hat nur {c.capacity}</li>
                  ))}
                </ul>
                <p>Rotation oder Hallen-Geräte anpassen, oder trotzdem generieren.</p>
                <label className="check"><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />Konflikte in Kauf nehmen</label>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function AdminPlan() {
  const { msg, run } = useAct()
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const halls = useQuery({ queryKey: ['halls'], queryFn: api.facilities })
  const dname = DNAME
  if (trainings.isError || halls.isError) return <p role="alert" className="error">Die Regeln konnten nicht geladen werden.</p>
  if (!trainings.data || !halls.data) return null
  return (
    <>
      <Trainings trainings={trainings.data} halls={halls.data} run={run} />
      <Halls halls={halls.data} run={run} />
      <Generate sig={JSON.stringify([trainings.data, halls.data])} dname={dname} />
      <ApparatusLegend />
      <Live msg={msg} />
    </>
  )
}

// ---- calendar ----

const PERIODS: [Period, string][] = [['upcoming', 'Ab heute'], ['past', 'Vergangene'], ['all', 'Alle']]

export function AdminCalendar() {
  const { msg, run } = useAct()
  const [period, setPeriod] = useState<Period>('upcoming')
  const [kind, setKind] = useState<CalendarKind | ''>('')
  const entries = useQuery({ queryKey: ['calendar'], queryFn: api.calendar })
  const affected = useQuery({ queryKey: ['calendar-affected'], queryFn: api.affected })
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const halls = useQuery({ queryKey: ['halls'], queryFn: api.facilities })
  if (entries.isError || trainings.isError || halls.isError) return <p role="alert" className="error">Der Kalender konnte nicht geladen werden.</p>
  if (!entries.data || !trainings.data || !halls.data) return null
  const scopes: [string, string][] = [
    ['all', 'Alle Trainings'],
    ...trainings.data.filter((t) => !t.archived).map((t): [string, string] => ['t:' + t.id, 'Training: ' + t.name]),
    ...halls.data.filter((h) => !h.archived).map((h): [string, string] => ['h:' + h.id, 'Halle: ' + h.name]),
  ]
  const scopesFor = (e: CalendarEntry) => (scopes.some(([k]) => k === scopeValue(e)) ? scopes : [...scopes, [scopeValue(e), 'Archiviert'] as [string, string]])
  const rows = filterEntries(entries.data, period, kind, today())
  const list: Affected[] = affected.data ?? []
  const refresh = () => affected.refetch()
  // every PATCH states the scope, so an unchanged field resends the current one
  const patch = (e: CalendarEntry, body: CalendarBody) => api.patchCalendar(e.id, { trainingId: e.trainingId, facilityId: e.facilityId, ...body }).finally(refresh)
  return (
    <section>
      <div className="row"><h2>Kalendereinträge</h2><button className="btn" onClick={() => run(() => api.createCalendar({ from: today(), to: today(), label: 'Neuer Eintrag', kind: 'event', noTraining: false }).finally(refresh))}>+ Eintrag</button></div>
      <p className="muted">Ferien, Feiertage, Hallensperrungen und Anlässe. «Kein Training» lässt die betroffenen Termine beim Generieren aus; «Nur Hinweis» zeigt den Eintrag im Trainingsplan, das Training findet statt.</p>
      <div className="filters">
        <Segmented label="Zeitraum" value={period} onChange={(v) => setPeriod(v as Period)} options={opts(PERIODS)} />
        <Select label="Art" value={kind} onChange={(v) => setKind(v as CalendarKind | '')} options={[{ value: '', label: 'Alle Arten' }, ...opts(KINDS)]} />
      </div>
      <div className="cal-entries"><Table wide cards>
        <thead><tr><th>Bezeichnung</th><th>Art</th><th>Von</th><th>Bis</th><th>Gilt für</th><th>Wirkung</th><th><span className="sr">Aktion</span></th></tr></thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id}>
              <td><Auto bare label="Bezeichnung" value={e.label} save={(label) => patch(e, { label })} /></td>
              <td><Auto bare label="Art" value={e.kind} options={KINDS} save={(v) => patch(e, { kind: v as CalendarKind, ...(defaultNoTraining(v as CalendarKind) ? { noTraining: true } : {}) })} /></td>
              <td><Auto bare label="Von" type="date" value={e.from} save={(from) => patch(e, { from })} /></td>
              <td><Auto bare label="Bis" type="date" value={e.to} save={(to) => patch(e, { to })} /></td>
              <td><Auto bare label="Gilt für" value={scopeValue(e)} options={scopesFor(e)} save={(v) => patch(e, scopeBody(v))} /></td>
              <td><Auto bare label="Wirkung" value={e.noTraining ? 'no' : 'note'} options={[['no', 'Kein Training'], ['note', 'Nur Hinweis']]} save={(v) => patch(e, { noTraining: v === 'no' })} /></td>
              <td><button className="link" onClick={() => run(() => api.deleteCalendar(e.id).finally(refresh), 'Entfernt.')}>Entfernen</button></td>
            </tr>
          ))}
        </tbody>
      </Table></div>
      {rows.length === 0 && <p className="muted">Keine Einträge.</p>}
      {list.length > 0 && (
        <div className="card pad">
          <h3>Auswirkung auf den Plan</h3>
          <p className="muted">Der Kalender ändert bestehende Termine nie. Diese geplanten Termine liegen in einem Eintrag mit «Kein Training»:</p>
          <ul>{list.map((a) => <li key={a.date + a.training.id + a.entry.id}>{formatDay(a.date)} · {a.training.name} · {a.entry.label}</li>)}</ul>
          <Link className="btn" to="/admin/trainingsplan?modus=rebuild">Zur Vorschau</Link>
        </div>
      )}
      <Live msg={msg} />
    </section>
  )
}
