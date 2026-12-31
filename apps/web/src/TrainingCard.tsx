import { ReactNode, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, CoachSlot, Day, ResourceCode, GroupSession, Me, Session, SessionBase } from './api'
import { untilError, untilWarning } from './availability'
import { formatDay, canRelease } from './dates'
import { dayToggle, hasEnded } from './leiterplanung'
import { Run, Frozen } from './act'
import { keyState } from './crypto/store'
import { isManager } from './contestUi'
import { DNAME, RESOURCE_CODES } from './planTable'
import { Apparatus } from './icons'
import { Sheet } from './Sheet'
import { Gdot } from './Gdot'
import { Select } from './Select'
import { Absences, Report } from './ParticipantAbsences'

/**
 * The early leave of a leader: the warning «Leitung nur bis 19:15» (with «Ersatz suchen» (find a replacement) for the holder) and the field to set or clear it.
 * The holder, head_coach and club_admin may edit it until the session has ended.
 */
export function LeaderUntil({ x, s, me, run, ended }: { x: CoachSlot; s: SessionBase; me: Me; run: Run; ended: boolean }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(x.until ?? '')
  if (!x.person) return null
  const own = x.person.id === me.id
  const may = !ended && (own || me.roles.some((r) => r === 'head_coach' || r === 'club_admin'))
  const warning = untilWarning(x.until, s.endTime)
  const error = value ? untilError(value, s.startTime, s.endTime) : null
  const save = (until: string | null) => run(() => api.setSlotUntil(x.id, until), until ? 'Gespeichert.' : 'Zurückgesetzt.').then(() => setOpen(false))
  return (
    <>
      {warning && <b className="until">{warning}</b>}
      {warning && own && !ended && <button data-write type="button" className="link" aria-label={`Ersatz suchen, ${s.date}`} onClick={() => run(() => api.release(x.id), 'Abgegeben.')}>Ersatz suchen</button>}
      {may && !open && <button data-write type="button" className={own ? 'btn early' : 'link'} onClick={() => { setValue(x.until ?? ''); setOpen(true) }}>{own ? 'Früher gehen…' : `Leitung von ${x.person.name} nur bis …`}</button>}
      {may && open && (
        <span className="uedit">
          <input type="time" aria-label="Leitung bis" value={value} min={s.startTime} max={s.endTime} onChange={(e) => setValue(e.target.value)} />
          <button type="button" className="btn" disabled={!value || !!error} onClick={() => save(value)}>Speichern</button>
          {x.until && <button type="button" className="btn" onClick={() => save(null)}>Zurücksetzen</button>}
          <button type="button" className="link" onClick={() => setOpen(false)}>Abbrechen</button>
          {error && <small role="alert" className="error">{error}</small>}
        </span>
      )}
    </>
  )
}

/** Head coach or club admin: cancel or restore a whole training. */
export function SessionToggle({ s, me, run, named }: { s: Session; me: Me; run: Run; named?: boolean }) {
  if (!isManager(me) || hasEnded(s.date, s.endTime)) return null
  const cancelled = s.status === 'cancelled'
  const label = cancelled ? 'Findet statt' : `${named ? s.training.name : 'Training'} absagen`
  return (
    <button data-write type="button" className="btn" aria-label={`${label}, ${s.training.name}, ${formatDay(s.date)}`}
      onClick={() => (cancelled || window.confirm(`${s.training.name} am ${formatDay(s.date)} fällt dann aus.`)) && run(() => api.patchSession(s.id, { status: cancelled ? 'planned' : 'cancelled' }), 'Gespeichert.', `session ${s.id}`)}>
      {label}
    </button>
  )
}

