import { Fragment, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, CoachFunction, Invite, Me, Person } from './api'
import { groupLabel, groupOf, groupRefs } from './gymnasts'
import { trainingTimes } from './rules'
import { Select } from './Select'
import { errText } from './act'
import { useSwitchView } from './ActingSwitch'
import { keyState } from './crypto/store'
import { NameFields } from './NameFields'
import { FUNCTION_LABEL, inviteLine, LOGIN_LABEL, loginState, nameBody, noLast, ROLE_LABEL, rolesFor, UiRole, uiRole, createOnce } from './people'
import { Segmented } from './Segmented'
import { WithHelp } from './Help'
import { stamp } from './dates'
import { JoinLinks, JoinRequests } from './JoinAdmin'

const ROLE_OPTIONS = Object.keys(ROLE_LABEL) as UiRole[]

const RIGHTS: [string, string, string, string, string][] = [
  ['Trainingsplan ansehen', 'Ja', 'Ja', 'Ja', '–'],
  ['Anwesenheit erfassen, Leitung und Fahrten eintragen', 'Ja', 'Ja', 'Ja', '–'],
  ['Eigene Einsätze ansehen, ohne Beträge', 'Ja', 'Ja', 'Ja', '–'],
  ['Einzelne Termine von Hand ändern', '–', 'Ja', 'Ja', '–'],
  ['Trainings, Hallen und Kalender bearbeiten, Plan generieren', '–', 'Ja', 'Ja', '–'],
  ['Personen und Logins verwalten, Funktion und J+S-Coach setzen', '–', '–', 'Ja', '–'],
  ['Entschädigung: Ansätze, Beträge, CSV', '–', '–', 'Ja', '–'],
  ['Saisonbeginn des Vereins ändern', '–', '–', 'Ja', 'Ja'],
  ['J+S-Nummern, NDS-Import und Export', '–', '–', '–', 'Ja'],
  ['System: Sicherung, Protokoll, Anmeldeseite', '–', '–', 'Ja', '–'],
]

const Chip = ({ p }: { p: Person }) => {
  const s = loginState(p)
  return <span className={'chip ' + (s === 'invited' ? 'open' : s === 'none' ? 'none' : s === 'locked' ? 'locked' : '')}>{LOGIN_LABEL[s]}</span>
}

const EMAIL_LABEL = { verified: 'bestätigt', suggested: 'vorgeschlagen', missing: 'fehlt' }

type Sent = { to: string; at: string }

