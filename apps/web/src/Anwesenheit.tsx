import { keyState } from './crypto/store'
import { useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, AttendanceDay, AttendanceKind, Me } from './api'
import { addMonths, attendanceDiff, dayFor, dayState, defaultDate, hasEdits, durationFor, durationLabel, entryKey, presentKey, fahrtRows, groupStatus, KINDS, leaderStatus, logSentence, monthGrid, monthLabel, nearestTraining, needsRecording, openDays, openLabel, presentIds, relTime, saveBar, saveSummary, TRAININGSTAG_MIN, WETTKAMPF_MIN } from './attendance'
import { errText, Frozen, setUnsavedGuard } from './act'
import { addDraft } from './drafts'
import { untilWarning } from './availability'
import { addDays, formatDate, formatDay, today, formatHeading } from './dates'
import { Gdot } from './Gdot'
import { groupLabel } from './gymnasts'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { Select } from './Select'

const COACH_ROLES = ['coach', 'head_coach', 'club_admin']
const time = (at: string) => new Date(at).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
const slot = (g: AttendanceDay['groups'][number]) => (g.startTime ? `${g.startTime}–${g.endTime}` : 'Ohne Zeit')
const logKey = (e: AttendanceDay['log'][number]) => `${e.at}|${e.by.id}|${e.group?.id}|${e.entryKind}`
const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x))
const Warn = () => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" /></svg>

