import { ReactNode, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query'
import { Affected, api, Day, Feature, ApiError, CalendarBody, CalendarEntry, CalendarKind, ResourceCode, Group, GroupPlan, Facility, Me, PlanMode, PlanPreview, PlanSummary, Recurrence, RegularRule, Training, TrainingTime } from './api'
import { defaultNoTraining, filterEntries, KINDS, Period, scopeBody, scopeValue } from './calendar'
import { errText, Frozen, Live, queued, queueSave, Run, useAct } from './act'
import { Fade } from './Fade'
import { SUPPORT_PK } from './crypto/keys'
import { keyState } from './crypto/store'
import { addDays, formatDate, formatDay, mondayOf, seasonEnd, today, weekdayShort } from './dates'
import { abbr, DNAME, hallSummary, lastHeld, nextClashes, nextSet, previewOccurrences, RESOURCE_CODES } from './planTable'
import { buildPreview, STATUS, subCells } from './previewTable'
import { nextDates, rhythmLabel, rhythmSummary, ruleError, trainingSummary } from './rules'
import { neighbourId, selectedTraining, tabTarget } from './trainingTabs'
import { opts, Select } from './Select'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { Gdot } from './Gdot'
import { contrastRatio, GROUP_KEYS, groupColor } from './groupColor'
import { hasFeature } from './club'
import { hasAppTest, useAppLinks } from './AppTest'
import { ownKeys } from './apiScopes'
import { generateLabel } from './gymnasts'
import { WithHelp } from './Help'

const CODES = RESOURCE_CODES
/** Shows an apparatus code (Gerät) with its full name as a tooltip. */
const Abbr = ({ c }: { c: string }) => <abbr title={DNAME.get(c as ResourceCode) ?? c}>{abbr(c as ResourceCode)}</abbr>
const dayOptions: [string, string][] = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'].map((n, i) => [String(i + 1), n])

// The shell of «Optionen»: one's own account tabs for everyone, and below them the admin tabs, which depend on the role.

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
    { to: 'schluessel', label: 'Schlüssel', admin: true },
    { to: 'support', label: 'Supportzugriff', admin: true },
    { to: 'elemente', label: 'Elemente-Verwaltung', admin: true, feature: 'elements' },
  ] },
]

