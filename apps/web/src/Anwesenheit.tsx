import { keyState } from './crypto/store'
import { useEffect, useRef, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, AttendanceDay, AttendanceKind, Me, Tasks } from './api'
import { ABSENCE_WORD, absenceNote, addMonths, allButton, attendanceDiff, dayEdits, dayFor, dayState, defaultDate, hasEdits, durationFor, durationLabel, entryKey, presentKey, fahrtRows, groupStatus, KINDS, leaderStatus, logSentence, monthGrid, monthLabel, nearestTraining, needsRecording, openDays, openLabel, presentIds, relTime, saveBar, saveSummary, TRAININGSTAG_MIN, WETTKAMPF_MIN, calendarWindows, closedEntry, missingGroups, noTrainingEntries, openNote, undoEntries } from './attendance'
import { errText, Frozen, toastText } from './act'
import { useLeaveGuard } from './useLeaveGuard'
import { untilWarning } from './availability'
import { addDays, formatDate, formatDay, today, formatHeading, zurich } from './dates'
import { Gdot } from './Gdot'
import { WithHelp } from './Help'
import { groupLabel } from './gymnasts'
import { Segmented } from './Segmented'
import { Sheet } from './Sheet'
import { Select } from './Select'

const COACH_ROLES = ['coach', 'head_coach', 'club_admin']
const time = (at: string) => zurich(at).slice(11)
const slot = (g: AttendanceDay['groups'][number]) => (g.startTime ? `${g.startTime}–${g.endTime}` : 'Ohne Zeit')
const logKey = (e: AttendanceDay['log'][number]) => `${e.at}|${e.by.id}|${e.group?.id}|${e.entryKind}`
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
  const openCount = useQuery({ queryKey: ['tasks', 'catchUp'], queryFn: () => api.tasks(true) }).data?.attendance.length
  const tab = (on: boolean) => ({ className: 'tab' + (on ? ' active' : ''), 'aria-current': on ? ('page' as const) : undefined })
  return (
    <div className="att">
      <WithHelp id="anwesenheit"><h1>Anwesenheit</h1></WithHelp>
      <nav className="tabs htabs" aria-label="Anwesenheit">
        <Link {...tab(!open)} to={{ search: '' }}>Erfassen</Link>
        <Link {...tab(open)} to={{ search: '?view=open' }}>Offen{!!openCount && <span className="nbadge">{openCount}</span>}</Link>
      </nav>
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
  const day = dayEdits(loaded, kind, duration, driving)
  const dayChanged = 'kind' in day
  const driversChanged = 'drivers' in day
  // In-app navigation with unsaved edits, even to another date, asks first. Closing the tab asks through the browser.
  const edited = hasEdits(diff, dayChanged, driversChanged)
  const bar = saveBar({ edited, busy, saved, error }, saveSummary(loaded.groups, diff, dayChanged, driversChanged))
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
  const setAll = (g: AttendanceDay['groups'][number], ids: string[], on: boolean) => {
    edit()
    const n = new Set(present)
    ids.forEach((id) => (on ? n.add(presentKey(g, id)) : n.delete(presentKey(g, id))))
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
      const a = await api.saveAttendance(loaded.date, { ...day, groups: diff })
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

  const leave = useLeaveGuard({ dirty: edited, summary: saveSummary(loaded.groups, diff, dayChanged, driversChanged), save, busy })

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
          const { all, ids: targets } = allButton(g.members, (id) => present.has(presentKey(g, id)))
          const note = absenceNote(g.members)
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
                <button type="button" className="btn" disabled={ro} onClick={() => setAll(g, targets, !all)} aria-label={`${all ? 'Keine' : 'Alle'}, ${g.group.name}`}>{all ? 'Keine' : 'Alle'}</button>
              </div>
              {gs.text && (
                <p className={`gstat ${gs.tone}`} role="status">
                  {gs.text}{g.recordedBy && !changed && <span className="muted"> · {g.recordedBy.name}, {time(g.recordedAt!)}</span>}
                </p>
              )}
              <div className="names">
                {g.members.map((m) => (
                  <button key={m.id} type="button" className={'tog' + (m.moved ? ' moved' : '')} aria-label={m.name + (m.moved ? ', nicht mehr in der Gruppe' : '') + (m.absence ? `, ${ABSENCE_WORD[m.absence]}` : '')} aria-pressed={present.has(presentKey(g, m.id))} disabled={m.moved || ro} onClick={() => toggle(g, m.id)}>
                    <span className="tn">{m.name}</span>{m.moved && <small> · nicht mehr in der Gruppe</small>}{m.absence && <small>&nbsp;· {ABSENCE_WORD[m.absence]}</small>}
                  </button>
                ))}
              </div>
              {note && <p className="muted">{note}</p>}
              {ro && <p className="muted">Nur lesbar, hier lässt sich nichts ändern.</p>}
              <div className="nt" style={{ gap: 'var(--space-4)' }}>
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

      {/* Locked while saving: the answer replaces the state, so a change made meanwhile would be lost. */}
      {loaded.groups.length > 0 && <fieldset className="bare" disabled={busy}>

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
        {manager ? <Link to="/admin/turnerinnen">Turner:innen unter «Optionen › Turner:innen» anlegen und einer Gruppe zuteilen.</Link> : 'Frag die Hauptleitung, ob sie die Turner:in anlegt.'}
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
      </fieldset>}
      {leave.ui}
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

const STALE = 'Inzwischen hat jemand anderes erfasst. Die Liste ist neu geladen.'
type Toast = { text: string; error?: boolean; undo?: { date: string; groups: ReturnType<typeof undoEntries> } }

/** Open groups since the start of the J+S (Jugend und Sport) course or season, newest day first. «Erfassen» opens that day with the first missing group in view. */
function OpenList({ onPick }: { onPick: (date: string, groupId: string) => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['tasks', 'catchUp'], queryFn: () => api.tasks(true) })
  const all = q.data?.attendance ?? []
  const [mine, setMine] = useState<boolean | null>(null) // null means own groups when there are any, as on the calendar.
  const onlyMine = mine ?? all.some((e) => e.mine)
  const days = openDays(all, onlyMine)
  const count = days.reduce((n, d) => n + d.items.length, 0)
  // Both only explain a line: a club without the «trainingsplan» feature has no calendar.
  const entries = useQuery({ queryKey: ['calendar'], queryFn: api.calendar, retry: false }).data ?? []
  const counted = useQueries({ queries: calendarWindows(days.map((d) => d.date)).map(([from, to]) => ({ queryKey: ['attendance-calendar', from, to], queryFn: () => api.attendanceCalendar(from, to) })) })
  const by = new Map(counted.flatMap((c) => c.data?.days ?? []).map((d) => [d.date, d]))
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)

  const write = async (save: () => Promise<Toast>) => {
    setBusy(true)
    setToast(null)
    try {
      setToast(await save())
    } catch (e) {
      // Never retried by itself: the reload shows what the other person recorded.
      setToast({ text: e instanceof ApiError && e.code === 'list_stale' ? STALE : toastText(e), error: true })
    } finally {
      await qc.invalidateQueries()
      setBusy(false)
    }
  }
  const noTraining = (date: string, items: Tasks['attendance']) =>
    write(async () => {
      // The day is read first: the entries need it, and a group recorded since the list loaded must not be overwritten.
      const groups = noTrainingEntries(await api.attendance(date), items)
      if (!groups) return { text: STALE, error: true }
      const answer = await api.saveAttendance(date, { groups })
      return { text: `${formatDay(date)}: «Kein Training» erfasst.`, undo: { date, groups: undoEntries(answer, groups) } }
    })
  const undo = ({ date, groups }: NonNullable<Toast['undo']>) =>
    write(async () => {
      await api.saveAttendance(date, { groups })
      return { text: 'Rückgängig gemacht.' }
    })
  const message = toast?.text && (
    <>
      {toast.text}{' '}
      {toast.undo && <button data-write type="button" className="link" disabled={busy} onClick={() => undo(toast.undo!)}>Rückgängig</button>}{' '}
      <button type="button" className="link" onClick={() => setToast(null)}>Schliessen</button>
    </>
  )

  return (
    <section aria-label="Offene Trainings" className="att">
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {count > 0 && <p><strong>{count} {count === 1 ? 'Gruppe' : 'Gruppen'} an {days.length} {days.length === 1 ? 'Tag' : 'Tagen'}</strong> {count === 1 ? 'ist' : 'sind'} noch nicht erfasst.</p>}
      {all.some((e) => e.mine) && all.some((e) => !e.mine) && (
        <Segmented hideLabel label="Gruppen" value={onlyMine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Alle Gruppen' }, { value: 'mine', label: 'Meine Gruppen' }]} />
      )}
      {q.data && !days.length && <p role="status">Alles erfasst.</p>}
      {days.length > 0 && (
        <ul className="list openl">
          {days.map((d) => {
            const closed = closedEntry(entries, d.date, d.items)
            const note = openNote(closed, by.get(d.date))
            const day = formatDay(d.date)
            return (
              <li key={d.date}>
                <strong>{day}</strong>
                <span>{missingGroups(d.items)}{note && <small className="muted block">{note}</small>}</span>
                <span className="acts">
                  <button data-write type="button" className={closed ? 'btn' : 'link'} disabled={busy} aria-label={`Kein Training, ${day}`} onClick={() => noTraining(d.date, d.items)}>Kein Training</button>
                  <button type="button" className={closed ? 'link' : 'btn'} aria-label={`Erfassen, ${day}`} onClick={() => onPick(d.date, d.items[0].group.id)}>Erfassen</button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {days.length > 0 && <p className="muted">«Kein Training» erfasst alle fehlenden Gruppen des Tages. Danach kannst du es noch rückgängig machen.</p>}
      <p role="status" className="toast">{toast?.error ? '' : message}</p>
      <p role="alert" className="toast error">{toast?.error ? message : ''}</p>
    </section>
  )
}
