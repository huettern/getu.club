import { ChangeEvent, FormEvent, Fragment, ReactNode, useEffect, useState } from 'react'
import { Link, Outlet, useOutletContext, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, Feature, Invite, MemberRole, PlatformClub, PlatformMember } from './api'
import { errText, Live, useAct } from './act'
import { initials, logoProblem } from './club'
import { changeText, FEATURES, FEATURE_LABEL, setFeature } from './features'
import { usePhone } from './phone'
import { NameFields } from './NameFields'
import { Segmented } from './Segmented'
import { opts, Select } from './Select'
import { Sheet } from './Sheet'
import { CopyLink, SubNav, FEATURE_TEXT, needsText } from './platformUi'
import { numericDate, stamp } from './dates'

const useClub = () => useOutletContext<PlatformClub>()

/** Route `/plattform/vereine/:slug/*`: the club header and tabs. The club comes from the list, because the API reads by id and the URL carries the slug. */
export function PlatformClubPage() {
  const { slug } = useParams()
  const q = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  if (q.isLoading) return null
  const c = q.data?.find((x) => x.slug === slug)
  if (!c) return <><p><Link to="/plattform">‹ Vereine</Link></p><p role="alert" className="error">{q.isError ? 'Der Verein konnte nicht geladen werden.' : 'Diesen Verein gibt es nicht.'}</p></>
  return (
    <>
      <p><Link to="/plattform">‹ Vereine</Link></p>
      <header className="chead">
        <span className="tile" aria-hidden="true">{initials(c.name)}</span>
        <div>
          <h1>{c.name} {c.status === 'active' ? <span className="chip">Aktiv</span> : <span className="chip locked">Gesperrt</span>}</h1>
          <p className="muted">Kürzel {c.slug} · {c.memberCount} {c.memberCount === 1 ? 'Mitglied' : 'Mitglieder'} · Erstellt am {numericDate(c.createdAt)}</p>
        </div>
      </header>
      <SubNav label="Verein" tabs={[['mitglieder', 'Mitglieder'], ['funktionen', 'Funktionen'], ['einstellungen', 'Einstellungen']]}><Outlet context={c} /></SubNav>
    </>
  )
}

// ---- Mitglieder ----

const ROLES: [MemberRole, string][] = [['coach', 'Leitung'], ['head_coach', 'Hauptleitung'], ['club_admin', 'Vereinsadmin']]
const ROLE_LABEL = Object.fromEntries(ROLES) as Record<MemberRole, string>
const ROLE_INFO: Record<MemberRole, string> = {
  coach: 'Trainingsplan, Leiterplanung, Anwesenheit, Elemente',
  head_coach: 'dazu Regeln des Trainingsplans, Kalender, Gruppen, Turner:innen',
  club_admin: 'dazu Personen und Logins, Einstellungen, Protokoll des Vereins',
}
const LOGIN = { active: 'Aktiv', invited: 'Eingeladen', locked: 'Gesperrt', never: 'Noch nie angemeldet' }

type Dlg = { k: 'add' } | { k: 'role'; m: PlatformMember; to: MemberRole } | { k: 'remove'; m: PlatformMember } | { k: 'link'; m: PlatformMember; invite: Invite }