export function Attendance() {
  const [params, setParams] = useSearchParams()
  const max = today()
  const asked = params.get('date') && params.get('date')! <= max ? params.get('date')! : ''
  // Without a date, open the latest training day that still needs recording. The calendar of the last weeks also feeds the jump link from an empty day.
  const cal = useQuery({ queryKey: ['attendance-calendar', 'recent', max], queryFn: () => api.attendanceCalendar(addDays(max, -61), max), staleTime: 60_000 })
  const days = cal.data?.days ?? []
  const open = params.get('view') === 'open'
  const date = asked || (cal.isLoading ? '' : defaultDate(days, max))
  // Write the default day into the URL, or a save (which refetches the calendar) would move the page to another open day.
  useEffect(() => { if (!open && !asked && date) setParams((p) => { p.set('date', date); return p }, { replace: true }) }, [open, asked, date, setParams])
  // Local edits must survive refetches, so the query never refreshes by itself.
  const q = useQuery({ queryKey: ['attendance', date], queryFn: () => api.attendance(date), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, enabled: !!date && !open })
  return (
    <div className="att">
      <h1>Anwesenheit</h1>
      <Segmented hideLabel label="Ansicht" value={open ? 'open' : 'cal'} onChange={(v) => setParams(v === 'open' ? { view: 'open' } : {})} options={[{ value: 'cal', label: 'Kalender' }, { value: 'open', label: 'Offen' }]} />
      {open && <OpenList onPick={(d, group) => setParams({ date: d, group })} />}
      {!open && (q.isLoading || !date) && <p className="muted" role="status">Lädt …</p>}
      {!open && q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {!open && q.data && <Day key={date} first={q.data} max={max} jump={nearestTraining(days, date, max)} onDate={(d) => setParams({ date: d })} />}
    </div>
  )
}

function Day({ first, max, jump, onDate }: { first: AttendanceDay; max: string; jump?: string; onDate: (d: string) => void }) {
  const me = useOutletContext<Me>()
  const manager = me.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  const qc = useQueryClient()
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const [loaded, setLoaded] = useState(first)
  const [present, setPresent] = useState(() => presentIds(first.groups))
  const [empties, setEmpties] = useState<Set<string>>(new Set())
  const [skips, setSkips] = useState<Set<string>>(new Set()) // Groups marked «Nicht erfasst» (training took place, attendance unknown). Never combined with an empty mark.
  const [kind, setKind] = useState(first.kind)
  const [duration, setDuration] = useState(first.durationMin)
  const [leaders, setLeaders] = useState<Record<string, string[]>>({}) // Holds only the groups whose Leitung was edited here.
  const [drivers, setDrivers] = useState(() => new Set(first.drivers.map((d) => d.id)))
  const [slotFilter, setSlotFilter] = useState('')
  const [showLog, setShowLog] = useState(false)
  const [showCal, setShowCal] = useState(false)
  const wanted = useSearchParams()[0].get('group') // A task link can name the group to bring into view.
  const [onlyMine, setOnlyMine] = useState(() => first.groups.some((g) => g.mine) && !first.groups.some((g) => g.group.id === wanted && !g.mine)) // A leader records their own groups by default.
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState(false)

  const coaches = (people.data ?? []).filter((p) => p.roles.some((r) => COACH_ROLES.includes(r)))
  const names = new Map([...coaches.map((p) => [p.id, p.name] as const), ...loaded.groups.flatMap((g) => g.leaders.map((l) => [l.id, l.name] as const))])
  const leadersOf = (g: AttendanceDay['groups'][number]) => leaders[entryKey(g)] ?? g.leaders.map((l) => l.id)
  const personName = (id: string) => people.data?.find((p) => p.id === id)?.name ?? (people.data ? 'gelöschte Person' : '…')
  const diff = attendanceDiff(loaded.groups, present, empties, leaders, skips)
  const driving = fahrtRows(loaded.groups, leaders, names).map((r) => r.id).filter((id) => drivers.has(id)) // A person who no longer leads a group cannot be a driver.
  const dayChanged = kind !== loaded.kind || duration !== loaded.durationMin
  const driversChanged = !same(new Set(driving), new Set(loaded.drivers.map((d) => d.id)))
  // In-app navigation with unsaved edits, even to another date, asks first. Closing the tab asks through the browser.
  const edited = hasEdits(diff, dayChanged, driversChanged)
  const bar = saveBar({ edited, busy, saved, error }, saveSummary(loaded.groups, diff, dayChanged, driversChanged))
  const [held, setHeld] = useState<{ go: () => Promise<unknown> }>() // A switch of view that waits for the answer.
  const leaving = useRef(false) // Set while that switch runs: it may navigate although the edits were discarded.
  const blocker = useBlocker(() => edited && !leaving.current)
  useEffect(() => {
    if (!edited) return
    setUnsavedGuard((go) => setHeld({ go }))
    return () => setUnsavedGuard()
  }, [edited])
  const proceed = async () => {
    if (!held) return blocker.proceed?.()
    setHeld(undefined)
    leaving.current = true
    await held.go()
    leaving.current = false
  }
  const stay = () => (held ? setHeld(undefined) : blocker.reset?.())
  useEffect(() => {
    if (!edited) return
    const f = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', f)
    return () => removeEventListener('beforeunload', f)
  }, [edited])
  useEffect(() => { if (edited) return addDraft({}) }, [edited])
  const edit = () => (setError(''), setSaved(false))
  useEffect(() => { if (wanted) document.getElementById(`g-${wanted}`)?.scrollIntoView?.({ block: 'start' }) }, [wanted])
  const markEmpty = (id: string) => {
    edit()
    const n = new Set(empties)
    n.has(id) ? n.delete(id) : n.add(id)
    setEmpties(n)
    setSkips(new Set([...skips].filter((x) => x !== id)))
  }
  const markSkipped = (id: string) => {
    edit()
    const n = new Set(skips)
    n.has(id) ? n.delete(id) : n.add(id)
    setSkips(n)
    setEmpties(new Set([...empties].filter((x) => x !== id)))
  }

  const toggle = (g: AttendanceDay['groups'][number], id: string) => {
    edit()
    id = presentKey(g, id)
    const n = new Set(present)
    n.has(id) ? n.delete(id) : n.add(id)
    setPresent(n)
  }
  const setAll = (g: AttendanceDay['groups'][number], on: boolean) => {
    edit()
    const n = new Set(present)
    g.members.filter((m) => !m.moved).forEach((m) => (on ? n.add(presentKey(g, m.id)) : n.delete(presentKey(g, m.id))))
    setPresent(n)
  }
  const setLead = (g: AttendanceDay['groups'][number], ids: string[]) => (edit(), setLeaders({ ...leaders, [entryKey(g)]: ids }))
  const pickKind = (k: AttendanceKind) => {
    edit()
    setKind(k)
    setDuration(durationFor(k, duration))
    if (k !== 'Wettkampf') setDrivers(new Set()) // A Fahrt (ride) belongs only to a Wettkampf (competition).
  }
  const flipDriver = (id: string) => {
    edit()
    const n = new Set(drivers)
    n.has(id) ? n.delete(id) : n.add(id)
    setDrivers(n)
  }
  const changeDate = (d: string) => {
    if (!d || d > max || d === loaded.date) return
    onDate(d)
  }

  // Saves everything that changed: all groups, the Tätigkeit and the Fahrten, in one request.
  const save = async (): Promise<boolean> => {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const sent = kind === 'Wettkampf' ? driving : []
      const a = await api.saveAttendance(loaded.date, { kind, durationMin: duration, drivers: sent, groups: diff })
      const seen = new Set(loaded.log.map(logKey))
      const others = a.log.filter((e) => !seen.has(logKey(e)) && e.by.id !== (me.actingBy?.id ?? me.id))
      setNotice(others.length ? `Seit dem Laden geändert: ${others.map((e) => `${logSentence(e, personName)} (${time(e.at)})`).join('; ')}` : '')
      setLoaded(a)
      setPresent(presentIds(a.groups))
      setEmpties(new Set())
      setSkips(new Set())
      setLeaders({})
      setKind(a.kind)
      setDuration(a.durationMin)
      setDrivers(new Set(a.drivers.map((d) => d.id)))
      qc.invalidateQueries({ queryKey: ['attendance-calendar'] })
      qc.invalidateQueries({ queryKey: ['tasks'] }) // A recorded group leaves the «Offen» (open) list.
      setSaved(true)
      return true
    } catch (e) {
      setError(errText(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const slots = [...new Set(loaded.groups.map(slot))]
  const shown = loaded.groups.filter((g) => (!slotFilter || slot(g) === slotFilter) && (!onlyMine || g.mine))
  const logBy = new Map<string, AttendanceDay['log']>()
  for (const e of loaded.log) logBy.set(e.group?.name ?? 'Fahrten', [...(logBy.get(e.group?.name ?? 'Fahrten') ?? []), e])

  const section = (title: string, list: typeof shown) =>
    list.length > 0 && (
      <section aria-label={title} className={'att' + (title === 'Deine Gruppe' ? ' mine' : ' others')}>
        <h2>{title}</h2>
        {list.map((g) => {
          const ms = g.members.filter((m) => !m.moved)
          const there = ms.filter((m) => present.has(presentKey(g, m.id))).length
          const all = there === ms.length
          const key = entryKey(g)
          const ro = !!g.readOnly || !!keyState().support
          const d = diff.find((x) => x.groupId === g.group.id && x.sessionId === (g.sessionId ?? undefined))
          const changed = !!d
          const ids = leadersOf(g)
          const plan = new Set(g.leadersPrefilled ? g.leaders.map((l) => l.id) : [])
          const status = leaderStatus(g)
          const gs = groupStatus(!!g.recordedBy, g.empty, there, ms.length, changed, needsRecording(g, changed), !!g.skipped)
          return (
            <div className={'card' + (g.mine ? ' own' : '') + (needsRecording(g, changed) ? ' need' : '')} key={key} id={loaded.groups.find((x) => x.group.id === g.group.id) === g ? `g-${g.group.id}` : undefined}>
              <div className="grp-head">
                <div>
                  <h3><Gdot color={g.group.color} />{groupLabel(g.group)}</h3>
                  <p className="muted">{g.startTime ? `${slot(g)} · ` : g.sessionId === null && loaded.groups.some((x) => x !== g && x.group.id === g.group.id) ? 'Ohne Trainingszeit · ' : ''}{ms.length} Turner:innen</p>
                </div>
                <button type="button" className="btn" disabled={ro} onClick={() => setAll(g, !all)} aria-label={`${all ? 'Keine' : 'Alle'}, ${g.group.name}`}>{all ? 'Keine' : 'Alle'}</button>
              </div>
              {gs.text && (
                <p className={`gstat ${gs.tone}`} role="status">
                  {gs.text}{g.recordedBy && !changed && <span className="muted"> · {g.recordedBy.name}, {time(g.recordedAt!)}</span>}
                </p>
              )}
              <div className="names">
                {g.members.map((m) => (
                  <button key={m.id} type="button" className={'tog' + (m.moved ? ' moved' : '')} aria-label={m.name + (m.moved ? ', nicht mehr in der Gruppe' : '')} aria-pressed={present.has(presentKey(g, m.id))} disabled={m.moved || ro} onClick={() => toggle(g, m.id)}>
                    <span className="tn">{m.name}</span>{m.moved && <small> · nicht mehr in der Gruppe</small>}
                  </button>
                ))}
              </div>
              {ro && <p className="muted">Nur lesbar, hier lässt sich nichts ändern.</p>}
              <div className="nt">
                {gs.action && !ro && <button type="button" className="link" aria-pressed={empties.has(key)} onClick={() => markEmpty(key)}>{gs.tone === 'need' && <Warn />}{empties.has(key) ? '✓ ' : ''}Kein Training / niemand da</button>}
                {there === 0 && !ro && !(g.skipped && !changed) && <button type="button" className="link" aria-pressed={skips.has(key)} onClick={() => markSkipped(key)}>{skips.has(key) ? '✓ ' : ''}Nicht erfasst</button>}
              </div>
              <div className="lead" role="group" aria-label={`Leitung, ${g.group.name}`}>
                <div className="lead-h">
                  <span className="lab">Leitung</span>
                  <span className={status.includes('offen') ? 'amber' : 'muted'}>{status}</span>
                </div>
                <div className="chips">
                  {ids.map((id) => {
                    const early = untilWarning(g.leaders.find((l) => l.id === id)?.until, g.endTime ?? '24:00')
                    return (
                    <button key={id} type="button" className={'tg' + (plan.has(id) ? ' plan' : '')} aria-label={`${names.get(id) ?? ''}${plan.has(id) ? ', aus Plan,' : ''} entfernen`} disabled={ro} onClick={() => setLead(g, ids.filter((x) => x !== id))}>
                      <span className="tn">{names.get(id)}</span>{plan.has(id) && <small>aus Plan</small>}{early && <small>{early}</small>}<span aria-hidden="true" className="x">×</span>
                    </button>
                    )
                  })}
                  {Array.from({ length: g.openSlots }, (_, i) => <span key={i} className="tg open"><Warn />Offen</span>)}
                  {!ro && g.leadersPrefilled && ids.length > 0 && !(key in leaders) && <button type="button" className="btn primary" onClick={() => setLead(g, ids)}>Leitung bestätigen</button>}
                  {!ro && <Select label={`Leitung hinzufügen, ${g.group.name}`} hideLabel value="" placeholder="+ Leitung" recent="leitung" search
                    options={coaches.filter((p) => !ids.includes(p.id)).map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => v && setLead(g, [...ids, v])} />}
                </div>
              </div>
            </div>
          )
        })}
      </section>
    )

  const rows = fahrtRows(loaded.groups, leaders, names)
  return (
    <>
      <div className="dsw">
        <button type="button" className="btn" aria-label="Vorheriger Tag" onClick={() => changeDate(addDays(loaded.date, -1))}>‹</button>
        <button type="button" className="dsw-d" aria-expanded={showCal} aria-label={`${formatDay(loaded.date)}, Kalender ${showCal ? 'schliessen' : 'öffnen'}`} onClick={() => setShowCal(!showCal)}>
          {formatDay(loaded.date)}{kind !== 'Training' && <small>{kind}</small>} <span aria-hidden="true">{showCal ? '▴' : '▾'}</span>
        </button>
        <button type="button" className="btn" aria-label="Nächster Tag" disabled={loaded.date >= max} onClick={() => changeDate(addDays(loaded.date, 1))}>›</button>
      </div>
      {showCal && <Month date={loaded.date} max={max} onlyMine={onlyMine} onPick={changeDate} />}

      {!loaded.groups.length && (
        <>
          <p role="status">Kein Training an diesem Tag.</p>
          {jump && <button type="button" className="btn" onClick={() => changeDate(jump)}>Zum nächsten Training: {formatDay(jump)}</button>}
        </>
      )}

      {loaded.groups.length > 0 && <>

      <div className="filters">
      {loaded.groups.some((g) => g.mine) && loaded.groups.some((g) => !g.mine) && (
        <Segmented hideLabel label="Gruppen" value={onlyMine ? 'mine' : 'all'} onChange={(v) => setOnlyMine(v === 'mine')} options={[{ value: 'all', label: 'Alle Gruppen' }, { value: 'mine', label: 'Nur meine Gruppen' }]} />
      )}

      {slots.length > 1 && (
        <div role="group" aria-label="Zeige">
          <div className="chips">
            {['', ...slots].map((s) => <button key={s} type="button" className="fchip" aria-pressed={slotFilter === s} onClick={() => setSlotFilter(s)}>{s || 'Alle'}</button>)}
          </div>
        </div>
      )}
      </div>

      {section('Deine Gruppe', shown.filter((g) => g.mine))}
      {section('Weitere Gruppen', shown.filter((g) => !g.mine))}

      <div className="card">
        <Frozen>
        <Select label="Tätigkeit" value={kind} options={KINDS.map((k) => ({ value: k.value, label: k.value, sub: k.hint }))} onChange={(v) => pickKind(v as AttendanceKind)} />
        {kind === 'Trainingstag' && (
          <Segmented label="Dauer" value={String(duration)} onChange={(v) => (edit(), setDuration(Number(v)))} options={TRAININGSTAG_MIN.map((m) => ({ value: String(m), label: durationLabel(m) }))} />
        )}
        {kind === 'Wettkampf' && (
          <>
            <Select label="Dauer" value={duration === null ? '' : String(duration)} onChange={(v) => (edit(), setDuration(v ? Number(v) : null))}
              options={[{ value: '', label: 'Keine Dauer' }, ...WETTKAMPF_MIN.map((m) => ({ value: String(m), label: durationLabel(m) }))]} />
            <small className="muted">Optional. Werte der BASPO-Liste: 60, 75, 90, 120 … 300 Minuten.</small>
          </>
        )}
        </Frozen>
        <small className="muted">Die Tätigkeit gilt für den ganzen Tag und alle Gruppen.</small>
      </div>

      {kind === 'Wettkampf' && (
        <section aria-label="Fahrten" className="att">
          <h2>Fahrten</h2>
          <div className="card">
            <p className="muted">Wer an diesem Tag mit dem eigenen Auto Turner:innen an den Wettkampf fährt. Pro Person eine Fahrt pro Tag.</p>
            {rows.map((r) => (
              <div className="drive" key={r.id}>
                <span>{r.name}<small>Leitung {r.groups}</small></span>
                <button disabled={!!keyState().support} type="button" className="tg" aria-pressed={drivers.has(r.id)} onClick={() => flipDriver(r.id)} aria-label={`Fahrt, ${r.name}`}>Fahrt</button>
              </div>
            ))}
            <p className="muted">Hier stehen alle, die heute bei einer Gruppe als Leitung erfasst sind.</p>
          </div>
        </section>
      )}

      <p className="muted">
        Fehlt jemand?{' '}
        {manager ? <Link to="/admin/turnerinnen">Turner:innen unter Admin anlegen und einer Gruppe zuteilen.</Link> : 'Frag die Hauptleitung, ob sie die Turner:in anlegt.'}
      </p>

      <section aria-label="Verlauf" className="card">
        <button type="button" className="link" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>Verlauf ({loaded.log.length}) {showLog ? '▴' : '▾'}</button>
        {showLog && (
          <>
            {loaded.log.length === 0 && <p className="muted">Noch nichts erfasst.</p>}
            {[...logBy].map(([title, es]) => (
              <div key={title}>
                <h3>{title}</h3>
                <ul className="muted" style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
                  {es.map((e) => <li key={logKey(e)} title={time(e.at)}>{logSentence(e, personName)} · {relTime(Date.now() - new Date(e.at).getTime())}</li>)}
                </ul>
              </div>
            ))}
            <p className="muted">Alle dürfen ergänzen und korrigieren. Gespeicherte Änderungen erscheinen hier mit Name und Zeit.</p>
          </>
        )}
      </section>

      {notice && <p role="status" className="card">{notice}</p>}
      {bar && (
        <div className="savebar">
          <span role={bar.kind === 'error' ? 'alert' : 'status'} className={bar.kind === 'error' ? 'error' : ''}>{bar.text}</span>
          {bar.button && <button data-write type="button" className="btn primary" disabled={busy} onClick={() => save()}>{bar.button}</button>}
        </div>
      )}
      </>}
      {(blocker.state === 'blocked' || held) && (
        <Sheet label="Ungespeicherte Änderungen" modal onClose={stay} head={<h2>Ungespeicherte Änderungen</h2>}>
          <p>{saveSummary(loaded.groups, diff, dayChanged, driversChanged)}</p>
          <button data-write type="button" className="btn primary" disabled={busy} onClick={async () => ((await save()) ? proceed() : stay())}>Änderungen speichern</button>
          <button type="button" className="btn danger" onClick={proceed}>Verwerfen</button>
          <button type="button" className="btn" data-autofocus onClick={stay}>Abbrechen</button>
        </Sheet>
      )}
    </>
  )
}

/** Month calendar of the training days: green when everything is recorded, amber when a group is still open, a grey outline when the day is still to come. A tap picks the day. */
function Month({ date, max, onlyMine, onPick }: { date: string; max: string; onlyMine: boolean; onPick: (d: string) => void }) {
  const [month, setMonth] = useState(date.slice(0, 7))
  const cells = monthGrid(month)
  const q = useQuery({ queryKey: ['attendance-calendar', month], queryFn: () => api.attendanceCalendar(`${month}-01`, cells.at(-1)!), staleTime: 30_000 })
  const by = new Map((q.data?.days ?? []).map((d) => [d.date, dayFor(d, onlyMine)!]))
  const next = addMonths(month, 1)
  return (
    <section className="card cal" aria-label="Kalender">
      <div className="cal-head">
        <button type="button" className="btn" aria-label="Vorheriger Monat" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <h2>{monthLabel(month)}</h2>
        <button type="button" className="btn" aria-label="Nächster Monat" disabled={`${next}-01` > max} onClick={() => setMonth(next)}>›</button>
      </div>
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      <div className="cal-grid">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => <span key={d} className="cal-dow">{d}</span>)}
        {cells.map((c, i) => {
          if (!c) return <span key={i} />
          const st = dayState(by.get(c), c, max)
          const n = openLabel(by.get(c))
          const label = { none: 'kein Training', planned: 'Training geplant', open: 'noch nicht alles erfasst', tracked: 'erfasst' }[st]
          return <button key={c} type="button" className={`cal-day ${st}${c === date ? ' sel' : ''}`} disabled={c > max} aria-current={c === date ? 'date' : undefined} aria-label={`${formatDate(c)}, ${label}${n && st === 'open' ? `, ${by.get(c)!.open} von ${by.get(c)!.planned} Gruppen offen` : ''}`} onClick={() => onPick(c)}>{Number(c.slice(8))}{st === 'open' && n ? <small>{n}</small> : st === 'tracked' ? <small aria-hidden="true">✓</small> : null}</button>
        })}
      </div>
      <p className="muted cal-key"><span className="cal-day tracked">✓</span> alles erfasst <span className="cal-day open">2 offen</span> Gruppen noch nicht erfasst <span className="cal-day planned">·</span> geplant</p>
    </section>
  )
}

/** Open groups since the start of the J+S (Jugend und Sport) course or season, newest day first. A tap opens that day with the group in view. */
function OpenList({ onPick }: { onPick: (date: string, groupId: string) => void }) {
  const q = useQuery({ queryKey: ['tasks', 'catchUp'], queryFn: () => api.tasks(true) })
  const all = q.data?.attendance ?? []
  const [mine, setMine] = useState<boolean | null>(null) // null means own groups when there are any, as on the calendar.
  const onlyMine = mine ?? all.some((e) => e.mine)
  const days = openDays(all, onlyMine)
  return (
    <section aria-label="Offene Trainings">
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {all.some((e) => e.mine) && all.some((e) => !e.mine) && (
        <Segmented hideLabel label="Gruppen" value={onlyMine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Alle Gruppen' }, { value: 'mine', label: 'Nur meine Gruppen' }]} />
      )}
      {q.data && !days.length && <p role="status">Alles erfasst.</p>}
      {days.map((d) => (
        <div className="card" key={d.date}>
          <h2>{formatHeading(d.date)}</h2>
          {d.items.map((e) => <button key={e.sessionId} type="button" className="link" onClick={() => onPick(d.date, e.group.id)}>{e.group.name} · {e.training.name} · {e.startTime}</button>)}
        </div>
      ))}
    </section>
  )
}
