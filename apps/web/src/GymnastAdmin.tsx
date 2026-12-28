import { WithHelp } from './Help'
import { useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, Participant, Me, Training } from './api'
import { errText } from './act'
import { also, groupIdsOf, groupLabel, groupOf, groupRefs, initialFilter, movedText, visible } from './gymnasts'
import { NameFields } from './NameFields'
import { nameBody, noLast, ROLE_LABEL, uiRole } from './people'
import { trainingTimes } from './rules'
import { Select } from './Select'
import { Segmented } from './Segmented'

const FILTER_KEY = 'getu.admin.gymnastFilter'
const savedFilter = () => { try { return localStorage.getItem(FILTER_KEY) } catch { return null } }
const saveFilter = (v: string) => { try { localStorage.setItem(FILTER_KEY, v) } catch { /* In a private window nothing is remembered. */ } }

const useGroups = () => {
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  return { trainings: trainings.data, trainingsFailed: trainings.isError, groups: groupRefs(trainings.data ?? [], trainingTimes) }
}

function Row({ g, groups, run, js: canJs }: { g: Participant; groups: ReturnType<typeof groupRefs>; run: (fn: () => Promise<unknown>, ok?: string) => void; js: boolean }) {
  const [edit, setEdit] = useState<[string, string] | null>(null) // The first and last name being edited.
  const [js, setJs] = useState('')
  const [gid, setGid] = useState('')
  const options = groups.map((x) => ({ value: x.id, label: groupLabel(x), sub: x.sub }))
  return (
    <tr>
      <th scope="row">
        {edit === null ? <>{g.name}{noLast(g) && <small className="js-warn block">Nachname fehlt</small>}</> : (
          <form className="seg" onSubmit={(e) => (e.preventDefault(), edit[0].trim() && run(() => api.patchParticipant(g.id, { groupIds: groupIdsOf(gid || groupOf(g)), ...nameBody(...edit), ...(canJs ? { jsNumber: js.trim() || null } : {}) }).then(() => (setEdit(null), gid && gid !== groupOf(g) ? movedText(edit[0].trim(), groups.find((x) => x.id === gid)?.name ?? '') : ''))))}>
            <NameFields first={edit[0]} last={edit[1]} setFirst={(v) => setEdit([v, edit[1]])} setLast={(v) => setEdit([edit[0], v])} lastOptional={noLast(g)} />
            {canJs && <input aria-label={`J+S-Nummer von ${g.name}`} placeholder="J+S-Nummer" value={js} onChange={(e) => setJs(e.target.value)} inputMode="numeric" pattern="\d{4,10}" title="4 bis 10 Ziffern" />}
            <Select label={`Gruppe von ${g.name}`} value={gid} options={options} placeholder="– keine –" onChange={setGid} />
            <button className="btn primary">Speichern</button>
            <button type="button" className="btn" onClick={() => setEdit(null)}>Abbrechen</button>
          </form>
        )}
      </th>
      <td>{groupOf(g) ? groupLabel(groups.find((x) => x.id === groupOf(g)) ?? { name: '–', level: '' }) : <span className="muted">–</span>}</td>
      {canJs && <td>{g.jsNumber ?? <span className="muted">–</span>}</td>}
      <td><span className={'chip' + (g.archived ? ' none' : '')}>{g.archived ? 'Archiviert' : 'Aktiv'}</span></td>
      <td>{also(g) ? <span className="chip">{also(g)}</span> : <span className="muted">–</span>}</td>
      <td>
        {edit === null && <button data-write className="link" onClick={() => (setEdit([g.firstName ?? g.name, g.lastName ?? '']), setJs(g.jsNumber ?? ''), setGid(groupOf(g) ?? ''))}>Bearbeiten</button>}
        {g.archived ? (
          <button data-write className="link" onClick={() => run(() => api.patchParticipant(g.id, { groupIds: g.groupIds, archived: false }))}>Wiederherstellen</button>
        ) : (
          <details className="more">
            <summary aria-label={`Mehr zu ${g.name}`}>⋯</summary>
            <button data-write type="button" className="link" onClick={() => confirm(`${g.name} archivieren? Die Person verschwindet aus der Anwesenheitsliste; bisherige Anwesenheiten bleiben erhalten.`) && run(() => api.patchParticipant(g.id, { groupIds: g.groupIds, archived: true }), `${g.name} archiviert.`)}>Archivieren</button>
          </details>
        )}
      </td>
    </tr>
  )
}

