// Join links and the requests made through them, on «Personen und Logins» (docs/adr/0030-join-links.md §4).
import { FormEvent, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, JoinRequest, JoinRole, MailStatus } from './api'
import { errText } from './act'
import { ROLE_LABEL } from './people'
import { CopyLink } from './platformUi'
import { Segmented } from './Segmented'
import { stamp } from './dates'

const ROLES: JoinRole[] = ['coach', 'head_coach']

/** Approves, then sends the name once more so that this device seals it (ADR 0030 §6). `sealed` is not awaited by the caller: with a locked key it waits for the unlock. */
export async function approveRequest(r: JoinRequest) {
  const { personId } = await api.approveJoinRequest(r.id)
  return { sealed: api.patchPerson(personId, { firstName: r.firstName, lastName: r.lastName }).then(() => true, () => false) }
}

function useRun(...keys: string[]) {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      setErr('')
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
    for (const k of keys) void qc.invalidateQueries({ queryKey: [k] })
  }
  return { err, busy, run }
}

export function JoinRequests() {
  const list = useQuery({ queryKey: ['join-requests'], queryFn: api.joinRequests })
  const { err, busy, run } = useRun('join-requests', 'people')
  const [note, setNote] = useState('')
  const qc = useQueryClient()
  const approve = (r: JoinRequest) => {
    setNote('')
    void run(async () => {
      const { sealed } = await approveRequest(r)
      const done = `${r.firstName} ${r.lastName} ist angenommen und bekommt eine E-Mail.`
      setNote(done)
      void sealed.then((ok) => {
        if (ok) return void qc.invalidateQueries({ queryKey: ['people'] })
        // A newer note belongs to another request and stays.
        setNote((n) => (n === done ? `${done} Der Name ist noch nicht verschlüsselt; hole das unter «Optionen › Schlüssel» nach.` : n))
      })
    })
  }
  const refuse = (r: JoinRequest) => {
    if (!confirm(`Anfrage von ${r.firstName} ${r.lastName} ablehnen? Die Person bekommt keine E-Mail.`)) return
    setNote('')
    void run(() => api.refuseJoinRequest(r.id))
  }
  return (
    <>
      {list.isError && <p role="alert" className="error">Die Anfragen konnten nicht geladen werden.</p>}
      {!!list.data?.length && (
        <>
          <h3>Offene Anfragen</h3>
          <div className="scroll" tabIndex={0}>
            <table className="plan edit-table mid stack">
              <thead><tr>{['Name', 'E-Mail', 'Rolle', 'Angefragt', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.firstName} {r.lastName}</th>
                    <td>{r.email}</td>
                    <td>{ROLE_LABEL[r.role]}</td>
                    <td>{stamp(r.requestedAt)}</td>
                    <td>
                      <button data-write type="button" className="link" disabled={busy} aria-label={`${r.firstName} ${r.lastName} annehmen`} onClick={() => approve(r)}>Annehmen</button>
                      <button data-write type="button" className="link" disabled={busy} aria-label={`${r.firstName} ${r.lastName} ablehnen`} onClick={() => refuse(r)}>Ablehnen</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {err && <p role="alert" className="error">{err}</p>}
      {note && <p role="status" className="note">{note}</p>}
    </>
  )
}

/** `mail` is undefined while the state is unknown; then neither the form nor the «off» sentence shows. */
export function JoinLinks({ mail }: { mail?: MailStatus['state'] }) {
  const list = useQuery({ queryKey: ['join-links'], queryFn: api.joinLinks })
  const { err, busy, run } = useRun('join-links')
  const [role, setRole] = useState<JoinRole>('coach')
  const [days, setDays] = useState('7')
  const [single, setSingle] = useState(false)
  const [approval, setApproval] = useState(true)
  const [made, setMade] = useState<{ id: string; url: string }>()
  const [bad, setBad] = useState('')
  const create = (e: FormEvent) => {
    e.preventDefault()
    const validDays = Number(days)
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 30) return setBad('Wähle 1 bis 30 Tage.')
    setBad('')
    setMade(undefined)
    void run(async () => {
      const r = await api.createJoinLink({ role, validDays, singleUse: single, approval })
      setMade({ id: r.link.id, url: r.url })
    })
  }
  return (
    <>
      <h2>Beitrittslinks</h2>
      <p className="muted">Ein Link, mit dem sich Leiterinnen und Leiter selbst eintragen, zum Beispiel im Leiter-Chat.</p>
      {list.isError && <p role="alert" className="error">Die Beitrittslinks konnten nicht geladen werden.</p>}
      {mail === 'off' && <p>Beitrittslinks brauchen den E-Mail-Versand, und der ist auf diesem Server ausgeschaltet.</p>}
      {mail && mail !== 'off' && (
        <form className="editor" data-write onSubmit={create} noValidate>
          <Segmented label="Rolle für den Link" value={role} options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} onChange={(v) => setRole(v as JoinRole)} />
          <label>Gültig (Tage, 1 bis 30)<input type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} aria-invalid={!!bad || undefined} /></label>
          <label className="check"><input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />Nur einmal verwendbar</label>
          <label className="check"><input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} />Ein Admin muss jede Person freigeben</label>
          {!approval && <p role="alert" className="note">Wer den Link hat, sieht danach die Daten des Vereins.</p>}
          {bad && <p role="alert" className="error">{bad}</p>}
          <div className="seg"><button className="btn primary" disabled={busy}>Beitrittslink erstellen</button></div>
        </form>
      )}
      {made && (
        <div role="status">
          <p>Kopiere den Link jetzt. Er wird nur einmal angezeigt.</p>
          <CopyLink key={made.url} url={made.url} label="Beitrittslink" />
        </div>
      )}
      {err && <p role="alert" className="error">{err}</p>}
      {list.data?.length === 0 && <p className="muted">Kein Beitrittslink offen.</p>}
      {!!list.data?.length && (
        <div className="scroll" tabIndex={0}>
          <table className="plan edit-table mid stack">
            <thead><tr>{['Rolle', 'Verwendung', 'Freigabe', 'Gültig bis', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {list.data.map((l) => (
                <tr key={l.id}>
                  <th scope="row">{ROLE_LABEL[l.role]}</th>
                  <td>{l.singleUse ? 'Einmal' : 'Mehrmals'}</td>
                  <td>{l.approval ? 'Mit Freigabe' : 'Ohne Freigabe'}</td>
                  <td>{stamp(l.expiresAt)}</td>
                  <td><button data-write type="button" className="link" disabled={busy} aria-label={`Beitrittslink ${ROLE_LABEL[l.role]}, gültig bis ${stamp(l.expiresAt)}, löschen`} onClick={() => confirm('Beitrittslink löschen? Er und die noch nicht bestätigten E-Mails gelten sofort nicht mehr. Offene Anfragen bleiben.') && void run(async () => { await api.deleteJoinLink(l.id); if (made?.id === l.id) setMade(undefined) })}>Löschen</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
