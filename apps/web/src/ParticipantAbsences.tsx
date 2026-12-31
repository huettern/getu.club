// Planned absences of the gymnasts of one group on a training day (ADR 0029): a hint for coaches, never attendance.
import { Fragment, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, Day, GroupSession, Me, ParticipantAbsenceKind, SessionBase } from './api'
import { errText } from './act'
import { keyState } from './crypto/store'
import { formatDay } from './dates'
import { hasEnded } from './leiterplanung'
import { rangeError } from './availability'
import { Segmented } from './Segmented'
import { Select } from './Select'
import { Sheet } from './Sheet'

const WORD: Record<ParticipantAbsenceKind, string> = { A: 'Abwesend', E: 'Eventuell' }
type Answer = ParticipantAbsenceKind | 'K'

/** `compact` is the line under a group in the desktop day table, where «Turner:in abmelden» sits in the row menu. */
export function Absences({ s, g, me, absences, compact }: { s: SessionBase; g: GroupSession; me: Me; absences: Day['participantAbsences']; compact?: boolean }) {
  const [open, setOpen] = useState<{ personId: string; kind: Answer } | null>(null)
  const list = (absences ?? []).filter((a) => a.groupId === g.group.id)
  const may = !keyState().support && !hasEnded(s.date, s.endTime) && me.roles.some((r) => r === 'coach' || r === 'head_coach' || r === 'club_admin')
  if ((compact || !may) && !list.length) return null
  const report = open && <Report date={s.date} groupId={g.group.id} groupName={g.group.name} first={open} onClose={() => setOpen(null)} />
  if (compact) {
    return (
      <div className="abl">
        {(['A', 'E'] as const).map((k) => {
          const of = list.filter((a) => a.kind === k)
          return of.length > 0 && (
            <span key={k}>
              {k === 'A' ? 'Abgemeldet' : 'Eventuell'}: {of.map((a, i) => (
                <Fragment key={a.person.id}>{i > 0 && ', '}{may ? <button type="button" className="link" onClick={() => setOpen({ personId: a.person.id, kind: k })}>{a.person.name}</button> : a.person.name}</Fragment>
              ))}.{' '}
            </span>
          )
        })}
        {report}
      </div>
    )
  }
  return (
    <div className="pabs">
      {list.length > 0 && <p className="lab">Abmeldungen</p>}
      <div className="row start">
        {list.map((a) => {
          const text = `${a.person.name} · ${WORD[a.kind]}`
          return may ? <button key={a.person.id} type="button" className="chip" onClick={() => setOpen({ personId: a.person.id, kind: a.kind })}>{text}</button> : <span key={a.person.id} className="chip">{text}</span>
        })}
        {may && <button type="button" className="link" aria-label={`Turner:in abmelden, ${g.group.name}, ${formatDay(s.date)}`} onClick={() => setOpen({ personId: '', kind: 'A' })}>Turner:in abmelden</button>}
      </div>
      {report}
    </div>
  )
}

export function Report({ date, groupId, groupName, first, onClose }: { date: string; groupId: string; groupName: string; first: { personId: string; kind: Answer }; onClose: () => void }) {
  const qc = useQueryClient()
  const people = useQuery({ queryKey: ['participants'], queryFn: api.participants })
  const [personId, setPerson] = useState(first.personId)
  const [kind, setKind] = useState<Answer>(first.kind)
  const [from, setFrom] = useState(date)
  const [to, setTo] = useState(date)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const members = (people.data ?? []).filter((p) => !p.archived && p.groupIds.includes(groupId))
  const problem = rangeError(from, to)
  const save = async () => {
    setBusy(true)
    try {
      await (kind === 'K' ? api.clearParticipantAbsences(personId, from, to) : api.setParticipantAbsences(personId, { from, to, kind }))
      await qc.invalidateQueries()
      onClose()
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  return (
    <Sheet modal label={`Turner:in abmelden, ${groupName}`} head={<><h2>Turner:in abmelden</h2><p className="muted">{groupName}</p></>} onClose={onClose}>
      <Select label="Turner:in" value={personId} onChange={setPerson} search options={members.map((p) => ({ value: p.id, label: p.name }))} />
      <Segmented label="Antwort" value={kind} onChange={(v) => setKind(v as Answer)} options={[{ value: 'A', label: 'Abwesend' }, { value: 'E', label: 'Eventuell' }, { value: 'K', label: 'Kommt' }]} />
      <div className="row">
        <label>Von<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Bis<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <p className="muted">{kind === 'K' ? 'Entfernt die Abmeldung in diesem Zeitraum.' : 'Nur ein Hinweis für die Leitung. Die Anwesenheit wird am Training erfasst.'}</p>
      {problem && from && to && <small role="alert" className="error">{problem}</small>}
      {people.isError && <small role="alert" className="error">{errText(people.error)}</small>}
      {err && <small role="alert" className="error">{err}</small>}
      <button data-write type="button" className="btn primary" disabled={busy || !personId || !!problem} onClick={save}>Speichern</button>
    </Sheet>
  )
}
