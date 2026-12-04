import type { CSSProperties } from 'react'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, CoachSlot, DisciplineCode, GroupSession, Me, Session, SessionBase } from './api'
import { untilError, untilWarning } from './availability'
import { formatDay } from './dates'
import { hasEnded } from './leiterplanung'
import { Run } from './act'
import { abbr } from './planTable'
import { Select } from './Select'

/**
 * The leader's early leave: the warning «Leitung nur bis 19:15» (with «Ersatz suchen» for the holder) and the field to set or clear it.
 * Holder, head_coach and club_admin may edit it, until the session has ended.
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
      {warning && own && !ended && <button type="button" className="link" aria-label={`Ersatz suchen, ${s.date}`} onClick={() => run(() => api.release(x.id), 'Abgegeben.')}>Ersatz suchen</button>}
      {may && !open && <button type="button" className={own ? 'btn early' : 'link'} onClick={() => { setValue(x.until ?? ''); setOpen(true) }}>{own ? 'Früher gehen…' : `Leitung von ${x.person.name.split(' ')[0]} nur bis …`}</button>}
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

export const tint = (color: string) => ({ '--accent': `var(--${color})`, '--soft': `var(--${color}-soft)` }) as CSSProperties

/** One session (training on a date) with a block per group underneath. */
export function SessionCard({ s, me, run }: { s: Session; me: Me; run: Run }) {
  const cancelled = s.status === 'cancelled'
  return (
    <article className="card training" style={tint(s.training.color)}>
      <header className="thead">
        <h3>
          <span className="sq" aria-hidden="true" />
          <span className={cancelled ? 'struck' : ''}>{s.training.name}</span>
          {cancelled && <span className="tag">Fällt aus</span>}
        </h3>
        <p className={cancelled ? 'struck' : ''}>{s.startTime}–{s.endTime} · {s.hall.name}</p>
      </header>
      {s.groups.map((g) => <GroupCard key={g.id} s={s} g={g} me={me} run={run} />)}
    </article>
  )
}

function GroupCard({ s, g, me, run }: { s: Session; g: GroupSession; me: Me; run: Run }) {
  const cancelled = s.status === 'cancelled' || g.status === 'cancelled'
  const ended = hasEnded(s.date, s.endTime) // no actions once it has taken place
  const what = `${g.group.name}, ${formatDay(s.date)}`
  return (
    <section className="group">
      <div className="row">
        <h4>
          <span className={cancelled ? 'struck' : ''}>{g.group.name} · {g.group.level}</span>
          {g.status === 'cancelled' && <span className="tag">Fällt aus</span>}
        </h4>
        {g.disciplines.length > 0 && <span className="disc">{g.disciplines.map(abbr).join(' · ')}</span>}
      </div>
      <ul className="slots">
        {g.slots.map((x) => (
          <li key={x.id}>
            {x.person ? <span className={'chip' + (x.person.id === me.id ? ' me' : '')}>{x.person.name}{x.person.id === me.id && ' (Du)'}</span> : <span className="chip open">Offen</span>}
            {!cancelled && !ended && !x.person && (
              <button className="btn primary" aria-label={`Übernehmen, ${what}`} onClick={() => run(() => api.claim(x.id), 'Übernommen.')}>Übernehmen</button>
            )}
            {!cancelled && !ended && x.person?.id === me.id && (
              <button className="btn" aria-label={`Abgeben, ${what}`} onClick={() => run(() => api.release(x.id), 'Abgegeben.')}>Abgeben</button>
            )}
            {!cancelled && <LeaderUntil x={x} s={s} me={me} run={run} ended={ended} />}
          </li>
        ))}
      </ul>
      {me.roles.includes('head_coach') && !ended && <Edit g={g} run={run} />}
    </section>
  )
}

/** The edit form of one group session, shared by the desktop card and the phone sheet. */
export function EditForm({ g, run }: { g: GroupSession; run: Run }) {
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const disciplines = useQuery({ queryKey: ['disciplines'], queryFn: api.disciplines })
  const coaches = people.data?.filter((p) => p.roles.includes('coach')) ?? []
  const toggle = (code: DisciplineCode) =>
    run(() => api.patchGroupSession(g.id, { disciplines: g.disciplines.includes(code) ? g.disciplines.filter((c) => c !== code) : [...g.disciplines, code] }))
  return (
    <div className="stack">
      {g.slots.map((x, i) => (
        <div key={x.id} className="row">
          <Select label={`Leitung ${i + 1}`} value={x.person?.id ?? ''} recent="coaches" onChange={(v) => run(() => api.assign(x.id, v || null))} options={[{ value: '', label: 'Offen' }, ...coaches.map((p) => ({ value: p.id, label: p.name }))]} />
          {!x.person && <button className="btn danger" onClick={() => run(() => api.deleteSlot(x.id))}>Entfernen</button>}
        </div>
      ))}
      <button className="btn" onClick={() => run(() => api.addSlot(g.id))}>Offene Stelle hinzufügen</button>
      <button className="btn" onClick={() => run(() => api.patchGroupSession(g.id, { status: g.status === 'cancelled' ? 'planned' : 'cancelled' }))}>
        {g.status === 'cancelled' ? 'Findet statt' : 'Fällt aus'}
      </button>
      <fieldset>
        <legend>Disziplinen (höchstens 3)</legend>
        {disciplines.data?.map((d) => (
          <label key={d.code} className="check">
            <input type="checkbox" checked={g.disciplines.includes(d.code)} disabled={!g.disciplines.includes(d.code) && g.disciplines.length >= 3} onChange={() => toggle(d.code)} />
            {d.name}
          </label>
        ))}
      </fieldset>
    </div>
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