export function PlatformMembers() {
  const club = useClub()
  const phone = usePhone()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['platform', 'members', club.id], queryFn: () => api.platformMembers(club.id) })
  const { msg, run } = useAct()
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const [find, setFind] = useState('')
  const [role, setRole] = useState('')
  const [undo, setUndo] = useState<{ m: PlatformMember; role: MemberRole } | null>(null)
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(t)
  }, [undo])
  const all = q.data ?? []
  const n = (r: MemberRole) => all.filter((m) => m.role === r).length
  const needle = find.trim().toLowerCase()
  const rows = all.filter((m) => (!role || m.role === role) && (!needle || m.name.toLowerCase().includes(needle) || (m.email ?? '').toLowerCase().includes(needle)))
  const patch = (m: PlatformMember, body: Parameters<typeof api.patchPlatformMember>[2], ok: string) => run(() => api.patchPlatformMember(club.id, m.personId, body), ok)
  const changeRole = (m: PlatformMember, to: MemberRole) => {
    if (to === m.role) return
    if (to === 'club_admin' || m.role === 'club_admin') return setDlg({ k: 'role', m, to })
    run(async () => (await api.patchPlatformMember(club.id, m.personId, { role: to }), setUndo({ m, role: m.role })))
  }
  const invite = async (m: PlatformMember) => {
    try {
      setDlg({ k: 'link', m, invite: await api.invitePlatformMember(club.id, m.personId, true) })
    } catch (e) {
      run(() => Promise.reject(e))
    }
    qc.invalidateQueries({ queryKey: ['platform'] })
  }
  const dialog = (label: string, head: string, body: ReactNode) => <Sheet label={label} modal={!phone} onClose={() => setDlg(null)} head={<h2>{head}</h2>}>{body}</Sheet>
  return (
    <>
      <div className="row">
        <h2>Mitglieder</h2>
        <button type="button" className="btn primary" onClick={(e) => (e.currentTarget.focus(), setDlg({ k: 'add' }))}>Mitglied hinzufügen</button>
      </div>
      <p className="muted">Mitglieder sind Personen mit Login in diesem Verein. Turner:innen ohne Login, Gruppen und Trainings verwaltet der Verein selbst und erscheinen hier nicht.</p>
      <div className="fields gap-b">
        <label>Mitglied suchen<input type="search" value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <Select label="Rolle" value={role} onChange={setRole} options={[{ value: '', label: `Alle ${all.length}` }, ...ROLES.map(([v, l]) => ({ value: v, label: `${l} ${n(v)}` }))]} />
      </div>
      {q.isError && <p role="alert" className="error">Die Mitglieder konnten nicht geladen werden.</p>}
      <div className="scroll">
        <table className="plan edit-table wide stack">
          <thead><tr>{['Name', 'Rolle', 'Login', 'Letzte Anmeldung', 'Weitere Vereine', 'Aktionen'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.personId}>
                <th scope="row">{m.name}<small className="muted block">{m.email ?? '–'}</small></th>
                <td><Select label={`Rolle von ${m.name}`} hideLabel value={m.role} onChange={(v) => changeRole(m, v as MemberRole)} options={opts(ROLES)} /></td>
                <td><span className={'chip' + (m.login === 'locked' ? ' locked' : m.login === 'invited' ? ' open' : m.login === 'never' ? ' none' : '')}>{LOGIN[m.login]}</span>{m.login === 'invited' && m.inviteExpiresAt && <small className="muted block">läuft ab {numericDate(m.inviteExpiresAt)}</small>}</td>
                <td>{m.lastLoginAt ? stamp(m.lastLoginAt) : '–'}</td>
                <td>{m.otherClubs > 0 ? `+${m.otherClubs} ${m.otherClubs === 1 ? 'Verein' : 'Vereine'}` : '–'}</td>
                <td><RowActions m={m} onInvite={() => invite(m)} onLock={() => patch(m, { loginLocked: m.login !== 'locked' }, m.login === 'locked' ? 'Login entsperrt.' : 'Login gesperrt.')} onRemove={() => setDlg({ k: 'remove', m })} /></td>
              </tr>
            ))}
            {q.isSuccess && rows.length === 0 && <tr><td colSpan={6} className="muted">Keine Mitglieder.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted sm">Ein Verein hat immer mindestens eine:n aktive:n Vereinsadmin. Die oder den letzten kannst du nicht herabstufen, sperren oder entfernen. Rollen bauen aufeinander auf. Jede Änderung steht im Plattform-Protokoll und im Protokoll des Vereins («durch Plattform-Admin»).</p>
      {dlg?.k === 'add' && dialog('Mitglied hinzufügen', 'Mitglied hinzufügen', <AddMember club={club} onClose={() => setDlg(null)} />)}
      {dlg?.k === 'role' && dialog('Rolle ändern', 'Rolle ändern', <RoleDialog club={club} m={dlg.m} initial={dlg.to} onClose={() => setDlg(null)} />)}
      {dlg?.k === 'remove' && dialog('Aus Verein entfernen', 'Aus Verein entfernen?', <RemoveDialog club={club} m={dlg.m} onClose={() => setDlg(null)} />)}
      {dlg?.k === 'link' && dialog('Einmal-Link', 'Einmal-Link', (
        <>
          <p>{dlg.invite.mailQueued ? `Die E-Mail an ${dlg.m.name} ist unterwegs.` : 'Es wurde keine E-Mail verschickt (Mailversand aus). Gib den Link von Hand weiter.'} Gültig bis {stamp(dlg.invite.expiresAt)}.</p>
          <CopyLink url={dlg.invite.url} />
          <div className="seg"><button type="button" className="btn primary" onClick={() => setDlg(null)}>Fertig</button></div>
        </>
      ))}
      {undo && (
        <p role="status" className="toast">Gespeichert. <button type="button" className="link" onClick={() => (run(() => api.patchPlatformMember(club.id, undo.m.personId, { role: undo.role }), 'Rückgängig gemacht.'), setUndo(null))}>Rückgängig</button></p>
      )}
      <Live msg={undo ? '' : msg} />
    </>
  )
}

