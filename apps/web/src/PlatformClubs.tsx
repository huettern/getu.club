import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, CreatedClub, Feature, PlatformClub } from './api'
import { errText } from './act'
import { initials } from './club'
import { FEATURES, FEATURE_LABEL, setFeature } from './features'
import { NameFields } from './NameFields'
import { Segmented } from './Segmented'
import { SLUG, slugify } from './slug'
import { CopyLink, FEATURE_TEXT, needsText } from './platformUi'
import { numericDate, stamp } from './dates'

const SHORT: Record<Feature, string> = { trainingsplan: 'Plan', attendance: 'Anw.', elements: 'Elem.', lists: 'Übg.', contests: 'Wett.' }

/** Route `/plattform`: all clubs. */
export function PlatformClubs() {
  const q = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  const [find, setFind] = useState('')
  const [status, setStatus] = useState('all')
  const all = q.data ?? []
  const active = all.filter((c) => c.status === 'active').length
  const needle = find.trim().toLowerCase()
  const rows = all.filter((c) => (status === 'all' || c.status === status) && (!needle || c.name.toLowerCase().includes(needle) || c.slug.includes(needle)))
  return (
    <>
      <div className="row">
        <h1>Vereine</h1>
        <Link className="btn primary" to="/plattform/vereine/neu">Verein erstellen</Link>
      </div>
      <p className="muted">Alle Vereine auf GeTu.club. Hier legst du Vereine an, verwaltest ihre Mitglieder mit Login und Rollen und schaltest Funktionen pro Verein ein oder aus.</p>
      {q.isError && <p role="alert" className="error">Die Vereine konnten nicht geladen werden.</p>}
      <div className="tiles">
        <div className="card"><span className="lab">Vereine</span><strong className="big">{all.length}</strong><small className="muted">{active} aktiv · {all.length - active} gesperrt</small></div>
        <div className="card"><span className="lab">Mitgliedschaften mit Login</span><strong className="big">{all.reduce((n, c) => n + c.memberCount, 0)}</strong><small className="muted">Summe über alle Vereine</small></div>
        <div className="card"><span className="lab">Offene Einladungen</span><strong className="big">{all.reduce((n, c) => n + c.openInvites, 0)}</strong><small className="muted">noch nicht eingelöst</small></div>
      </div>
      <div className="fields gap-b">
        <label>Verein suchen<input type="search" value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <Segmented label="Status" value={status} onChange={setStatus} options={[
          { value: 'all', label: `Alle ${all.length}` }, { value: 'active', label: `Aktiv ${active}` }, { value: 'suspended', label: `Gesperrt ${all.length - active}` },
        ]} />
      </div>
      <div className="scroll">
        <table className="plan edit-table wide stack">
          <thead><tr>{['Verein', 'Status', 'Mitglieder', 'Vereinsadmins', 'Funktionen', 'Erstellt', 'Letzte Anmeldung', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((c) => <ClubRow key={c.id} c={c} />)}
            {q.isSuccess && rows.length === 0 && <tr><td colSpan={8} className="muted">Keine Vereine.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted sm">«Mitglieder» zählt Personen mit Login (Leitung, Hauptleitung, Vereinsadmin), keine Turner:innen. Funktionen: Plan = Trainingsplan, Anw. = Anwesenheit, Elem. = Elemente, Übg. = Übungen und Listen.</p>
    </>
  )
}

function ClubRow({ c }: { c: PlatformClub }) {
  return (
    <tr>
      <th scope="row"><span className="tile sm" aria-hidden="true">{initials(c.name)}</span> <Link to={`/plattform/vereine/${c.slug}`}>{c.name}</Link><small className="muted block">{c.slug}</small></th>
      <td>{c.status === 'active' ? <span className="chip">Aktiv</span> : <span className="chip locked">Gesperrt</span>}</td>
      <td>{c.memberCount}</td>
      <td>{c.admins.map((a) => a.name).join(', ') || '–'}{c.admins.some((a) => a.pending) && <small className="muted block">Einladung offen</small>}</td>
      <td>{FEATURES.map((f) => <span key={f} className={'chip' + (c.features.includes(f) ? '' : ' none')} title={FEATURE_LABEL[f]}>{SHORT[f]}{c.features.includes(f) ? '' : ' aus'}</span>)}</td>
      <td>{numericDate(c.createdAt)}</td>
      <td>{c.lastLoginAt ? stamp(c.lastLoginAt) : '–'}</td>
      <td><Link className="link" to={`/plattform/vereine/${c.slug}`}>Öffnen</Link></td>
    </tr>
  )
}

type Lookup = { exists: boolean; name: string | null; clubs: string[] }

/** Route `/plattform/vereine/neu`: the form for a new club. */
export function PlatformNewClub() {
  const qc = useQueryClient()
  const clubs = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [touched, setTouched] = useState(false)
  const [email, setEmail] = useState('')
  const [adminFirst, setAdminFirst] = useState('')
  const [adminLast, setAdminLast] = useState('')
  const [features, setFeatures] = useState<Feature[]>(FEATURES)
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [taken, setTaken] = useState<string[]>([]) // Slugs the server has refused.
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<CreatedClub | null>(null)
  const shown = touched ? slug : slugify(name)
  const clash = taken.includes(shown) || !!clubs.data?.some((c) => c.slug === shown)
  const mail = email.trim().toLowerCase()
  // Debounced account lookup. An answer for an older address is dropped.
  useEffect(() => {
    setLookup(null)
    if (!/^\S+@\S+\.\S+$/.test(mail)) return
    let live = true
    const t = setTimeout(() => api.lookupAccount(mail).then((r) => live && setLookup(r), () => {}), 400)
    return () => ((live = false), clearTimeout(t))
  }, [mail])
  const existing = lookup?.exists === true
  const ready = name.trim() && SLUG.test(shown) && !clash && /^\S+@\S+\.\S+$/.test(mail) && lookup && (existing || (adminFirst.trim() && adminLast.trim()))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      setCreated(await api.createPlatformClub({ slug: shown, name: name.trim(), adminEmail: mail, ...(existing ? {} : { adminFirstName: adminFirst.trim(), adminLastName: adminLast.trim() }), features }))
      qc.invalidateQueries({ queryKey: ['platform'] })
    } catch (err) {
      const msg = errText(err)
      if (msg.startsWith('Dieses Kürzel')) setTaken([...taken, shown])
      else setError(msg)
    } finally {
      setBusy(false)
    }
  }
  if (created) {
    return (
      <>
        <h1>Verein erstellt</h1>
        <section className="card" role="status">
          <h2>{created.name}</h2>
          <p>{created.inviteUrl ? 'Die Einladung ist unterwegs, sobald der Mailversand eingeschaltet ist. Hier ist der Einmal-Link, falls du ihn von Hand weitergeben willst:' : 'Das bestehende Konto ist jetzt Mitglied und Vereinsadmin und bekommt eine Benachrichtigung.'}</p>
          {created.inviteUrl && <CopyLink url={created.inviteUrl} />}
          <div className="seg"><Link className="btn primary" to={`/plattform/vereine/${created.slug}/mitglieder`}>Zum Verein</Link><Link className="btn" to="/plattform">Zu allen Vereinen</Link></div>
        </section>
      </>
    )
  }
  return (
    <>
      <p><Link to="/plattform">‹ Vereine</Link></p>
      <h1>Neuer Verein</h1>
      <p className="muted">Der Verein startet leer: keine Trainings, keine Turner:innen, kein Elemente-Katalog. Den Rest richtet die oder der Vereinsadmin selbst ein.</p>
      <form className="cols" onSubmit={submit}>
        <div className="colmain">
          <section className="card">
            <h2>Verein</h2>
            <div className="fields">
              <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus /></label>
              <label>Kürzel<input value={shown} onChange={(e) => (setTouched(true), setSlug(e.target.value.toLowerCase()))} maxLength={40} aria-invalid={clash || (!!shown && !SLUG.test(shown))} required /></label>
            </div>
            <small className="muted">Wird aus dem Namen vorgeschlagen. 2–40 Zeichen: Kleinbuchstaben, Ziffern, Bindestrich. Steht nach dem Login in Adressen und lässt sich später nicht ändern.</small>
            {clash && <p role="alert" className="error">Das Kürzel «{shown}» ist schon vergeben. Wähle ein anderes.</p>}
          </section>
          <section className="card">
            <h2>Erste:r Vereinsadmin</h2>
            <p className="muted">Diese Person bekommt eine E-Mail und richtet den Verein ein. Weitere Mitglieder fügst du danach hinzu, oder sie oder er selbst.</p>
            <div className="fields">
              <label>E-Mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" maxLength={200} required /></label>
              {existing ? <label>Name<input value={lookup.name ?? ''} disabled readOnly /></label> : <NameFields first={adminFirst} last={adminLast} setFirst={setAdminFirst} setLast={setAdminLast} />}
            </div>
            {existing ? (
              <p role="status">Zu dieser E-Mail gibt es schon ein GeTu.club-Konto: <strong>{lookup.name}</strong>{lookup.clubs.length > 0 && ` (Mitglied in ${lookup.clubs.join(', ')})`}. Die Person wird Mitglied und Vereinsadmin im neuen Verein und bekommt eine Benachrichtigung, kein neues Passwort.</p>
            ) : (
              <small className="muted">Kommt vom bestehenden Konto. Bei einer neuen E-Mail gibst du hier den Namen ein; die Person bekommt dann eine Einladung.</small>
            )}
          </section>
          <section className="card">
            <h2>Funktionen</h2>
            <p className="muted">Später unter «Funktionen» des Vereins änderbar.</p>
            {FEATURES.map((f) => (
              <label key={f} className="check frow">
                <input type="checkbox" checked={features.includes(f)} onChange={(e) => setFeatures(setFeature(features, f, e.target.checked))} />
                <span><strong>{FEATURE_LABEL[f]}</strong><small className="muted block">{FEATURE_TEXT[f]} {needsText(f)}</small></span>
              </label>
            ))}
          </section>
        </div>
        <aside className="card colside">
          <h2>Zusammenfassung</h2>
          <dl className="kv">
            <dt>Verein</dt><dd>{name.trim() || '–'}</dd>
            <dt>Kürzel</dt><dd>{shown || '–'}</dd>
            <dt>Vereinsadmin</dt><dd>{existing ? `${lookup.name}, bestehendes Konto` : `${adminFirst} ${adminLast}`.trim() || mail || '–'}</dd>
            <dt>Funktionen</dt><dd>{features.length === FEATURES.length ? `alle ${FEATURES.length} an` : features.map((f) => FEATURE_LABEL[f]).join(', ') || 'keine'}</dd>
          </dl>
          <p className="muted sm">Wird im Plattform-Protokoll vermerkt.</p>
          {error && <p role="alert" className="error">{error}</p>}
          <div className="seg"><Link className="btn" to="/plattform">Abbrechen</Link><button className="btn primary" disabled={!ready || busy}>{existing ? 'Erstellen und benachrichtigen' : 'Erstellen und einladen'}</button></div>
        </aside>
      </form>
    </>
  )
}
