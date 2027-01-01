import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Affected, api, CalendarEntry, CalendarFeed, CalendarKind, Training } from './api'
import { errText, Frozen, Live, useAct } from './act'
import { defaultNoTraining, filterEntries, filterSource, isChanged, KINDS, Period, planChunks, rangeLabel, scopeBody, scopeValue, Target, targets } from './calendar'
import { CalendarFeeds } from './CalendarFeeds'
import { formatDate, formatDay, today } from './dates'
import { Gdot } from './Gdot'
import { WithHelp } from './Help'
import { usePhone } from './phone'
import { Segmented } from './Segmented'
import { opts, Select } from './Select'
import { Sheet } from './Sheet'

const PERIODS: [Period, string][] = [['upcoming', 'Ab heute'], ['past', 'Vergangene'], ['all', 'Alle']]
const kindName = new Map(KINDS)

type Draft = Omit<CalendarEntry, 'id'>
const hideText = (e: Pick<CalendarEntry, 'hidden'>) => (e.hidden ? 'Einblenden' : 'Ausblenden')
const blank = (): Draft => ({ label: '', kind: 'event', from: today(), to: today(), noTraining: false, trainingId: null, facilityId: null, groupIds: [] })
const groupNames = (e: Pick<Draft, 'groupIds'>, trainings: Training[]) => `Gruppen: ${trainings.flatMap((t) => t.groups).filter((g) => e.groupIds?.includes(g.id)).map((g) => g.name).join(', ')}`