/** One dropdown for all member actions, and a «Los» (go) button that runs the chosen one. */
function RowActions({ m, onInvite, onLock, onRemove }: { m: PlatformMember; onInvite: () => void; onLock: () => void; onRemove: () => void }) {
  const [act, setAct] = useState('')
  const options = [
    { value: 'invite', label: m.login === 'active' ? 'Link zum Passwort zurücksetzen senden' : 'Einladung senden' },
    { value: 'lock', label: m.login === 'locked' ? 'Login entsperren' : 'Login sperren' },
    { value: 'remove', label: 'Aus Verein entfernen …' },
  ]
  const go = () => {
    const f = { invite: onInvite, lock: onLock, remove: onRemove }[act]
    if (!f) return
    f()
    setAct('')
  }
  return (
    <div className="row-act">
      <Select label={`Aktion für ${m.name}`} hideLabel value={act} onChange={setAct} placeholder="Aktion wählen" options={options} />
      <button type="button" className="btn" disabled={!act} onClick={go}>Los</button>
    </div>
  )
}

type Lookup = { exists: boolean; name: string | null; clubs: string[] }

function AddMember({ club, onClose }: { club: PlatformClub; onClose: () => void }) {
  const qc = useQueryClient()
  const [email, setEmail] = useState('')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [role, setRole] = useState<MemberRole>('coach')
  const [send, setSend] = useState(true)
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState('')
  const mail = email.trim().toLowerCase()
  const valid = /^\S+@\S+\.\S+$/.test(mail)
  useEffect(() => {
    setLookup(null)
    if (!valid) return
    let live = true
    const t = setTimeout(() => api.lookupAccount(mail).then((r) => live && setLookup(r), () => {}), 400)
    return () => ((live = false), clearTimeout(t))
  }, [mail, valid])
  const existing = lookup?.exists === true
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await api.addPlatformMember(club.id, { email: mail, ...(existing ? {} : { firstName: first.trim(), lastName: last.trim() }), role, send })
      qc.invalidateQueries({ queryKey: ['platform'] })
      if (r.url) setUrl(r.url)
      else onClose()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  if (url) {
    return (
      <>
        <p>Die Person ist Mitglied. Gib ihr diesen Einmal-Link von Hand weiter:</p>
        <CopyLink url={url} />
        <div className="seg"><button type="button" className="btn primary" onClick={onClose}>Fertig</button></div>
      </>
    )
  }
  return (
    <form className="editor" onSubmit={submit}>
      <p className="muted">Zu {club.name}. Gib zuerst die E-Mail ein; GeTu.club prüft, ob es das Konto schon gibt.</p>
      <label>E-Mail<input data-autofocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" maxLength={200} required /></label>
      {existing ? (
        <p role="status">Bestehendes Konto: <strong>{lookup.name}</strong>{lookup.clubs.length > 0 && ` (Mitglied in ${lookup.clubs.join(', ')})`}. Statt einer Einladung geht eine Benachrichtigung raus.</p>
      ) : (
        lookup && <><p className="muted">Neue Person: Sie bekommt eine Einladung und setzt ihr Passwort selbst.</p><NameFields first={first} last={last} setFirst={setFirst} setLast={setLast} /></>
      )}
      <Select label="Rolle" value={role} onChange={(v) => setRole(v as MemberRole)} options={opts(ROLES)} />
      <label className="check"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> {existing ? 'Benachrichtigung jetzt per E-Mail senden' : 'Einladung jetzt per E-Mail senden'}</label>
      <small className="muted">Ohne Häkchen erscheint nach dem Hinzufügen «Link kopieren», zum Weitergeben von Hand.</small>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="seg"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy || !lookup}>{existing ? 'Hinzufügen und benachrichtigen' : 'Hinzufügen und einladen'}</button></div>
    </form>
  )
}

