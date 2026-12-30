import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, CoachSlot, Day, ResourceCode, GroupSession, Me, Session, SessionBase } from './api'
import { untilError, untilWarning } from './availability'
import { formatDay, canRelease } from './dates'
import { dayToggle, hasEnded } from './leiterplanung'
import { Run, Frozen } from './act'
import { isManager } from './contestUi'
import { abbr, DNAME, RESOURCE_CODES } from './planTable'
import { Gdot } from './Gdot'
import { Select } from './Select'
import { Absences } from './ParticipantAbsences'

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
export function SessionToggle({ s, me, run }: { s: Session; me: Me; run: Run }) {
  if (!isManager(me) || hasEnded(s.date, s.endTime)) return null
  const cancelled = s.status === 'cancelled'
  const label = cancelled ? 'Findet statt' : 'Training absagen'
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

/** One session (training on a date) with a block per group underneath. */
export function SessionCard({ s, me, run, absences }: { s: Session; me: Me; run: Run; absences: Day['participantAbsences'] }) {
  const cancelled = s.status === 'cancelled'
  return (
    <article className="card training">
      <header className="thead">
        <h3>
          <span className="sq" aria-hidden="true" />
          <span className={cancelled ? 'struck' : ''}>{s.training.name}</span>
          {cancelled && <span className="tag">Fällt aus</span>}
        </h3>
        <p className={cancelled ? 'struck' : ''}>{s.startTime}–{s.endTime} · {s.facility.name}</p>
        <SessionToggle s={s} me={me} run={run} />
      </header>
      {s.groups.map((g) => <GroupCard key={g.id} s={s} g={g} me={me} run={run} absences={absences} />)}
    </article>
  )
}

function GroupCard({ s, g, me, run, absences }: { s: Session; g: GroupSession; me: Me; run: Run; absences: Day['participantAbsences'] }) {
  const cancelled = s.status === 'cancelled' || g.status === 'cancelled'
  const ended = hasEnded(s.date, s.endTime) // No actions once the session has taken place.
  const what = `${g.group.name}, ${formatDay(s.date)}`
  return (
    <section className="group">
      <div className="row">
        <h4>
          <Gdot color={g.group.color} />
          <span className={cancelled ? 'struck' : ''}>{g.group.name} · {g.group.level}</span>
          {g.status === 'cancelled' && <span className="tag">Fällt aus</span>}
        </h4>
        {g.resources.length > 0 && <span className="disc">{g.resources.map(abbr).join(' · ')}</span>}
      </div>
      <ul className="slots">
        {g.slots.map((x) => (
          <li key={x.id}>
            {x.person ? <span className={'chip' + (x.person.id === me.id ? ' me' : '')}>{x.person.name}{x.person.id === me.id && ' (Du)'}</span> : <span className="chip open">Offen</span>}
            {!cancelled && !ended && !x.person && (
              <button data-write className="btn primary" aria-label={`Übernehmen, ${what}`} onClick={() => run(() => api.claim(x.id), 'Übernommen.', x.id)}>Übernehmen</button>
            )}
            {!cancelled && !ended && x.person?.id === me.id && !canRelease(s.date, s.startTime) && <small>Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung.</small>}
            {!cancelled && !ended && x.person?.id === me.id && canRelease(s.date, s.startTime) && (
              <button data-write className="btn" aria-label={`Abgeben, ${what}`} onClick={() => run(() => api.release(x.id), 'Abgegeben.')}>Abgeben</button>
            )}
            {!cancelled && <LeaderUntil x={x} s={s} me={me} run={run} ended={ended} />}
          </li>
        ))}
      </ul>
      <Absences s={s} g={g} me={me} absences={absences} />
      {me.roles.some((r) => r === 'head_coach' || r === 'club_admin') && !ended && <Edit g={g} run={run} />}
    </section>
  )
}

/** The edit form of one group session, shared by the desktop card and the phone sheet. */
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
        {g.status === 'cancelled' ? 'Findet statt' : 'Fällt aus'}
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

function Edit({ g, run }: { g: GroupSession; run: Run }) {
  return (
    <details className="edit">
      <summary>Bearbeiten</summary>
      <EditForm g={g} run={run} />
    </details>
  )
}