export function Admin() {
  const me = useOutletContext<Me>()
  const { pathname } = useLocation()
  const nav = useRef<HTMLElement>(null)
  const appLinks = useAppLinks()
  // On a phone the tab row scrolls sideways, so the active tab is kept in view.
  useEffect(() => { nav.current?.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [pathname])
  const isAdmin = me.roles.includes('club_admin')
  const manager = isAdmin || me.roles.includes('head_coach')
  const js = me.roles.includes('js_coach') // A J+S coach (Jugend und Sport) without an admin role sees only the J+S tab.
  const groups = GROUPS.map((g) => ({ label: g.label, tabs: g.tabs.filter((t) => (t.js ? js : manager && (isAdmin || !t.admin)) && (!t.feature || hasFeature(me, t.feature)) && !(t.to === 'schluessel' && keyState().support) && !(t.to === 'support' && !SUPPORT_PK)) })).filter((g) => g.tabs.length)
  const tabs = groups.flatMap((g) => g.tabs)
  const [, section, current] = pathname.split('/')
  // An admin without the role may still open /admin/js, which then shows «Nur für J+S-Coaches» (only for J+S coaches).
  if (section === 'admin' && (!tabs.length || (current && !tabs.some((t) => t.to === current) && !(current === 'js' && isAdmin)))) return <Navigate to={tabs.length ? `/admin/${tabs[0].to}` : '/optionen'} replace />
  return (
    <>
      <h1>Optionen</h1>
      <div className="admin-shell">
        <nav ref={nav} className="tabs" aria-label="Optionen">
          <div className="tgroup" role="group" aria-label="Mein Konto">
            <span className="tglabel" aria-hidden="true">Mein Konto</span>
            <NavLink to="/optionen" end className="tab">Allgemein</NavLink>
            {hasAppTest(appLinks.data) && !keyState().support && <NavLink to="/optionen/app" className="tab">App</NavLink>}
            {hasFeature(me, 'trainingsplan') && !keyState().support && <NavLink to="/benachrichtigungen" className="tab">Benachrichtigungen</NavLink>}
            {ownKeys(me) && <NavLink to="/optionen/api-schluessel" className="tab">API-Schlüssel</NavLink>}
          </div>
          {groups.length > 0 && <h2 className="tsection">Admin</h2>}
          {groups.map((g) => (
            <div key={g.label} className="tgroup" role="group" aria-label={g.label}>
              <span className="tglabel" aria-hidden="true">{g.label}</span>
              {g.tabs.map((t) => <NavLink key={t.to} to={`/admin/${t.to}`} className="tab">{t.label}</NavLink>)}
            </div>
          ))}
        </nav>
        <div className="admin-main"><Outlet context={me} /></div>
      </div>
    </>
  )
}

// Fields that save as the user edits them.

function useGuard() {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  /** Runs a save, shows an API refusal inline and refreshes the data. Resolves to true on success. */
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
function Auto({ label, value, current = () => value, save, type = 'text', options, bare }: {
  label: string
  value: string
  /** The value to compare an entry with, where saves can still be on their way. */
  current?: () => string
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
  const commit = async (x: string) => {
    if (type !== 'text' && !x.trim()) return setV(current()) // A cleared number must not save 0, a cleared date or time not ''.
    if (x !== current() && (await go(() => save(x)))) setSaved(true)
  }
  const common = { value: v, 'aria-label': bare ? label : undefined, 'aria-invalid': err ? true : undefined }
  const pick = (x: string) => (setV(x), commit(x))
  const input = options ? (
    <Frozen>{options.length <= 3 ? <Segmented label={label} hideLabel={bare} value={v} options={opts(options)} onChange={pick} /> : <Select label={label} hideLabel={bare} value={v} options={opts(options)} onChange={pick} />}</Frozen>
  ) : (
    <input disabled={!!keyState().support} {...common} type={type} min={type === 'number' ? 0 : undefined} onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)} />
  )
  const ok = saved && !err ? <small role="status" className="saved">Gespeichert {'\u2713'}</small> : null
  return bare ? <div className="auto">{input}<Err err={err} />{ok}</div> : options ? <div className="stack">{input}<Err err={err} />{ok}</div> : <label>{label}{input}<Err err={err} />{ok}</label>
}

const Table = ({ children, wide, cards }: { children: ReactNode; wide?: boolean; cards?: boolean }) => (
  <div className="scroll" tabIndex={0}><table className={'plan edit-table' + (wide ? ' wide' : '') + (cards ? ' stack' : '')}>{children}</table></div>
)

// Edits the trainings.

function RotationCell({ g, times, plans, last }: { g: Group; times: Training['times']; plans: UseQueryResult<GroupPlan[]>; last?: string[] }) {
  const { err, go } = useGuard()
  const [open, setOpen] = useState(false)
  const p = plans.data?.find((x) => x.groupId === g.id) ?? { rotation: [] as string[], perSession: 0 }
  const [rot, setRot] = useState(p.rotation)
  const [n, setN] = useState(p.perSession)
  const move = (i: number, d: number) => setRot((r) => { const c = [...r]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c })
  const nextCodes = nextSet(p.rotation, p.perSession, last)
  const per = rot.length ? Math.min(Math.max(n, 1), rot.length) : 0 // Between 1 and the rotation length, and 0 only for an empty rotation.
  const nextEdit = nextSet(rot, per, last)
  const name = (c: string) => DNAME.get(c as ResourceCode) ?? c
  const save = async () => {
    if (await go(() => api.setGroupPlan(g.id, { rotation: rot, perSession: per }))) setOpen(false)
  }
  if (plans.isError) return <span role="alert" className="error">Rotation konnte nicht geladen werden.</span>
  if (!plans.data) return <span className="muted">…</span>
  return (
    <div>
      <button disabled={!!keyState().support} className="rotbtn" aria-haspopup="dialog" aria-label={`Geräte-Rotation von ${g.name}: ${p.rotation.map((c) => DNAME.get(c as ResourceCode) ?? c).join(', ') || 'leer'}, ${p.perSession} pro Training${p.perSession > 0 && p.rotation.length ? `, nächstes: ${nextCodes.map((c) => DNAME.get(c as ResourceCode) ?? c).join(', ')}` : ''}, ändern`} onClick={() => (setRot(p.rotation), setN(p.perSession), setOpen(true))}>
        <span className="strip" aria-hidden="true">
          {p.rotation.length ? p.rotation.map((c, i) => <span key={c} title={DNAME.get(c as ResourceCode) ?? c} className={nextCodes.includes(c) ? 'on' : ''}>{abbr(c as ResourceCode)}</span>) : '–'}
        </span>
        <small className="muted" aria-hidden="true">{p.perSession} pro Training{p.perSession > 0 && p.rotation.length > 0 && ` · nächstes: ${nextCodes.map((c) => abbr(c as ResourceCode)).join(' ')}`}</small>
      </button>
      {open && (
        <Sheet modal label={`Geräte-Rotation, ${g.name}`} head={<><WithHelp id="rotation"><h2>Geräte-Rotation, {g.name}</h2></WithHelp><p className="muted">Reihenfolge, in der die Gruppe die Geräte durchläuft.</p></>} onClose={() => setOpen(false)}>
          <ol className="rot">
            {rot.map((c, i) => (
              <li key={c} className={nextEdit.includes(c) ? 'next' : ''}>
                <span className="idx">{i + 1}</span>
                <span className="code" title={name(c)}>{abbr(c as ResourceCode)}</span>
                <span className="rname">{name(c)}{nextEdit.includes(c) && <small className="muted"> · nächstes Training</small>}</span>
                <button className="ib" aria-label={`${name(c)} nach oben`} disabled={i === 0} onClick={() => move(i, -1)}>{'\u2191'}</button>
                <button className="ib" aria-label={`${name(c)} nach unten`} disabled={i === rot.length - 1} onClick={() => move(i, 1)}>{'\u2193'}</button>
                <button className="ib rm" aria-label={`${name(c)} entfernen`} onClick={() => setRot(rot.filter((x) => x !== c))}>{'\u2715'}</button>
              </li>
            ))}
          </ol>
          {CODES.filter((c) => !rot.includes(c)).map((c) => <button key={c} className="addrot" onClick={() => setRot([...rot, c])}>+ {name(c)} ({abbr(c)}) hinzufügen</button>)}
          <div className="row perrow">
            <strong>Geräte pro Training</strong>
            <div className="stepper" role="group" aria-label="Geräte pro Training">
              <button aria-label="Weniger Geräte" aria-disabled={per <= 1} onClick={() => per > 1 && setN(per - 1)}>{'\u2212'}</button>
              <output aria-live="polite">{per}</output>
              <button aria-label="Mehr Geräte" aria-disabled={per >= rot.length} onClick={() => per < rot.length && setN(per + 1)}>+</button>
            </div>
          </div>
          <div className="gprev rprev">
            <strong>Vorschau ab dem letzten gehaltenen Training</strong>
            {previewOccurrences(times, rot, per, today(), last).map((o, k) => <div key={k}><span className="muted">{formatDay(o.date)} {o.startTime}</span><span className="disc">{o.codes.map((c) => <Abbr key={c} c={c} />).reduce<ReactNode[]>((r, x) => (r.length ? [...r, ' ', x] : [x]), [])}</span></div>)}
          </div>
          <div className="row"><button className="btn" onClick={() => setOpen(false)}>Abbrechen</button><button className="btn primary" onClick={save}>Rotation speichern</button></div>
          <Err err={err} />
        </Sheet>
      )}
    </div>
  )
}

/** The rhythm of one ticked regular coach (ADR 0029). A rule the server would refuse stays in the fields with its reason and is not sent. */
function Rhythm({ rule, weekday, save }: { rule: Recurrence; weekday: number; save: (r: Recurrence) => void }) {
  const [draft, setDraft] = useState<Recurrence | null>(null)
  const r = draft ?? rule
  const every = r.everyWeeks ?? 1
  const error = ruleError(r)
  const change = (patch: Recurrence) => {
    const next = { everyWeeks: every, startsOn: r.startsOn ?? null, endsOn: r.endsOn ?? null, ...patch }
    setDraft(ruleError(next) ? next : null)
    if (!ruleError(next)) save(next)
  }
  const nextTime = () => nextDates({}, weekday, today(), 1)[0]
  // A date field reports years like 0002 while the year is still being typed: the field keeps them, nothing is sent.
  const date = (v: string, key: 'startsOn' | 'endsOn') => (v && v < '2000' ? setDraft({ ...r, [key]: v }) : change({ [key]: v || null }))
  const weeks = (n: number) => n >= 1 && n <= 52 && change({ everyWeeks: n, ...(n > 1 && !r.startsOn && { startsOn: nextTime() }) })
  const next = error ? [] : nextDates(r, weekday, today())
  return (
    <Frozen><div className="stack rhythm">
      <div className="row start">
        <span>Alle</span>
        <div className="stepper" role="group" aria-label="Rhythmus in Wochen">
          <button type="button" aria-label="Weniger Wochen" aria-disabled={every <= 1} onClick={() => weeks(every - 1)}>{'\u2212'}</button>
          <output aria-live="polite">{every}</output>
          <button type="button" aria-label="Mehr Wochen" aria-disabled={every >= 52} onClick={() => weeks(every + 1)}>+</button>
        </div>
        <span>{every === 1 ? 'Woche' : 'Wochen'}</span>
      </div>
      <label>Ab<input type="date" value={r.startsOn ?? ''} aria-invalid={!!error || undefined} onChange={(e) => date(e.target.value, 'startsOn')} /></label>
      <Segmented label="Bis" value={r.endsOn == null ? 'never' : 'date'} options={[{ value: 'never', label: 'ohne Ende' }, { value: 'date', label: 'Datum' }]}
        onChange={(v) => change({ endsOn: v === 'never' ? null : seasonEnd(today(), r.startsOn ?? today()) })} />
      {r.endsOn != null && <label><input type="date" aria-label="Bis, Datum" value={r.endsOn} aria-invalid={!!error || undefined} onChange={(e) => e.target.value && date(e.target.value, 'endsOn')} /></label>}
      {error ? <small role="alert" className="error">{error}</small> : <p role="status">Nächste Einsätze: {next.map((d) => `${weekdayShort(weekday)} ${formatDate(d).slice(0, 6)}`).join(', ') || 'keine'}</p>}
      <small className="muted">Gezählt werden Kalenderwochen ab dem Startdatum. Ferien verschieben den Rhythmus nicht.</small>
    </div></Frozen>
  )
}

function CoachCell({ g, time, people }: { g: Group; time: TrainingTime; people: { id: string; name: string }[] }) {
  const { err, go } = useGuard()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const qc = useQueryClient()
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const timeId = time.id
  const own = g.regularCoaches.filter((r) => r.timeId === timeId)
  const key = 'coaches:' + g.id // The server replaces the whole list of the group, over all training times.
  const all: RegularRule[] = g.regularCoaches.map((r) => ({ timeId: r.timeId, personId: r.person.id, everyWeeks: r.everyWeeks ?? 1, startsOn: r.startsOn ?? null, endsOn: r.endsOn ?? null }))
  const ticked = queued(key, all).filter((r) => r.timeId === timeId)
  const write = (change: (list: RegularRule[]) => RegularRule[]) =>
    go(() => {
      const saving = queueSave(key, all, change, async (list) => {
        await api.setRegularCoaches(g.id, list)
        await qc.invalidateQueries()
      })
      redraw()
      return saving.finally(redraw) // A refused save takes its change back.
    })
  const mine = (r: RegularRule, id: string) => r.timeId === timeId && r.personId === id
  const toggle = (id: string, on: boolean) => write((list) => [...list.filter((r) => !mine(r, id)), ...(on ? [{ timeId, personId: id, everyWeeks: 1, startsOn: null, endsOn: null }] : [])])
  const summary = rhythmSummary(own.map((r) => ({ ...r, name: r.person.name })))
  const names = own.map((r) => r.person.name).join(', ')
  return (
    <div>
      <button disabled={!!keyState().support} className="coachbtn" aria-haspopup="dialog" aria-label={`Stammleitung von ${g.name}: ${names || 'keine'}${summary ? `, ${summary}` : ''}, ändern`} onClick={() => (setEditing(null), setOpen(true))}>
        {own.length > 0 && <span className="ava" aria-hidden="true">{own[0].person.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>}
        <span className="who"><span className="cn block">{names || '–'}</span>{summary && <small className="muted block">{summary}</small>}</span><span className="muted" aria-hidden="true">{'\u25be'}</span>
      </button>
      {open && (
        <Sheet modal label={`Stammleitung, ${g.name}`} head={<><WithHelp id="stammleitung"><h2>Stammleitung, {g.name}</h2></WithHelp><p className="muted">{dayOptions[time.weekday - 1][1]} {time.startTime}–{time.endTime}. Änderungen speichern sofort.</p></>} onClose={() => setOpen(false)}>
          {people.map((p) => {
            const rule = ticked.find((r) => r.personId === p.id)
            return (
              <div key={p.id}>
                <div className="row">
                  <label className="check"><input type="checkbox" checked={!!rule} onChange={(e) => toggle(p.id, e.target.checked)} />{p.name}</label>
                  {rule && <button type="button" className="link" aria-expanded={editing === p.id} aria-label={`Rhythmus von ${p.name}: ${rhythmLabel(rule)}, ändern`} onClick={() => setEditing(editing === p.id ? null : p.id)}>{rhythmLabel(rule)}</button>}
                </div>
                {rule && editing === p.id && <Rhythm rule={rule} weekday={time.weekday} save={(next) => write((list) => list.map((r) => (mine(r, p.id) ? { ...r, ...next } : r)))} />}
              </div>
            )
          })}
          <Err err={err} />
        </Sheet>
      )}
    </div>
  )
}

const HEX = /^#[0-9a-f]{6}$/
const CUSTOM_ID = 'custom'

/** The colour swatch in the table. The picker renders outside the table, because a sticky cell would trap its stacking context. */
function Swatch({ g, open, onOpen }: { g: Group; open: boolean; onOpen: (el: HTMLElement) => void }) {
  const dot = groupColor(g.color)
  const name = g.color?.startsWith('#') ? 'Eigene' : GROUP_KEYS.find(([k]) => k === g.color)?.[1] ?? 'keine'
  return (
    <button disabled={!!keyState().support} className="swatch" aria-haspopup="dialog" aria-expanded={open} aria-label={`Farbe von ${g.name}: ${name}, ändern`} onClick={(e) => onOpen(e.currentTarget)}>
      <span className={dot ? '' : 'none'} style={dot ? { background: dot } : undefined}>{dot ? '' : '+'}</span>
    </button>
  )
}

/** The colour of a group (docs/adr/0017-group-colour.md): none, one of four named colours, or a free colour. Nothing is saved until «Übernehmen» (apply). The name under each field carries the meaning. */
function ColorSheet({ g, siblings, anchor, run, onClose }: { g: Group; siblings: Group[]; anchor: HTMLElement; run: Run; onClose: () => void }) {
  const free = g.color?.startsWith('#') ? g.color : null
  const [pick, setPick] = useState<string>(free ? CUSTOM_ID : g.color ?? 'none') // 'none', a colour key, or CUSTOM_ID for a free colour.
  const [hex, setHex] = useState(free ?? '#808080')
  const valid = pick !== CUSTOM_ID || HEX.test(hex)
  const value = pick === 'none' ? null : pick === CUSTOM_ID ? hex : pick
  const ratio = HEX.test(hex) ? contrastRatio(hex, '#ffffff') : 0
  const swatches: [string, string, string | null][] = [['none', 'Keine', null], ...GROUP_KEYS.map(([k, l]): [string, string, string | null] => [k, l, k]), [CUSTOM_ID, 'Eigene …', null]]
  const save = () => { onClose(); if (value !== g.color) run(() => api.patchGroup(g.id, { color: value })) }
  return (
    <Sheet modal anchor={anchor} label={`Farbe für ${g.name}`} head={<div className="ptitle"><h2>Farbe für {g.name}</h2><span className="muted">{pick === CUSTOM_ID ? 'Eigene Farbe' : swatches.find(([k]) => k === pick)?.[1]}</span></div>} onClose={onClose}>
      <div className="swgrid">
        {swatches.map(([k, label, key]) => {
          const on = pick === k
          const also = key ? siblings.filter((o) => o.id !== g.id && o.color === key).map((o) => o.name).join(', ') : ''
          return (
            <div key={k}>
              <button className={'sw' + (k === 'none' ? ' none' : k === CUSTOM_ID ? ' multi' : '')} style={key ? { background: groupColor(key)! } : undefined} aria-pressed={on} aria-label={label + (also ? `, auch ${also}` : '')} data-autofocus={on || undefined} onClick={() => setPick(k)}>{on ? '\u2713' : k === 'none' ? '\u2205' : ''}</button>
              <span className={on ? 'on' : ''}>{label}</span>
              <small className="muted">{also && `auch ${also}`}</small>
            </div>
          )
        })}
      </div>
      {pick === CUSTOM_ID && (
        <div className="hexrow">
          <label>Eigene Farbe (Hex)<input value={hex} aria-invalid={!valid || undefined} spellCheck={false} onChange={(e) => setHex(e.target.value.trim().toLowerCase())} /></label>
          <input type="color" aria-label="Farbwähler" value={HEX.test(hex) ? hex : '#000000'} onChange={(e) => setHex(e.target.value)} />
          <small className={valid && ratio >= 4.5 ? 'ok' : 'warn'} role="status">
            {!valid ? 'Bitte als #rrggbb eingeben.' : ratio >= 4.5 ? `\u2713 Gut lesbar (${ratio.toFixed(1)}:1)` : `\u26a0 Zu hell: weisse Schrift kaum lesbar (${ratio.toFixed(1)}:1)`}
          </small>
        </div>
      )}
      <div className="gprev"><span className="muted">Vorschau</span><span className="chip"><Gdot color={valid ? value : null} />{g.name}</span></div>
      <div className="row"><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={!valid} onClick={save}>Übernehmen</button></div>
    </Sheet>
  )
}

/** The number of coaches a group needs, changed with − and +, never below 0. Every tap saves. */
function Stepper({ g, run }: { g: Group; run: Run }) {
  const [want, setWant] = useState<number | null>(null) // Each tap sends the shown value ±1, so the buttons wait until the target is shown or the request failed. aria-disabled keeps the focus.
  const busy = want !== null
  useEffect(() => { if (want === g.coachesNeeded) setWant(null) }, [want, g.coachesNeeded])
  const set = (n: number) => {
    if (busy || n < 0) return
    setWant(n)
    run(async () => { try { await api.patchGroup(g.id, { coachesNeeded: n }) } catch (e) { setWant(null); throw e } })
  }
  return (
    <div className="stepper" role="group" aria-label={`Leitung benötigt, ${g.name}`}>
      <button disabled={!!keyState().support} aria-label={`Leitung weniger, ${g.name}`} aria-disabled={busy || g.coachesNeeded <= 0} onClick={() => set(g.coachesNeeded - 1)}>{'\u2212'}</button>
      <output aria-live="polite">{g.coachesNeeded}</output>
      <button disabled={!!keyState().support} aria-label={`Leitung mehr, ${g.name}`} aria-disabled={busy} onClick={() => set(g.coachesNeeded + 1)}>+</button>
    </div>
  )
}

/** The actions menu of a row. It is fixed so the table's scroll box cannot clip it. */
function RowMenu({ g, run, onArchive }: { g: Group; run: Run; onArchive: (req: () => Promise<unknown>) => Promise<unknown> }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const close = () => (setAt(null), btn.current?.focus())
  useEffect(() => {
    if (!at) return
    const off = () => setAt(null)
    window.addEventListener('scroll', off, true)
    window.addEventListener('resize', off)
    return () => (window.removeEventListener('scroll', off, true), window.removeEventListener('resize', off))
  }, [at])
  return (
    <>
      <button data-write ref={btn} id={`gmenu-${g.id}`} className="more-btn" aria-haspopup="menu" aria-expanded={!!at} aria-label={`Weitere Aktionen für ${g.name}`} onClick={() => { const r = btn.current!.getBoundingClientRect(); setAt(at ? null : { top: r.bottom, right: window.innerWidth - r.right }) }}>{'\u22ef'}</button>
      {at && (
        <>
          <div className="dim clear" onClick={() => setAt(null)} aria-hidden="true" />
          <div role="menu" className="rowmenu" style={at} onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || setAt(null)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())}>
            <button role="menuitem" autoFocus className="link" onClick={() => confirm(`${g.name} archivieren? Die Gruppe wird nicht gelöscht, aber beim Generieren nicht mehr berücksichtigt.`) ? (setAt(null), run(() => onArchive(() => api.patchGroup(g.id, { archived: true })), `${g.name} archiviert.`)) : close()}>Archivieren</button>
          </div>
        </>
      )}
    </>
  )
}