function Editor({ person, link, sent, canSend, setLink, close }: { person: Person | null; link?: Invite; sent?: Sent; canSend: boolean; setLink: (i?: Invite, sent?: Sent) => void; close: () => void }) {
  const qc = useQueryClient()
  const [first, setFirst] = useState(person?.firstName ?? person?.name ?? '')
  const [last, setLast] = useState(person?.lastName ?? '')
  const [email, setEmail] = useState(person?.email ?? '')
  const [role, setRole] = useState<UiRole>(person ? uiRole(person.roles) : 'coach')
  const [group, setGroup] = useState((person && groupOf(person)) ?? '')
  const [js, setJs] = useState(person?.jsNumber ?? '')
  const canJs = useOutletContext<Me>().roles.includes('js_coach') // Only J+S (Jugend und Sport) coaches see and write the J+S number.
  const [fn, setFn] = useState<CoachFunction>(person?.coachFunction ?? 'leiter')
  const [jsCoach, setJsCoach] = useState(person?.roles.includes('js_coach') ?? false)
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const groups = groupRefs(trainings.data ?? [], trainingTimes)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const [note, setNote] = useState('')
  const state = person ? loginState(person) : 'none'
  const busy = useRef(false)
  const made = useRef<string>() // The new person, once created: a retry after a later step failed changes it instead of creating a second one.
  /** Runs an action; shows the API refusal inline and refreshes the list. */
  const go = async (fn: () => Promise<unknown>, done = false) => {
    if (busy.current) return // A double tap must not add the person twice.
    busy.current = true
    try {
      await fn()
      setErr('')
      if (done) close()
    } catch (e) {
      setErr(errText(e))
    } finally {
      busy.current = false
      qc.invalidateQueries({ queryKey: ['people'] })
      qc.invalidateQueries({ queryKey: ['js-missing'] })
    }
  }
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const u = email.trim()
    go(async () => {
      const had = (person && groupOf(person)) ?? ''
      // PATCH /people replaces the roles, so the gymnast role is sent again to keep it.
      const roles = rolesFor(role, { gymnast: !!person?.roles.includes('participant'), js: jsCoach })
      const p = person
        ? await api.patchPerson(person.id, { ...nameBody(first, last), roles, ...(u && u !== person.email ? { email: u } : {}), ...(canJs && js.trim() !== (person.jsNumber ?? '') ? { jsNumber: js.trim() || null } : {}), ...(fn !== person.coachFunction ? { coachFunction: fn } : {}) })
        : await createOnce(made, () => api.createPerson({ firstName: first.trim(), lastName: last.trim(), roles, ...(u ? { email: u } : {}) }), (id) => api.patchPerson(id, { ...nameBody(first, last), roles, ...(u ? { email: u } : {}) }))
      if (group === had) return
      if (group) await (had ? api.patchParticipant(p.id, { groupIds: [group] }) : api.createParticipant({ personId: p.id, groupIds: [group] }))
      else await api.patchParticipant(p.id, { groupIds: [] })
    }, true)
  }
  /** send: true mails the link, false only creates it, undefined lets the server decide (reset). */
  const newLink = (id: string, send?: boolean) =>
    go(async () => {
      const i = await api.createInvite(id, send)
      const mailed = send === true && i.mailQueued
      setLink(i, mailed ? { to: person!.email!, at: new Date().toISOString() } : undefined)
      setCopied(false)
      setNote(send === true && !i.mailQueued ? 'Die E-Mail konnte nicht versendet werden. Kopiere den Link und gib ihn selbst weiter.' : '')
    })
  // The API returns the link only on creation, so reuse the one in view, else create a new one without mailing it.
  const copy = () =>
    go(async () => {
      const i = link ?? (await api.createInvite(person!.id, false))
      if (!link) setLink(i)
      try {
        await navigator.clipboard.writeText(i.url)
        setCopied(true)
      } catch {
        setErr('Kopieren hat nicht geklappt. Markiere den Link und kopiere ihn von Hand.')
      }
    })
  const expiry = link?.expiresAt ?? person?.inviteExpiresAt
  return (
    <form className="editor" onSubmit={save}>
      <div className="row">
        <NameFields first={first} last={last} setFirst={setFirst} setLast={setLast} lastOptional={!!person && noLast(person)} />
        <label>E-Mail (Login)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" /></label>
        <Select label="Turner:in in Gruppe" value={group} options={[{ value: '', label: '– keine –' }, ...groups.map((g) => ({ value: g.id, label: groupLabel(g), sub: g.sub }))]} onChange={setGroup} />
        <Segmented label="Rolle" value={role} onChange={(v) => setRole(v as UiRole)} options={ROLE_OPTIONS.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
      </div>
      {person && (
        <fieldset className="stack">
          <legend>J+S und Entschädigung</legend>
          <Segmented label="Funktion" value={fn} onChange={(v) => setFn(v as CoachFunction)} options={(Object.keys(FUNCTION_LABEL) as CoachFunction[]).map((f) => ({ value: f, label: FUNCTION_LABEL[f] }))} />
          <small className="muted">Zählt für die NDS und die Entschädigung. Gilt ab dem nächsten erfassten Tag.</small>
          <label className="check"><input type="checkbox" checked={jsCoach} onChange={(e) => setJsCoach(e.target.checked)} />J+S-Coach</label>
          <small className="muted">Zusätzliche Rolle. Sieht und bearbeitet J+S-Nummern, den NDS-Import und den Export. Kommt zur Rolle oben dazu, ersetzt sie nicht.</small>
          {canJs && <label>J+S-Nummer<input value={js} onChange={(e) => setJs(e.target.value)} inputMode="numeric" pattern="\d{4,10}" title="4 bis 10 Ziffern" /></label>}
          <small className="muted">Die J+S-Nummer erscheint nur für J+S-Coaches. Funktion und Rolle J+S-Coach setzen Admins.</small>
        </fieldset>
      )}
      {person && state !== 'active' && state !== 'locked' && (
        <fieldset className="stack">
          <legend>Einladung</legend>
          <p className="muted">Die Einladung geht per E-Mail an die Adresse oben. Beim ersten Öffnen setzt die Person ihr Passwort; danach ist der Link verbraucht. Kommt die E-Mail nicht an, Link kopieren und selbst weitergeben, zum Beispiel im Leiter-Chat.{canSend && ' Wer den kopierten Link nutzt, bestätigt danach die Adresse per E-Mail und setzt dabei nochmals ein Passwort. Kürzer ist die Einladung per E-Mail.'}</p>
          {!person.email && <p className="muted">Trag zuerst eine E-Mail-Adresse ein und speichere sie.</p>}
          {inviteLine(sent, expiry, stamp) && <p>{inviteLine(sent, expiry, stamp)}</p>}
          {!expiry && person.email && <p className="muted">Kein Link offen.</p>}
          {expiry && !link && <p className="muted">«Link kopieren» erzeugt einen neuen Link; der bereits gesendete wird ungültig.</p>}
          {link && <label>{`Link, gültig bis ${stamp(link.expiresAt)}`}<input readOnly value={link.url} onFocus={(e) => e.target.select()} /></label>}
          {note && <p role="status" className="muted">{note}</p>}
          <div className="seg">
            {canSend && <button data-write type="button" className="btn primary" disabled={!person.email} onClick={() => newLink(person.id, true)}>Einladung {expiry ? 'erneut ' : ''}senden</button>}
            <button data-write type="button" className="btn" disabled={!person.email} onClick={copy}>{copied ? 'Kopiert' : 'Link kopieren'}</button>
            {expiry && <button data-write type="button" className="btn" onClick={() => go(async () => (await api.revokeInvite(person.id), setLink(), setNote('')))}>Link widerrufen</button>}
          </div>
        </fieldset>
      )}
      {person && (
        <div className="seg">
          {state !== 'none' && state !== 'invited' && (
            <button data-write type="button" className="btn" onClick={() => confirm(`Passwort von ${person.name} zurücksetzen? Die Person wird überall abgemeldet.`) && newLink(person.id)}>Passwort zurücksetzen</button>
          )}
          <button data-write type="button" className="btn" onClick={() => go(() => api.patchPerson(person.id, { loginLocked: state !== 'locked' }))}>{state === 'locked' ? 'Login entsperren' : 'Login sperren'}</button>
          <button data-write type="button" className="btn danger" onClick={() => confirm(`${person.name} entfernen?`) && go(() => api.deletePerson(person.id), true)}>Person entfernen</button>
        </div>
      )}
      {err && <p role="alert" className="error">{err}</p>}
      <div className="seg"><button className="btn primary">Speichern</button><button type="button" className="btn" onClick={close}>Schliessen</button></div>
      {person && <small className="muted">«Passwort zurücksetzen» schickt der Person einen Einmal-Link per E-Mail (zusätzlich zum Kopieren) und meldet sie überall ab. Meist braucht es das nicht: Auf der Anmeldeseite kann jede Person mit «Passwort vergessen?» selbst einen Link anfordern.</small>}
    </form>
  )
}