/** Head coach or club admin: the same for all trainings of a day; `sessions` is the unfiltered day. */
export function DayToggle({ date, sessions, me, run }: { date: string; sessions: Session[]; me: Me; run: Run }) {
  const t = isManager(me) ? dayToggle(sessions) : null
  if (!t) return null
  const cancel = t.status === 'cancelled'
  const label = cancel ? 'Ganzen Tag absagen' : 'Tag findet statt'
  // One after another: a failure stops here, and the reload after `run` shows what was done.
  const patch = async () => { for (const id of t.ids) await api.patchSession(id, { status: t.status }) }
  return (
    <button data-write type="button" className="btn" aria-label={`${label}, ${formatDay(date)}`}
      onClick={() => (!cancel || window.confirm(`Alle Trainings am ${formatDay(date)} fallen dann aus.`)) && run(patch, 'Gespeichert.', `day ${date}`)}>
      {label}
    </button>
  )
}

/** The «⋯» button of a row: a popover on the desktop, a bottom sheet on a phone. Everything in it writes, so support sessions hide it. */
export function More({ label, head, children }: { label: string; head: ReactNode; children: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<HTMLElement | null>(null)
  const close = () => setAt(null)
  return (
    <>
      <button data-write type="button" className="more-btn" aria-label={label} aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), setAt(e.currentTarget))}>⋯</button>
      {at && <Sheet modal anchor={at} label={label} head={head} onClose={close}>{children(close)}</Sheet>}
    </>
  )
}

/** One day of the plan: a row per group session, by time and then training. */
export function DayTable({ day, me, run }: { day: Day; me: Me; run: Run }) {
  const sessions = [...day.sessions].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.training.name.localeCompare(b.training.name, 'de', { numeric: true }))
  return (
    <div className="list daytbl">
      <table>
        <thead><tr>{['Zeit', 'Gruppe', 'Geräte', 'Leitung'].map((h) => <th key={h} scope="col">{h}</th>)}<th scope="col"><span className="sr">Aktionen</span></th></tr></thead>
        <tbody>{sessions.flatMap((s) => s.groups.map((g) => <GroupRow key={g.id} s={s} g={g} me={me} run={run} absences={day.participantAbsences} />))}</tbody>
      </table>
    </div>
  )
}