function TrainingEditor({ t, halls, people, plans, days, planFailed, run }: { t: Training; days: Day[]; planFailed: boolean; halls: Facility[]; plans: UseQueryResult<GroupPlan[]>; people: { id: string; name: string }[]; run: Run }) {
  const times = [...t.times].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
  const groups = t.groups.filter((g) => !g.archived)
  const held = useMemo(() => lastHeld(days, today()), [days])
  const clashes = nextClashes(days, today(), t.id, t.name)
  const hallOptions = (cur: string): [string, string][] => halls.filter((h) => !h.archived || h.id === cur).map((h) => [h.id, h.name])
  const addTime = () => run(() => api.createTime(t.id, { weekday: 1, startTime: '18:00', endTime: '20:00', facilityId: halls.find((h) => !h.archived)?.id ?? '' }))
  const [editing, setEditing] = useState<string | null>(null)
  // Archiving unmounts the row and its focus, so focus moves to the next row's menu button, else the previous one, else the heading.
  const lost = useRef<{ gone: string; to: string | null } | null>(null)
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const l = lost.current
    if (!l || groups.some((y) => y.id === l.gone)) return
    lost.current = null
    if (document.activeElement === document.body) (l.to ? document.getElementById(`gmenu-${l.to}`) : head.current)?.focus()
  }, [groups])
  const [colorOf, setColorOf] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  const cg = groups.find((y) => y.id === colorOf?.id)
  const x = times.find((y) => y.id === editing)
  return (
    <>
    <div className="card training">
      <header className="thead edit-head">
        <Auto label="Name des Trainings" value={t.name} save={(name) => api.patchTraining(t.id, { name })} />
        <button data-write className="link" onClick={() => confirm(`${t.name} archivieren? Das Training verschwindet mit seinen Gruppen aus dem Plan-Editor. Unter «Archivierte Trainings» kannst du es wiederherstellen.`) && run(() => api.patchTraining(t.id, { archived: true }), 'Archiviert.')}>Training archivieren</button>
      </header>
      <div className="pad">
        <h4>Trainingszeiten</h4>
        <ul className="times">
          {times.map((y) => (
            <li key={y.id} className="chip">
              <strong>{dayOptions[y.weekday - 1][1]}</strong><span>{y.startTime}–{y.endTime}</span><span className="muted">{y.facility.name}</span>
              <button data-write className="link" aria-label={`${dayOptions[y.weekday - 1][1]} ${y.startTime} bearbeiten`} onClick={() => setEditing(y.id)}>Bearbeiten</button>
            </li>
          ))}
          <li><button data-write className="chip add" onClick={addTime}>+ Zeit</button></li>
        </ul>
        {x && (
          <Sheet modal label="Trainingszeit" head={<h2>Trainingszeit</h2>} onClose={() => setEditing(null)}>
            <Auto label="Tag" value={String(x.weekday)} options={dayOptions} save={(v) => api.patchTime(x.id, { weekday: Number(v) })} />
            <Auto label="Von" type="time" value={x.startTime} save={(v) => api.patchTime(x.id, { startTime: v })} />
            <Auto label="Bis" type="time" value={x.endTime} save={(v) => api.patchTime(x.id, { endTime: v })} />
            {hallOptions(x.facility.id).length > 1 ? <Auto label="Halle" value={x.facility.id} options={hallOptions(x.facility.id)} save={(v) => api.patchTime(x.id, { facilityId: v })} /> : <p>Halle: {x.facility.name}</p>}
            <button data-write className="btn" onClick={() => confirm('Diese Trainingszeit entfernen? Ihre Stammleitung geht dabei verloren, und künftige Trainings dieser Zeit, die niemand geändert hat, werden auch entfernt.') && run(() => api.deleteTime(x.id), 'Entfernt.').then(() => setEditing(null))}>Entfernen</button>
          </Sheet>
        )}
      </div>
    </div>
    <section className="card gcard">
      <div className="ghead">
        <div><h2 ref={head} tabIndex={-1}>Gruppen</h2><p className="muted">Felder speichern beim Verlassen. Die Rotation läuft ab dem letzten gehaltenen Training weiter.</p>{planFailed && <p role="alert" className="error">Plan konnte nicht geladen werden.</p>}{clashes !== null && <p role="status" className={clashes ? 'error' : 'muted'}>{clashes === 0 ? 'Keine Gerätekonflikte' : `${clashes} ${clashes === 1 ? 'Gerätekonflikt' : 'Gerätekonflikte'}`}</p>}</div>
        <button data-write className="btn" onClick={() => run(() => api.createGroup(t.id, { name: `Gruppe ${groups.length + 1}`, level: '', coachesNeeded: 1 }))}>+ Gruppe</button>
      </div>
      <div className="gscroll">
        <table className="gtable">
          <thead>
            <tr>
              <th scope="col">Farbe</th><th scope="col">Gruppe</th><th scope="col">Stufe</th><th scope="col">Leitung</th><th scope="col">Geräte-Rotation</th>
              {times.map((x) => <th scope="col" key={x.id}>Stamm {weekdayShort(x.weekday)} {x.startTime}</th>)}
              <th scope="col"><span className="sr">Aktionen</span></th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <td><Swatch g={g} open={colorOf?.id === g.id} onOpen={(anchor) => setColorOf({ id: g.id, anchor })} /></td>
                <td><Auto bare label={`Name von ${g.name}`} value={g.name} save={(name) => api.patchGroup(g.id, { name })} /></td>
                <td><Auto bare label={`Stufe von ${g.name}`} value={g.level} save={(level) => api.patchGroup(g.id, { level })} /></td>
                <td><Stepper g={g} run={run} /></td>
                <td><RotationCell g={g} times={times} plans={plans} last={held.get(g.id)} /></td>
                {times.map((x) => <td key={x.id}><CoachCell g={g} time={x} people={people} /></td>)}
                <td><RowMenu g={g} run={run} onArchive={async (req) => {
                  lost.current = { gone: g.id, to: neighbourId(groups.map((y) => y.id), g.id) ?? null }
                  try { await req() } catch (e) { lost.current = null; throw e }
                }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="gfoot">
        <span><span className="key on" aria-hidden="true" /> nächstes Training</span>
        <span><span className="key" aria-hidden="true" /> danach</span>
        <span>Pro Trainingszeit eine Stamm-Spalte.</span>
      </div>
      {cg && colorOf && <ColorSheet key={cg.id} g={cg} siblings={groups} anchor={colorOf.anchor} run={run} onClose={() => setColorOf(null)} />}
    </section>
    </>
  )
}