export function AdminGymnasts() {
  const qc = useQueryClient()
  const { trainings, trainingsFailed, groups } = useGroups()
  const gymnasts = useQuery({ queryKey: ['gymnasts'], queryFn: api.participants })
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const canJs = useOutletContext<Me>().roles.includes('js_coach')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [personId, setPersonId] = useState('')
  const [existing, setExisting] = useState(false) // The two-step choice: a new person, or an existing one.
  const [groupId, setGroupId] = useState('')
  const [filter, setFilter] = useState<string | null>(savedFilter) // Remembered per viewer; «Alle» (all) when none is saved.
  const [archived, setArchived] = useState(false)
  const [status, setStatus] = useState('')
  const [err, setErr] = useState('')
  const adding = useRef(false) // A double tap must not add the gymnast twice.
  if (gymnasts.isError || people.isError || !trainings) return gymnasts.isError || people.isError || trainingsFailed ? <p role="alert" className="error">Die Turner:innen konnten nicht geladen werden.</p> : <p role="status" className="muted">Lädt …</p>
  const all = gymnasts.data ?? []
  const gid = groupId || groups[0]?.id || ''
  const sel = initialFilter(filter, groups.map((g) => g.id))
  const pick = (v: string) => (saveFilter(v), setFilter(v))
  const list = visible(all, sel === 'all' ? null : sel, archived)

  const run = async (fn: () => Promise<unknown>, ok = '') => {
    try {
      const r = await fn()
      setErr('')
      setStatus(typeof r === 'string' ? r : ok)
    } catch (e) {
      setErr(errText(e))
    } finally {
      qc.invalidateQueries()
    }
  }
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (adding.current) return
    adding.current = true
    run(async () => {
      const g = await api.createParticipant(existing ? { personId, groupIds: [gid] } : { firstName: first.trim(), lastName: last.trim(), groupIds: [gid] })
      setFirst('')
      setLast('')
      setPersonId('')
      pick(gid)
      return `${g.name} zu ${groups.find((x) => x.id === gid)?.name} hinzugefügt`
    }).finally(() => (adding.current = false))
  }
  const pickable = (people.data ?? []).filter((p) => !groupOf(p))
  const personOptions = pickable.map((p) => ({ value: p.id, label: p.name, sub: p.roles.includes('coach') ? ROLE_LABEL[uiRole(p.roles)] : undefined }))
  const chips = [{ id: 'all', label: 'Alle', n: visible(all, null, archived).length }, ...groups.map((g) => ({ id: g.id, label: g.name, n: visible(all, g.id, archived).length }))]
  return (
    <>
      <section className="card stack">
        <WithHelp id="turnerinnen"><h2>Turner:in hinzufügen</h2></WithHelp>
        <p className="muted">Turner:innen haben kein Login; wer einer Gruppe zugeteilt ist, erscheint in der Anwesenheitsliste.</p>
        <details>
          <summary>Mehr erfahren</summary>
          <p className="muted">Namen lassen sich in der Anwesenheit nicht von Hand eintippen. Die Gruppen kommen aus dem Trainingsplan und werden unter «Gruppen» verwaltet. Eine Person kann Turner:in und Leitung mit Login zugleich sein: Wer schon unter «Personen und Logins» steht, wird hier nur einer Gruppe zugeteilt.</p>
        </details>
        <form data-write className="fields add-g" onSubmit={add}>
          <Segmented label="Person" value={existing ? 'old' : 'new'} onChange={(v) => (setExisting(v === 'old'), setFirst(''), setLast(''), setPersonId(''))} options={[{ value: 'new', label: 'Neue Person' }, { value: 'old', label: 'Bestehende Person' }]} />
          {existing
            ? <Select label="Bestehende Person" value={personId} options={personOptions} recent="people" onChange={setPersonId} placeholder="Person wählen …" />
            : <NameFields first={first} last={last} setFirst={setFirst} setLast={setLast} />}
          <Select label="Gruppe" value={gid} options={groups.map((g) => ({ value: g.id, label: groupLabel(g), sub: g.sub }))} onChange={setGroupId} placeholder="Gruppe wählen …" />
          <button className="btn primary" disabled={!gid || (existing && !personId)}>Hinzufügen</button>
        </form>
      </section>
      <section className="card stack">
        <h2>Alle Turner:innen</h2>
        <div role="group" aria-label="Nach Gruppe filtern" className="seg">
          {chips.map((c) => <button key={c.id} type="button" className="fchip" aria-pressed={sel === c.id} onClick={() => pick(c.id)}>{c.label} ({c.n})</button>)}
        </div>
        <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Archivierte anzeigen</label>
        <p role="status" className="muted">{status}</p>
        {err && <p role="alert" className="error">{err}</p>}
        <div className="scroll">
          <table className="plan edit-table mid">
            <thead><tr>{['Name', 'Gruppe', ...(canJs ? ['J+S'] : []), 'Status', 'Auch Leitung'].map((h) => <th key={h} scope="col">{h}</th>)}<th scope="col"><span className="sr">Aktion</span></th></tr></thead>
            <tbody>
              {list.map((g) => <Row key={g.id} g={g} groups={groups} run={run} js={canJs} />)}
              {gymnasts.data && !list.length && <tr><td colSpan={canJs ? 6 : 5} className="muted">Keine Turner:innen in dieser Ansicht.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="muted">«Bearbeiten» ändert Name, Gruppe und J+S-Nummer; ein Gruppenwechsel verschiebt die Person. «Archivieren» (unter «⋯») nimmt jemanden aus der Anwesenheitsliste; die bisherigen Anwesenheiten bleiben erhalten.</p>
      </section>
    </>
  )
}