function GroupRow({ s, g, me, run, absences }: { s: Session; g: GroupSession; me: Me; run: Run; absences: Day['participantAbsences'] }) {
  const [sheet, setSheet] = useState<'edit' | 'report' | null>(null)
  const cancelled = s.status === 'cancelled' || g.status === 'cancelled'
  const ended = hasEnded(s.date, s.endTime) // No actions once the session has taken place.
  const releasable = canRelease(s.date, s.startTime)
  const manager = isManager(me)
  const report = !keyState().support && me.roles.some((r) => r === 'coach' || r === 'head_coach' || r === 'club_admin')
  const own = g.slots.some((x) => x.person?.id === me.id)
  const what = `${g.group.name}, ${formatDay(s.date)}`
  const struck = cancelled ? 'struck' : ''
  return (
    <tr>
      <td className={struck}>{s.startTime}–{s.endTime}</td>
      <th scope="row">
        <Gdot color={g.group.color} /><span className={struck}>{g.group.name}</span> {cancelled && <span className="tag">Fällt aus</span>}
        <small className="muted block">{s.training.name}, {g.group.level}</small>
        <Absences compact s={s} g={g} me={me} absences={absences} />
      </th>
      <td><span className="subs">{g.resources.map((c) => <Apparatus key={c} code={c} />)}</span></td>
      <td>
        {g.slots.map((x) => {
          const mine = x.person?.id === me.id
          const early = untilWarning(x.until, s.endTime)
          return (
            <div key={x.id} className="lrow">
              {x.person ? <span className={mine ? 'me' : ''}>{x.person.name}{mine && ' (Du)'}</span> : <span className="warnw">Offen</span>}
              {early && <b className="until">{early}</b>}
              {!cancelled && !ended && !x.person && <button data-write type="button" className="btn primary" aria-label={`Übernehmen, ${what}`} onClick={() => run(() => api.claim(x.id), 'Übernommen.', x.id)}>Übernehmen</button>}
              {!cancelled && !ended && mine && releasable && <button data-write type="button" className="btn" aria-label={`Abgeben, ${what}`} onClick={() => run(() => api.release(x.id), 'Abgegeben.')}>Abgeben</button>}
              {!cancelled && !ended && mine && !releasable && <small className="block">Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung.</small>}
            </div>
          )
        })}
      </td>
      <td>
        {!ended && (manager || report || own) && (
          <More label={`Mehr zu ${what}`} head={<><h2>{g.group.name}</h2><span className="muted">{formatDay(s.date)}</span></>}>
            {(close) => (
              <>
                {manager && <button data-write type="button" className="btn" onClick={() => (close(), setSheet('edit'))}>Leitung und Geräte ändern</button>}
                {report && <button data-write type="button" className="btn" onClick={() => (close(), setSheet('report'))}>Turner:in abmelden</button>}
                {!cancelled && g.slots.map((x) => <LeaderUntil key={x.id} x={x} s={s} me={me} run={run} ended={ended} />)}
                {manager && s.status !== 'cancelled' && (
                  <button data-write type="button" className={'btn' + (cancelled ? '' : ' danger')} aria-label={`${cancelled ? 'Findet statt' : 'Gruppe fällt aus'}, ${what}`}
                    onClick={() => run(() => api.patchGroupSession(g.id, { status: g.status === 'cancelled' ? 'planned' : 'cancelled' }), 'Gespeichert.').then(close)}>
                    {cancelled ? 'Findet statt' : 'Gruppe fällt aus'}
                  </button>
                )}
                <SessionToggle named s={s} me={me} run={run} />
              </>
            )}
          </More>
        )}
        {sheet === 'edit' && (
          <Sheet modal label={`Leitung und Geräte ändern, ${what}`} head={<><h2>Leitung und Geräte ändern</h2><span className="muted">{what}</span></>} onClose={() => setSheet(null)}>
            <EditForm g={g} run={run} />
          </Sheet>
        )}
        {sheet === 'report' && <Report date={s.date} groupId={g.group.id} groupName={g.group.name} first={{ personId: '', kind: 'A' }} onClose={() => setSheet(null)} />}
      </td>
    </tr>
  )
}

/** The edit form of one group session, shared by the desktop and the phone sheet. */
export function EditForm({ g, run }: { g: GroupSession; run: Run }) {
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const coaches = people.data?.filter((p) => p.roles.includes('coach')) ?? []
  const toggle = (code: ResourceCode) =>
    run(() => api.patchGroupSession(g.id, { resources: g.resources.includes(code) ? g.resources.filter((c) => c !== code) : [...g.resources, code] }))
  return (
    <Frozen><div className="stack">
      {g.slots.map((x, i) => (
        <div key={x.id} className="row">
          <Select label={`Leitung ${i + 1}`} value={x.person?.id ?? ''} recent="coaches" onChange={(v) => run(() => api.assign(x.id, v || null))} options={[{ value: '', label: 'Offen' }, ...coaches.map((p) => ({ value: p.id, label: p.name }))]} />
          {!x.person && <button data-write className="btn danger" onClick={() => run(() => api.deleteSlot(x.id))}>Entfernen</button>}
        </div>
      ))}
      <button data-write className="btn" onClick={() => run(() => api.addSlot(g.id))}>Offene Stelle hinzufügen</button>
      <button data-write className="btn" onClick={() => run(() => api.patchGroupSession(g.id, { status: g.status === 'cancelled' ? 'planned' : 'cancelled' }))}>
        {g.status === 'cancelled' ? 'Findet statt' : 'Gruppe fällt aus'}
      </button>
      <fieldset>
        <legend>Disziplinen (höchstens 3)</legend>
        {RESOURCE_CODES.map((c) => (
          <label key={c} className="check">
            <input type="checkbox" checked={g.resources.includes(c)} disabled={!g.resources.includes(c) && g.resources.length >= 3} onChange={() => toggle(c)} />
            {DNAME.get(c)}
          </label>
        ))}
      </fieldset>
    </div></Frozen>
  )
}