function Trainings({ trainings, halls, run }: { trainings: Training[]; halls: Facility[]; run: Run }) {
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const plans = useQuery({ queryKey: ['group-plans'], queryFn: api.groupPlans })
  // shortcut: last held looks back 48 days, a longer break restarts at the ring start; upgrade when clubs report it.
  // The window is 62 days, the most that GET /plan accepts: 48 days back find the last held training, 14 days ahead the next one.
  const [from, to] = [addDays(today(), -48), addDays(today(), 14)]
  const plan = useQuery({ queryKey: ['plan', from, to], queryFn: () => api.plan(from, to) })
  const coaches = (people.data ?? []).filter((p) => p.roles.includes('coach'))
  const [params, setParams] = useSearchParams()
  const live = trainings.filter((t) => !t.archived)
  const sel = selectedTraining(trainings, params.get('training')) // The Gruppen tab links here with a training in the URL.
  const pick = (id: string) => setParams((p) => (p.set('training', id), p), { replace: true })
  const keys = (e: React.KeyboardEvent, i: number) => {
    const to = tabTarget(e.key, i, live.length)
    if (to === null) return
    e.preventDefault()
    pick(live[to].id)
    document.getElementById(`ttab-${live[to].id}`)?.focus()
  }
  const t = live.find((x) => x.id === sel)
  // Archiving closes the open editor and loses its focus, so focus the selected tab instead of the page body.
  const liveBefore = useRef(live.length)
  useEffect(() => {
    if (live.length < liveBefore.current && document.activeElement === document.body) document.getElementById(`ttab-${sel}`)?.focus()
    liveBefore.current = live.length
  }, [live.length, sel])
  return (
    <section>
      <div className="row"><h2>Trainings</h2><button data-write className="btn" onClick={() => run(async () => pick((await api.createTraining({ name: 'Neues Training' })).id))}>+ Training</button></div>
      <div role="tablist" aria-label="Trainings" className="ttabs">
        {live.map((x, i) => (
          <button key={x.id} id={`ttab-${x.id}`} role="tab" className="ttab" aria-selected={x.id === sel} aria-controls="tpanel" tabIndex={x.id === sel ? 0 : -1} onClick={() => pick(x.id)} onKeyDown={(e) => keys(e, i)}>
            <span className="tname"><span className="sq" aria-hidden="true" /><strong>{x.name}</strong></span><span className="muted">{trainingSummary(x)}</span>
          </button>
        ))}
      </div>
      {trainings.some((x) => x.archived) && (
        <details>
          <summary>Archivierte Trainings</summary>
          {trainings.filter((x) => x.archived).map((x) => (
            <p key={x.id}>{x.name} <button data-write type="button" className="link" aria-label={`${x.name} wiederherstellen`} onClick={() => run(async () => { await api.patchTraining(x.id, { archived: false }); pick(x.id) }, `${x.name} wiederhergestellt.`)}>Wiederherstellen</button></p>
          ))}
        </details>
      )}
      <div id="tpanel" role="tabpanel" aria-labelledby={t && `ttab-${t.id}`}>
        {t && <TrainingEditor key={t.id} t={t} halls={halls} people={coaches} plans={plans} days={plan.data ?? []} planFailed={plan.isError} run={run} />}
      </div>
    </section>
  )
}