export function AdminPeople() {
  const qc = useQueryClient()
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const [open, setOpen] = useState<string | null>(null) // Holds the person id, 'new' for a new person, or null.
  const [links, setLinks] = useState<Record<string, Invite | undefined>>({})
  const [err, setErr] = useState('')
  const [sents, setSents] = useState<Record<string, Sent | undefined>>({})
  // The mail state is fetched once. "off" or a failed call only hides the send button.
  const mail = useQuery({ queryKey: ['mailStatus'], queryFn: api.mailStatus, staleTime: Infinity, retry: false }).data?.state
  const canSend = !!mail && mail !== 'off'
  const invite = async (p: Person) => {
    setOpen(p.id)
    if (!p.email) return // Without an e-mail address, the editor asks for one first.
    try {
      const i = await api.createInvite(p.id, canSend)
      setLinks({ ...links, [p.id]: i })
      setSents({ ...sents, [p.id]: canSend && i.mailQueued ? { to: p.email, at: new Date().toISOString() } : undefined })
      setErr('')
    } catch (e) {
      setErr(errText(e))
    }
    qc.invalidateQueries({ queryKey: ['people'] })
  }
  const me = useOutletContext<Me>()
  const actAs = useSwitchView(me, setErr)
  // The server says who may be chosen; only a club admin gets anyone.
  const actable = new Set(useQuery({ queryKey: ['acting-options'], queryFn: api.actingOptions, enabled: me.roles.includes('club_admin') && !keyState().support }).data?.people.map((p) => p.id))
  const grp = groupRefs(useQuery({ queryKey: ['trainings'], queryFn: api.trainings }).data ?? [], trainingTimes)
  const list = (people.data ?? []).filter((p) => p.roles.includes('coach'))
  // The hint «J+S-Nummer fehlt» (J+S number missing) is shown only to J+S coaches, and only for people in an active course.
  const missing = new Set(useQuery({ queryKey: ['js-missing'], queryFn: api.jsMissingNumbers, enabled: me.roles.includes('js_coach') }).data?.personIds)
  return (
    <>
      <div className="row"><h2>Leiterinnen und Leiter</h2><button data-write className="btn" onClick={() => setOpen('new')} disabled={open === 'new'}>+ Person</button></div>
      <p className="muted">Nur Leiterinnen und Leiter erhalten ein Login. Eine Person ohne Login kann trotzdem als Stammleitung eingeteilt werden. Angemeldet wird mit der E-Mail-Adresse, sie muss eindeutig sein. Eine Person kann auch Turner:in sein: Wähle beim Bearbeiten eine Gruppe unter «Turner:in in Gruppe». «Rolle» bestimmt, was jemand in der App darf; «Funktion» (Leitung oder Hilfsleitung) zählt für J+S und die Entschädigung.</p>
      {err && <p role="alert" className="error">{err}</p>}
      <JoinRequests />
      {people.isError && <p role="alert" className="error">Die Personen konnten nicht geladen werden.</p>}
      {people.isLoading && <p role="status" className="muted">Lädt …</p>}
      <div className="scroll" tabIndex={0}>
        <table className="plan edit-table mid stack">
          <thead><tr>{['Name', 'E-Mail', 'Rolle (Zugriff)', 'Funktion (J+S, Lohn)', 'Login', 'Letzte Anmeldung', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {open === 'new' && <tr><td colSpan={7}><Editor person={null} canSend={canSend} setLink={() => {}} close={() => setOpen(null)} /></td></tr>}
            {list.map((p) => {
              const g = grp.find((x) => x.id === groupOf(p))
              return (
              <Fragment key={p.id}>
                <tr>
                  <th scope="row">{p.name}{noLast(p) && <small className="js-warn block">Nachname fehlt</small>}{g && <small className="muted block">auch Turner:in · {g.name} {g.level}</small>}{missing.has(p.id) && <small className="js-warn block">J+S-Nummer fehlt</small>}</th>
                  <td>{p.email ?? '–'} <small>({EMAIL_LABEL[p.emailState ?? 'missing']})</small></td>
                  <td>{ROLE_LABEL[uiRole(p.roles)]}{p.roles.includes('js_coach') && <> <span className="chip">J+S-Coach</span></>}</td>
                  <td>{FUNCTION_LABEL[p.coachFunction]}</td>
                  <td><Chip p={p} /></td>
                  <td>{p.lastLoginAt ? stamp(p.lastLoginAt) : 'Noch nie'}</td>
                  <td>
                    {loginState(p) === 'none' && open !== p.id
                      ? <button data-write className="link" onClick={() => invite(p)}>Einladen</button>
                      : <button data-write className="link" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Schliessen' : 'Bearbeiten'}</button>}
                    {actable.has(p.id) && <button data-write type="button" className="link" aria-label={`Handeln als ${p.name}`} onClick={() => actAs({ personId: p.id })}>Handeln als</button>}
                  </td>
                </tr>
                {open === p.id && (
                  <tr><td colSpan={7}><Editor person={p} link={links[p.id]} sent={sents[p.id]} canSend={canSend} setLink={(i, sent) => (setLinks({ ...links, [p.id]: i }), setSents({ ...sents, [p.id]: sent }))} close={() => setOpen(null)} /></td></tr>
                )}
              </Fragment>
            )})}
          </tbody>
        </table>
      </div>
      <p className="muted">Mindestens ein Admin muss aktiv bleiben; das eigene Login lässt sich nicht sperren.</p>
      <JoinLinks mail={mail} />
      <WithHelp id="rollen"><h2>Rollen</h2></WithHelp>
      <div className="scroll" tabIndex={0}>
        <table className="plan">
          <thead><tr><th scope="col">Darf</th><th scope="col">Leitung</th><th scope="col">Hauptleitung</th><th scope="col">Admin</th><th scope="col">+ J+S-Coach</th></tr></thead>
          <tbody>{RIGHTS.map(([what, ...v]) => <tr key={what}><th scope="row">{what}</th>{v.map((x, i) => <td key={i}>{x}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  )
}