/** «Gilt für» of the form; «Einzelne Gruppen …» opens a dialog with the groups of every training. */
function Scope({ d, scopes, trainings, onChange }: { d: Draft; scopes: [string, string][]; trainings: Training[]; onChange: (v: ReturnType<typeof scopeBody>) => void }) {
  const [pick, setPick] = useState<Set<string> | null>(null) // Set while the dialog is open.
  const live = trainings.filter((t) => !t.archived).map((t) => ({ ...t, groups: t.groups.filter((g) => !g.archived) })).filter((t) => t.groups.length)
  const value = scopeValue(d)
  const options = [...opts(scopes), { value: 'groups', label: value === 'groups' ? groupNames(d, trainings) : 'Einzelne Gruppen …' }]
  const chosen = live.flatMap((t) => t.groups).filter((g) => pick?.has(g.id)).map((g) => g.id)
  const flip = (id: string) => setPick((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  return (
    <>
      <Select label="Gilt für" again="groups" value={value} options={options} onChange={(v) => (v === 'groups' ? setPick(new Set(d.groupIds ?? [])) : onChange(scopeBody(v)))} />
      {pick && (
        <Sheet modal label="Gilt für einzelne Gruppen" head={<><h2>Gilt für einzelne Gruppen</h2><p className="muted">{d.label}, {formatDate(d.from)}–{formatDate(d.to)}. Die übrigen Gruppen trainieren normal.</p></>} onClose={() => setPick(null)}>
          {live.map((t) => (
            <fieldset key={t.id}>
              <legend>{t.name}</legend>
              {t.groups.map((g) => <label key={g.id} className="check"><input type="checkbox" checked={pick.has(g.id)} onChange={() => flip(g.id)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} /><Gdot color={g.color} />{g.name}</label>)}
            </fieldset>
          ))}
          <div className="row end"><button type="button" className="btn" onClick={() => setPick(null)}>Abbrechen</button><button type="button" className="btn primary" disabled={!chosen.length} onClick={() => (setPick(null), onChange(scopeBody('groups', chosen)))}>Übernehmen</button></div>
        </Sheet>
      )}
    </>
  )
}

/** Nothing is stored before «Speichern»; `onSave` gets the sessions to cancel, empty when nothing was asked or the answer is no. */
function EntryForm({ entry, feed, scopes, trainings, busy, onSave, onHide, onDelete, onClose }: { entry?: CalendarEntry; feed?: CalendarFeed; scopes: [string, string][]; trainings: Training[]; busy: boolean; onSave: (d: Draft, cancel: Target[], opened: Draft) => void; onHide: () => void; onDelete: () => void; onClose: () => void }) {
  const [opened] = useState<Draft>(() => entry ?? blank())
  const [d, setD] = useState<Draft>(opened)
  const set = (x: Partial<Draft>) => setD((old) => ({ ...old, ...x }))
  const [taken, setTaken] = useState(false) // «Original übernehmen» was used and nothing is saved yet.
  // A hidden entry counts nowhere, so no training has to give way to it.
  const chunks = d.noTraining && !entry?.hidden && d.from && d.to ? planChunks(d.from, d.to) : []
  const plan = useQuery({
    queryKey: ['plan-range', chunks],
    queryFn: async () => (await Promise.all(chunks.map(([a, b]) => api.plan(a, b)))).flat(),
    enabled: chunks.length > 0,
  })
  const found = chunks.length && plan.data ? targets(plan.data, d, d.from, d.to) : []
  // The answer counts only for the sessions it was given for, so another date or scope asks again.
  const sig = found.map((t) => t.id).join()
  const [answer, setAnswer] = useState({ sig: '', cancel: false })
  const answered = answer.sig === sig
  const days = new Set(found.map((t) => t.date)).size
  const led = new Set(found.filter((t) => t.led).map((t) => t.date)).size
  const ready = !!d.label.trim() && !!d.from && d.from <= d.to && !(chunks.length && plan.isLoading) && (!found.length || answered)
  return (
    <form className="cal-form" onSubmit={(e) => (e.preventDefault(), ready && !busy && onSave(d, found.length && answer.cancel ? found : [], opened))}>
      {entry?.feedId && (
        <div className="cal-source">
          <p>Aus dem abonnierten Kalender{feed && ` «${feed.name}»`}. Was du hier änderst, bleibt beim Aktualisieren erhalten.</p>
          {entry.hidden && <p>Ausgeblendet: Der Eintrag zählt weder im Plan noch in den Apps.</p>}
          {entry.feedGone && <p>Im abonnierten Kalender gibt es diesen Eintrag nicht mehr.</p>}
          {isChanged(entry) && (
            <p>
              Im Original: {entry.feedLabel}, {rangeLabel(entry.feedFrom ?? entry.from, entry.feedTo ?? entry.to)}{' '}
              <Frozen><button type="button" className="link" onClick={() => (set({ label: entry.feedLabel ?? entry.label, from: entry.feedFrom ?? entry.from, to: entry.feedTo ?? entry.to }), setTaken(true))}>Original übernehmen</button></Frozen>
            </p>
          )}
          <p role="status" className="note">{taken ? 'Original eingesetzt. Noch nicht gespeichert.' : ''}</p>
        </div>
      )}
      <Frozen>
        <div className="cal-fields">
          <label>Bezeichnung<input autoFocus value={d.label} onChange={(e) => set({ label: e.target.value })} /></label>
          <Select label="Art" value={d.kind} options={opts(KINDS)} onChange={(v) => set({ kind: v as CalendarKind, ...(defaultNoTraining(v as CalendarKind) ? { noTraining: true } : {}) })} />
          <label>Erster Tag<input type="date" value={d.from} onChange={(e) => set({ from: e.target.value, ...(d.to < e.target.value ? { to: e.target.value } : {}) })} /></label>
          <label>Letzter Tag<input type="date" min={d.from} value={d.to} onChange={(e) => set({ to: e.target.value })} /></label>
          <Scope d={d} scopes={scopes} trainings={trainings} onChange={set} />
          <Segmented label="Wirkung" value={d.noTraining ? 'no' : 'note'} options={[{ value: 'no', label: 'Kein Training' }, { value: 'note', label: 'Nur Hinweis' }]} onChange={(v) => set({ noTraining: v === 'no' })} />
        </div>
        {chunks.length > 0 && plan.isError && <p role="alert" className="error">Ob schon Trainings im Plan liegen, konnte nicht geprüft werden. «Speichern» sagt keine ab.</p>}
        {found.length > 0 && (
          <fieldset className="cal-ask">
            <legend><strong>{days === 1 ? '1 Trainingstag ist' : `${days} Trainingstage sind`} schon im Plan.</strong> {days === 1 ? 'Soll er' : 'Sollen sie'} ausfallen?{led > 0 && ` (davon ${led} mit eingeteilter Leitung)`}</legend>
            {([[true, 'Ja, absagen'], [false, 'Nein, behalten']] as const).map(([v, text]) => (
              <label key={text} className="check"><input type="radio" name="cancel" checked={answered && answer.cancel === v} onChange={() => setAnswer({ sig, cancel: v })} />{text}</label>
            ))}
          </fieldset>
        )}
      </Frozen>
      <div className="row start">
        <button data-write type="submit" className="btn primary" disabled={!ready || busy}>Speichern</button>
        <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
        {entry && (
          <span className="cal-del">
            {entry.feedId && <button data-write type="button" className="link" onClick={onHide}>{hideText(entry)}</button>}
            <button data-write type="button" className="link" onClick={onDelete}>Eintrag löschen</button>
          </span>
        )}
      </div>
    </form>
  )
}

export function AdminCalendar() {
  const { msg, run } = useAct()
  const phone = usePhone()
  const [period, setPeriod] = useState<Period>('upcoming')
  const [kind, setKind] = useState<CalendarKind | ''>('')
  const [open, setOpen] = useState<string | null>(null) // An entry id, or 'new'.
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const [chosenSource, setSource] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const filters = useRef<HTMLDivElement>(null)
  // Its own key: `['calendar']` is the list without hidden entries, which coaches read too.
  const entries = useQuery({ queryKey: ['calendar-all'], queryFn: api.calendarAll })
  const feeds = useQuery({ queryKey: ['calendar-feeds'], queryFn: api.calendarFeeds })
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
  const scopesFor = (e?: CalendarEntry) => (!e || scopeValue(e) === 'groups' || scopes.some(([k]) => k === scopeValue(e)) ? scopes : [...scopes, [scopeValue(e), 'Archiviert'] as [string, string]])
  const scopeText = (e: CalendarEntry) => (scopeValue(e) === 'groups' ? groupNames(e, trainings.data) : new Map(scopesFor(e)).get(scopeValue(e)))
  const feedOf = new Map((feeds.data ?? []).map((x) => [x.id, x]))
  const source = chosenSource === 'manual' || feedOf.has(chosenSource) ? chosenSource : '' // A removed feed leaves the filter.
  const matching = filterSource(filterEntries(entries.data, period, kind, today()), source)
  const hidden = matching.filter((e) => e.hidden).length
  const rows = showHidden ? matching : matching.filter((e) => !e.hidden)
  const sourceName = (e: CalendarEntry) => (e.feedId ? feedOf.get(e.feedId)?.name ?? 'Abonniert' : 'Manuell')
  const fromFeed = rows.some((e) => e.feedId)
  const entry = entries.data.find((e) => e.id === open)
  const list: Affected[] = affected.data ?? []
  const show = (id: string | null) => (setFailed(''), setOpen(id))

  const save = (d: Draft, cancel: Target[], opened: Draft) => run(async () => {
    setBusy(true)
    setFailed('')
    try {
      // Every PATCH states its scope, or the server widens it.
      const body = { label: d.label.trim(), kind: d.kind, from: d.from, to: d.to, noTraining: d.noTraining, ...scopeBody(scopeValue(d), d.groupIds) }
      // Only what was changed in the form: a sync may have moved the entry since it was opened, and old values would count as changed here.
      const { label, from, to, ...rest } = body
      const edit = { ...rest, ...(label !== opened.label.trim() && { label }), ...((from !== opened.from || to !== opened.to) && { from, to }) }
      await (entry ? api.patchCalendar(entry.id, edit) : api.createCalendar(body))
      setOpen(null) // The entry is stored: a second «Speichern» must not create it again.
      let done = 0
      try {
        // One after another: a failure stops here and the entry stays.
        for (const t of cancel) {
          await (t.group ? api.patchGroupSession(t.id, { status: 'cancelled' }) : api.patchSession(t.id, { status: 'cancelled' }))
          done++
        }
      } catch (e) {
        setFailed(`Der Eintrag ist gespeichert. ${done} von ${cancel.length} Trainings sind abgesagt. ${errText(e)}`)
        return ''
      }
      return done ? `Gespeichert. ${done === 1 ? '1 Training' : `${done} Trainings`} abgesagt.` : 'Gespeichert.'
    } finally {
      setBusy(false)
    }
  }, (m) => m, 'calendar save')
  const remove = (e: CalendarEntry) =>
    confirm(e.feedId ? `Eintrag «${e.label}» löschen? Er kommt beim nächsten Aktualisieren nicht zurück. «Ausblenden» kannst du dagegen jederzeit rückgängig machen.` : `Eintrag «${e.label}» entfernen?`) &&
    run(async () => (await api.deleteCalendar(e.id), setOpen(null)), 'Entfernt.')
  // A PATCH states its scope, or the server widens it.
  const hide = (e: CalendarEntry) => run(async () => {
    await api.patchCalendar(e.id, { hidden: !e.hidden, ...scopeBody(scopeValue(e), e.groupIds) })
    // The row and its button leave the list, so the focus needs another place.
    if (!e.hidden && !showHidden && !open) filters.current?.focus({ preventScroll: true })
  }, e.hidden ? 'Eingeblendet.' : 'Ausgeblendet.', 'calendar hide ' + e.id)

  const title = entry ? `${entry.label} bearbeiten` : 'Eintrag hinzufügen'
  const form = (open === 'new' || entry) && <EntryForm key={open} entry={entry} feed={feedOf.get(entry?.feedId ?? '')} scopes={scopesFor(entry)} trainings={trainings.data} busy={busy} onSave={save} onHide={() => entry && hide(entry)} onDelete={() => entry && remove(entry)} onClose={() => show(null)} />
  return (
    <section>
      <div className="row"><WithHelp id="kalender"><h2>Kalender</h2></WithHelp><button data-write type="button" className="btn primary" onClick={() => show('new')}>Eintrag hinzufügen</button></div>
      <p className="muted">Ferien, Feiertage, gesperrte Hallen und Anlässe</p>
      <CalendarFeeds feeds={feeds.data} failed={feeds.isError} run={run} />
      <div className="filters" ref={filters} tabIndex={-1}>
        <Segmented label="Zeitraum" value={period} onChange={(v) => setPeriod(v as Period)} options={opts(PERIODS)} />
        <Select label="Art" value={kind} onChange={(v) => setKind(v as CalendarKind | '')} options={[{ value: '', label: 'Alle Arten' }, ...opts(KINDS)]} />
        {feedOf.size > 0 && <Select label="Quelle" value={source} onChange={setSource} options={[{ value: '', label: 'Alle Quellen' }, { value: 'manual', label: 'Manuell' }, ...(feeds.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} />}
        {hidden > 0 && <label className="check"><input type="checkbox" role="switch" className="onoff" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />Ausgeblendete zeigen ({hidden})</label>}
      </div>
      {rows.length > 0 && (
        <div className="scroll">
          <table className="plan cal-list">
            <thead><tr><th scope="col">Eintrag</th><th scope="col">Wann</th><th scope="col">Gilt für</th><th scope="col">Wirkung</th><th scope="col">Quelle</th>{fromFeed && <th scope="col">Aktion</th>}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={e.hidden ? 'muted' : undefined}>
                  <th scope="row">
                    <button type="button" className="link" aria-expanded={open === e.id} onClick={() => show(e.id)}>{e.label}</button>
                    <small className="muted">
                      {kindName.get(e.kind)}
                      {isChanged(e) && <span className="tag">angepasst</span>}
                      {e.feedGone && <span className="tag">im Original entfernt</span>}
                      {e.hidden && <span className="tag">ausgeblendet</span>}
                    </small>
                  </th>
                  <td>{rangeLabel(e.from, e.to)}</td>
                  <td>{scopeText(e)}</td>
                  <td>{e.noTraining ? 'Kein Training' : 'Nur Hinweis'}</td>
                  <td><span className="phn">Quelle: </span>{sourceName(e)}</td>
                  {fromFeed && <td>{e.feedId && <button data-write type="button" className="link" aria-label={`${e.label}, ${rangeLabel(e.from, e.to)} ${hideText(e).toLowerCase()}`} onClick={() => hide(e)}>{hideText(e)}</button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 0 && <p className="muted">Keine Einträge.</p>}
      {failed && <p role="alert" className="error">{failed}</p>}
      {form && (phone
        ? <Sheet modal label={title} head={<h2>{title}</h2>} onClose={() => show(null)}>{form}</Sheet>
        : <section className="card pad" aria-label={title}><h3>{title}</h3>{form}</section>)}
      {list.length > 0 && (
        <div className="card pad">
          <h3>Auswirkung auf den Plan</h3>
          <p className="muted">Der Kalender ändert bestehende Termine nie von selbst. Diese geplanten Termine liegen in einem Eintrag mit «Kein Training»:</p>
          <ul>{list.map((a, i) => <li key={i}>{formatDay(a.date)} · {a.training.name}{!!a.groups?.length && `, nur ${a.groups.map((g) => g.name).join(', ')}`} · {a.entry.label}</li>)}</ul>
          <Link className="btn" to="/admin/trainingsplan?modus=rebuild">Zur Vorschau</Link>
        </div>
      )}
      <Live msg={msg} />
    </section>
  )
}