// Edits the halls.

function Halls({ halls, run }: { halls: Facility[]; run: Run }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState<string | null>(null)
  const h = halls.find((x) => x.id === editing)
  return (
    <section className="card">
      <div className="row"><h2>Hallen</h2><span className="muted">gilt für alle Trainings</span></div>
      {halls.filter((x) => !x.archived).map((x) => {
        const s = hallSummary(x.resources, CODES, (c) => DNAME.get(c as ResourceCode) ?? c)
        return (
          <div key={x.id} className="hallrow">
            <div><strong>{x.name}</strong><small className="muted block" title={s.none.map((c) => `${abbr(c as ResourceCode)}: ${DNAME.get(c as ResourceCode) ?? c}`).join(', ') || undefined}>{s.text}{s.none.length > 0 && <span className="sr">. Kein Gerät: {s.none.map((c) => DNAME.get(c as ResourceCode) ?? c).join(', ')}</span>}</small></div>
            <button data-write className="link" aria-label={`${x.name} bearbeiten`} onClick={() => setEditing(x.id)}>Bearbeiten</button>
          </div>
        )
      })}
      <button data-write className="addrot" onClick={() => run(() => api.createFacility({ name: 'Neue Halle' }))}>+ Halle</button>
      {h && (
        <Sheet modal label={`Halle ${h.name}`} head={<><h2>{h.name}</h2><p className="muted">Der Plan prüft, dass nie mehr Gruppen gleichzeitig an einem Gerät sind, als die Halle davon hat. Felder speichern beim Verlassen.</p></>} onClose={() => setEditing(null)}>
          <Auto label="Name der Halle" value={h.name} save={(name) => api.patchFacility(h.id, { name })} />
          <div className="hallnums">
            {CODES.map((c) => <Auto key={c} label={`${DNAME.get(c) ?? c} (${abbr(c)})`} type="number" value={String(h.resources[c])} current={() => String(queued('hall:' + h.id, h.resources)[c])} save={(v) => queueSave('hall:' + h.id, h.resources, (r) => ({ ...r, [c]: Number(v) }), async (resources) => {
              await api.patchFacility(h.id, { resources })
              await qc.invalidateQueries()
            })} />)}
          </div>
        </Sheet>
      )}
    </section>
  )
}