function RoleDialog({ club, m, initial, onClose }: { club: PlatformClub; m: PlatformMember; initial: MemberRole; onClose: () => void }) {
  const qc = useQueryClient()
  const [to, setTo] = useState<MemberRole>(initial)
  const [error, setError] = useState('')
  const save = async () => {
    try {
      await api.patchPlatformMember(club.id, m.personId, { role: to })
      qc.invalidateQueries({ queryKey: ['platform'] })
      onClose()
    } catch (e) {
      setError(errText(e))
    }
  }
  const first = m.name
  return (
    <>
      <p><strong>{m.name}</strong>, {m.email}, in {club.name}. Heute: {ROLE_LABEL[m.role]}.</p>
      <Select label="Neue Rolle" value={to} onChange={(v) => setTo(v as MemberRole)} options={ROLES.filter(([v]) => v !== m.role).map(([value, label]) => ({ value, label }))} />
      <dl className="kv">{ROLES.map(([r, l]) => <Fragment key={r}><dt>{l}</dt><dd>{ROLE_INFO[r]}</dd></Fragment>)}</dl>
      {to === 'club_admin' && <p>Als Vereinsadmin sieht und ändert {first} alle Daten von {club.name}, auch die Logins anderer.</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="seg"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button type="button" className="btn primary" onClick={save}>{to === 'club_admin' ? `Zu Vereinsadmin machen` : 'Rolle ändern'}</button></div>
    </>
  )
}

function RemoveDialog({ club, m, onClose }: { club: PlatformClub; m: PlatformMember; onClose: () => void }) {
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const remove = async () => {
    try {
      await api.removePlatformMember(club.id, m.personId)
      qc.invalidateQueries({ queryKey: ['platform'] })
      onClose()
    } catch (e) {
      setError(errText(e))
    }
  }
  return (
    <>
      <p>{m.name} verliert den Zugang zu {club.name} und wird abgemeldet, falls die Person gerade dort ist.</p>
      <ul className="crit">
        <li>Das Konto bleibt, solange die Person in einem anderen Verein Mitglied ist; sonst wird es gelöscht.</li>
        <li>Was die Person im Verein erfasst hat (Anwesenheit, Hinweise, Protokoll), bleibt mit dem Namen stehen.</li>
        <li>Ist die Person Turner:in einer Gruppe, bleibt dieser Eintrag; nur das Login geht weg.</li>
        <li>Hält die Person noch Einsätze im Trainingsplan, geht das nicht: Zuerst abgeben oder umteilen (der Verein sieht sie unter «Optionen › Trainings»).</li>
      </ul>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="seg"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button type="button" className="btn danger" onClick={remove}>Entfernen</button></div>
    </>
  )
}

// ---- Funktionen ----

export function PlatformFeatures() {
  const club = useClub()
  // Keyed by the saved set, so after a save (or a change elsewhere) the draft starts from what the server holds.
  return <FeaturesForm key={club.features.join()} club={club} />
}

function FeaturesForm({ club }: { club: PlatformClub }) {
  const { msg, run } = useAct()
  const [draft, setDraft] = useState<Feature[]>(club.features)
  const text = changeText(club.features, draft)
  return (
    <>
      <h2>Funktionen von {club.name}</h2>
      <p className="muted">Ausgeschaltet verschwindet eine Funktion für alle Mitglieder des Vereins, im Web und in der App: aus dem Menü, von der Startseite und aus den Optionen. Die Daten bleiben erhalten und sind nach dem Einschalten wieder da.</p>
      <ul className="flist">
        {FEATURES.map((f) => (
          <li key={f} className="card">
            <label className="check frow">
              <input type="checkbox" role="switch" checked={draft.includes(f)} onChange={(e) => setDraft(setFeature(draft, f, e.target.checked))} />
              <span>
                <strong>{FEATURE_LABEL[f]}</strong>{draft.includes(f) !== club.features.includes(f) && <> <span className="chip">geändert</span></>}
                <small className="muted block">{FEATURE_TEXT[f]} {needsText(f)}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="muted sm"><strong>Immer an:</strong> Start, Personen und Logins, Gruppen, Turner:innen, Feedback, System des Vereins.</p>
      {text && (
        <div className="savebar" role="region" aria-label="Änderungen">
          <span>{text}</span>
          <button type="button" className="btn" onClick={() => setDraft(club.features)}>Verwerfen</button>
          <button type="button" className="btn primary" onClick={() => run(() => api.patchPlatformClub(club.id, { features: draft }), 'Gespeichert.')}>Speichern</button>
        </div>
      )}
      <Live msg={msg} />
    </>
  )
}

// ---- Einstellungen ----

export function PlatformSettingsTab() {
  const club = useClub()
  const { msg, run } = useAct()
  const [name, setName] = useState(club.name)
  const [reason, setReason] = useState(club.statusReason ?? '')
  const [err, setErr] = useState('')
  const suspended = club.status === 'suspended'
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(logoProblem(f))
    if (!logoProblem(f)) run(() => api.putPlatformLogo(club.id, f), 'Logo gespeichert.')
  }
  const rename = (e: FormEvent) => {
    e.preventDefault()
    run(() => api.patchPlatformClub(club.id, { name: name.trim() }), 'Gespeichert.')
  }
  const toggle = () => {
    if (!suspended && !confirm(`${club.name} sperren? Kein Mitglied kann den Verein dann noch öffnen.`)) return
    run(() => api.patchPlatformClub(club.id, suspended ? { status: 'active' } : { status: 'suspended', statusReason: reason.trim() || null }), suspended ? 'Verein entsperrt.' : 'Verein gesperrt.')
  }
  return (
    <div className="cards">
      <form className="card" onSubmit={rename}>
        <h2>Name und Logo</h2>
        <p className="muted">Die Vereinsadmins können beides auch selbst ändern («Optionen › Name, Logo, Protokoll»).</p>
        <div className="fields">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required /></label>
          <label>Kürzel<input value={club.slug} disabled /></label>
        </div>
        <small className="muted">Das Kürzel ist fest seit der Erstellung; es steht in gespeicherten Adressen und Lesezeichen.</small>
        <p className="muted">{club.hasLogo ? 'Ein Logo ist hinterlegt.' : 'Noch kein Logo: oben steht der Vereinsname.'} PNG oder SVG, höchstens 1 MB.</p>
        <div className="seg">
          <label className="btn">{club.hasLogo ? 'Logo ersetzen' : 'Logo hochladen'}<input className="sr" type="file" accept="image/png,image/svg+xml" onChange={pick} /></label>
          {club.hasLogo && <button type="button" className="btn danger" onClick={() => run(() => api.deletePlatformLogo(club.id), 'Logo entfernt.')}>Logo entfernen</button>}
          <button className="btn primary" disabled={!name.trim() || name.trim() === club.name}>Speichern</button>
        </div>
        {err && <p role="alert" className="error">{err}</p>}
      </form>
      <section className="card">
        <h2>Status: {suspended ? 'Gesperrt' : 'Aktiv'}</h2>
        <p className="muted">Ein gesperrter Verein lässt sich von keinem Mitglied mehr öffnen; wer gerade drin ist, landet bei der Vereinswahl. Daten, Sicherungen und Logins bleiben. Mitglieder anderer Vereine merken nichts.</p>
        {suspended ? <p>Grund: {club.statusReason || '–'}</p> : <label>Grund (sehen nur Plattform-Admins)<textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></label>}
        {club.deleteAfter && <p className="error">Der letzte Admin hat den Verein gelöscht. Er wird am {stamp(club.deleteAfter)} mit allen Daten gelöscht. «Verein entsperren» bricht das ab.</p>}
        <div className="seg"><button type="button" className={'btn' + (suspended ? ' primary' : ' danger')} onClick={toggle}>{suspended ? 'Verein entsperren' : 'Verein sperren …'}</button></div>
      </section>
      <section className="card">
        <h2>Löschen</h2>
        <p className="muted">Einen Verein mit allen Daten löschen geht nur auf dem Server, mit dem Befehl <code>pnpm club:delete {club.slug}</code>, nach einer Sicherung. Hier bewusst nicht.</p>
      </section>
      <section className="card">
        <h2>Angaben</h2>
        <dl className="kv">
          <dt>Erstellt</dt><dd>{numericDate(club.createdAt)}</dd>
          <dt>Vereinsadmins</dt><dd>{club.admins.map((a) => a.name + (a.pending ? ' (Einladung offen)' : '')).join(', ') || '–'}</dd>
          <dt>Daten</dt><dd>{club.memberCount} {club.memberCount === 1 ? 'Mitglied' : 'Mitglieder'} mit Login</dd>
          <dt>Letzte Anmeldung</dt><dd>{club.lastLoginAt ? stamp(club.lastLoginAt) : '–'}</dd>
        </dl>
        <Link className="link" to={`/plattform/system/protokoll?verein=${club.id}`}>Plattform-Protokoll zu diesem Verein</Link>
      </section>
      <Live msg={msg} />
    </div>
  )
}