export function AdminGroups() {
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  if (trainings.isError) return <p role="alert" className="error">Die Gruppen konnten nicht geladen werden.</p>
  const rows = (trainings.data ?? []).filter((t: Training) => !t.archived).flatMap((t) => t.groups.filter((g) => !g.archived).map((g) => ({ t, g })))
  return (
    <section className="card stack">
      <div className="row"><WithHelp id="turnerinnen"><h2>Gruppen</h2></WithHelp><Link className="btn" to="/admin/trainingsplan">+ Gruppe</Link></div>
      <p className="muted">Das ist die einzige Gruppenliste: Der Trainingsplan, die Anwesenheit und die Zuteilung der Turner:innen verwenden genau diese Gruppen. Jede Gruppe gehört zu genau einem Training; Zeit und Halle kommen von dort und werden im Trainingsplan geändert.</p>
      <div className="scroll">
        <table className="plan edit-table mid">
          <thead><tr>{['Kürzel', 'Stufe', 'Training', 'Zeit', 'Turner:innen'].map((h) => <th key={h} scope="col">{h}</th>)}<th scope="col"><span className="sr">Aktion</span></th></tr></thead>
          <tbody>
            {rows.map(({ t, g }) => (
              <tr key={g.id}>
                <th scope="row">{g.name}</th><td>{g.level || '–'}</td><td>{t.name}</td><td>{trainingTimes(t)}</td><td>{g.participantCount}</td>
                <td><Link className="link" to={`/admin/trainingsplan?training=${t.id}`}>Bearbeiten</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Die Reihenfolge entspricht dem Trainingsplan.</p>
    </section>
  )
}