// Generates the training plan.

function Generate({ sig, dname, before }: { sig: string; dname: Map<string, string>; before: ReactNode }) {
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
  const stale = !!pv && (pv.key !== key || pv.sig !== sig) // The preview is stale when its inputs or the rules changed since it was made.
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
    <>
      <div className="cards2">
        {before}
        <section data-write className="card">
          <div><WithHelp id="plan-generieren"><h2>Plan generieren</h2></WithHelp><p className="muted">Nichts wird automatisch erzeugt. Erst die Vorschau, dann schreiben.</p></div>
          <div className="row gen-inputs">
            <label>Von<input type="date" value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>Bis<input type="date" value={to} min={from} max={addDays(from, 365)} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
          <Segmented label="Modus" value={mode} options={[{ value: 'fill', label: 'Nur Lücken füllen' }, { value: 'rebuild', label: 'An Regeln anpassen' }]} onChange={(v) => setMode(v as PlanMode)} />
          {mode === 'rebuild' && <p role="note" className="note">Achtung: Bestehende Termine in diesem Zeitraum werden überschrieben oder entfernt, auch wenn die Regeln sie anders vorsehen. Von Hand geänderte Termine bleiben. Prüfe die Vorschau, bevor du generierst.</p>}
          <button className="btn primary" disabled={busy || !from || !to} onClick={load}>{pv ? 'Vorschau aktualisieren' : 'Vorschau anzeigen'}</button>
        </section>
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
                      <th key={c.name} colSpan={c.groups.length} scope="colgroup" className="thead"><span className="sq" aria-hidden="true" />{c.name}</th>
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
                                    {x.old && <s className="muted"><Abbr c={x.old} /></s>}{x.old && x.text && ' '}
                                    {x.text && (x.old ? <strong><Abbr c={x.text} /></strong> : <Abbr c={x.text} />)}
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
          <button className="btn primary" disabled={!pv || stale || busy || (clashes.length > 0 && !allow)} onClick={generate}>{s && !stale ? generateLabel(s.create + s.update) : 'Plan generieren'}</button>
        </>
      )}
    </>
  )
}

export function AdminPlan() {
  const { msg, run } = useAct()
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const halls = useQuery({ queryKey: ['halls'], queryFn: api.facilities })
  const dname = DNAME
  if (trainings.isError || halls.isError) return <p role="alert" className="error">Die Regeln konnten nicht geladen werden.</p>
  if (!trainings.data || !halls.data) return <p role="status" className="muted">Lädt …</p>
  return (
    <>
      <Trainings trainings={trainings.data} halls={halls.data} run={run} />
      <Generate sig={JSON.stringify([trainings.data, halls.data])} dname={dname} before={<Halls halls={halls.data} run={run} />} />
      <Live msg={msg} />
    </>
  )
}

// Shows the calendar.

const PERIODS: [Period, string][] = [['upcoming', 'Ab heute'], ['past', 'Vergangene'], ['all', 'Alle']]

/** «Gilt für» of one entry; «Einzelne Gruppen …» opens a dialog with the groups of every training. */
function ScopeCell({ e, scopes, trainings, save }: { e: CalendarEntry; scopes: [string, string][]; trainings: Training[]; save: (body: CalendarBody) => Promise<unknown> }) {
  const { err, go } = useGuard()
  const [pick, setPick] = useState<Set<string> | null>(null) // Set while the dialog is open.
  const live = trainings.filter((t) => !t.archived).map((t) => ({ ...t, groups: t.groups.filter((g) => !g.archived) })).filter((t) => t.groups.length)
  const all = trainings.flatMap((t) => t.groups)
  const value = scopeValue(e)
  const names = all.filter((g) => e.groupIds?.includes(g.id)).map((g) => g.name).join(', ')
  const options = [...opts(scopes), { value: 'groups', label: value === 'groups' ? `Gruppen: ${names}` : 'Einzelne Gruppen …' }]
  const chosen = live.flatMap((t) => t.groups).filter((g) => pick?.has(g.id)).map((g) => g.id)
  const flip = (id: string) => setPick((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  return (
    <div className="auto">
      <Frozen><Select label="Gilt für" hideLabel again="groups" value={value} options={options} onChange={(v) => (v === 'groups' ? setPick(new Set(e.groupIds ?? [])) : go(() => save(scopeBody(v))))} /></Frozen>
      <Err err={err} />
      {pick && (
        <Sheet modal label="Gilt für einzelne Gruppen" head={<><h2>Gilt für einzelne Gruppen</h2><p className="muted">{e.label}, {formatDate(e.from)}–{formatDate(e.to)}. Die übrigen Gruppen trainieren normal.</p></>} onClose={() => setPick(null)}>
          {live.map((t) => (
            <fieldset key={t.id}>
              <legend>{t.name}</legend>
              {t.groups.map((g) => <label key={g.id} className="check"><input type="checkbox" checked={pick.has(g.id)} onChange={() => flip(g.id)} /><Gdot color={g.color} />{g.name}</label>)}
            </fieldset>
          ))}
          <div className="row end"><button type="button" className="btn" onClick={() => setPick(null)}>Abbrechen</button><button type="button" className="btn primary" disabled={!chosen.length} onClick={() => (setPick(null), go(() => save(scopeBody('groups', chosen))))}>Übernehmen</button></div>
        </Sheet>
      )}
    </div>
  )
}

export function AdminCalendar() {
  const { msg, run } = useAct()
  const [period, setPeriod] = useState<Period>('upcoming')
  const [kind, setKind] = useState<CalendarKind | ''>('')
  const entries = useQuery({ queryKey: ['calendar'], queryFn: api.calendar })
  const affected = useQuery({ queryKey: ['calendar-affected'], queryFn: api.affected })
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const halls = useQuery({ queryKey: ['halls'], queryFn: api.facilities })
  if (entries.isError || trainings.isError || halls.isError) return <p role="alert" className="error">Der Kalender konnte nicht geladen werden.</p>
  if (!entries.data || !trainings.data || !halls.data) return <p role="status" className="muted">Lädt …</p>
  const scopes: [string, string][] = [
    ['all', 'Alle Trainings'],
    ...trainings.data.filter((t) => !t.archived).map((t): [string, string] => ['t:' + t.id, 'Training: ' + t.name]),
    ...halls.data.filter((h) => !h.archived).map((h): [string, string] => ['h:' + h.id, 'Halle: ' + h.name]),
  ]
  const scopesFor = (e: CalendarEntry) => (scopeValue(e) === 'groups' || scopes.some(([k]) => k === scopeValue(e)) ? scopes : [...scopes, [scopeValue(e), 'Archiviert'] as [string, string]])
  const rows = filterEntries(entries.data, period, kind, today())
  const list: Affected[] = affected.data ?? []
  const refresh = () => affected.refetch()
  // Every PATCH states its scope, so an unchanged field resends the current value.
  const patch = (e: CalendarEntry, body: CalendarBody) => api.patchCalendar(e.id, { trainingId: e.trainingId, facilityId: e.facilityId, ...body }).finally(refresh)
  return (
    <section>
      <div className="row"><WithHelp id="kalender"><h2>Kalendereinträge</h2></WithHelp><button data-write className="btn" onClick={() => run(() => api.createCalendar({ from: today(), to: today(), label: 'Neuer Eintrag', kind: 'event', noTraining: false }).finally(refresh))}>+ Eintrag</button></div>
      <p className="muted">Ferien, Feiertage, Hallensperrungen und Anlässe. «Kein Training» lässt die betroffenen Termine beim Generieren aus; «Nur Hinweis» zeigt den Eintrag im Trainingsplan, das Training findet statt.</p>
      <div className="filters">
        <Segmented label="Zeitraum" value={period} onChange={(v) => setPeriod(v as Period)} options={opts(PERIODS)} />
        <Select label="Art" value={kind} onChange={(v) => setKind(v as CalendarKind | '')} options={[{ value: '', label: 'Alle Arten' }, ...opts(KINDS)]} />
      </div>
      <div className="cal-entries"><Fade><Table wide cards>
        <thead><tr><th>Bezeichnung</th><th>Art</th><th>Von</th><th>Bis</th><th>Gilt für</th><th>Wirkung</th><th><span className="sr">Aktion</span></th></tr></thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id}>
              <td><Auto bare label="Bezeichnung" value={e.label} save={(label) => patch(e, { label })} /></td>
              <td><Auto bare label="Art" value={e.kind} options={KINDS} save={(v) => patch(e, { kind: v as CalendarKind, ...(defaultNoTraining(v as CalendarKind) ? { noTraining: true } : {}) })} /></td>
              <td><Auto bare label="Von" type="date" value={e.from} save={(from) => patch(e, { from })} /></td>
              <td><Auto bare label="Bis" type="date" value={e.to} save={(to) => patch(e, { to })} /></td>
              <td><ScopeCell e={e} scopes={scopesFor(e)} trainings={trainings.data!} save={(body) => patch(e, body)} /></td>
              <td><Auto bare label="Wirkung" value={e.noTraining ? 'no' : 'note'} options={[['no', 'Kein Training'], ['note', 'Nur Hinweis']]} save={(v) => patch(e, { noTraining: v === 'no' })} /></td>
              <td><button data-write className="link" onClick={() => confirm(`Eintrag «${e.label}» entfernen?`) && run(() => api.deleteCalendar(e.id).finally(refresh), 'Entfernt.')}>Entfernen</button></td>
            </tr>
          ))}
        </tbody>
      </Table></Fade></div>
      {rows.length === 0 && <p className="muted">Keine Einträge.</p>}
      {list.length > 0 && (
        <div className="card pad">
          <h3>Auswirkung auf den Plan</h3>
          <p className="muted">Der Kalender ändert bestehende Termine nie. Diese geplanten Termine liegen in einem Eintrag mit «Kein Training»:</p>
          <ul>{list.map((a, i) => <li key={i}>{formatDay(a.date)} · {a.training.name}{!!a.groups?.length && `, nur ${a.groups.map((g) => g.name).join(', ')}`} · {a.entry.label}</li>)}</ul>
          <Link className="btn" to="/admin/trainingsplan?modus=rebuild">Zur Vorschau</Link>
        </div>
      )}
      <Live msg={msg} />
    </section>
  )
}
