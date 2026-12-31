import { FormEvent, useEffect, useState } from 'react'
import { Navigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api, ApiError, auditQuery, Me, PlatformArea, PlatformAuditFilter, PlatformSettings } from './api'
import { errText, Live, useAct } from './act'
import { opts, Select } from './Select'
import { KIND_LABEL, newCount, safePath, shorten } from './mail'
import { Segmented } from './Segmented'
import { BackupTable, MAIL_HINT, MailBlock, Num, num, SettingsCard, StatusCard, TestMail, txt } from './SystemAdmin'
import { SubNav } from './platformUi'
import { FEEDBACK_PK, loadSodium, unb64, wipe } from './crypto/keys'
import { feedbackSecret, openFeedbackBox } from './crypto/support'
import { numericDate, stamp } from './dates'

const AREAS: [PlatformArea, string][] = [['clubs', 'Vereine'], ['members', 'Mitglieder'], ['features', 'Funktionen'], ['admins', 'Plattform-Admins'], ['system', 'System'], ['backup', 'Sicherung']]

const TABS: [string, string][] = [['status', 'Status'], ['sicherung', 'Sicherung'], ['sicherheit', 'Anmelden'], ['email', 'E-Mail'], ['admins', 'Plattform-Admins'], ['feedback', 'Feedback'], ['protokoll', 'Protokoll']]

/** `/plattform/system/:tab`: what holds for all clubs, one section per tab. */
export function PlatformSystem() {
  const settings = useQuery({ queryKey: ['platform', 'settings'], queryFn: api.platformSettings })
  const { msg, run } = useAct()
  const [busy, setBusy] = useState(false)
  const s = settings.data
  const tab = useParams().tab
  if (!TABS.some(([t]) => t === tab)) return <Navigate to="/plattform/system/status" replace />
  return (
    <>
      <h1>System</h1>
      <p className="muted">Was für alle Vereine gilt: Server, Sicherungen, Anmelderegeln, E-Mail-Versand, Plattform-Admins.</p>
      {settings.isError && <p role="alert" className="error">Die Einstellungen konnten nicht geladen werden.</p>}
      <SubNav label="System" tabs={TABS.map(([t, l]) => [`/plattform/system/${t}`, l])}>
      <div className="cards one">
        {tab === 'status' && <StatusCard />}
        {s && (
          <>
            <SettingsCard hidden={tab !== 'sicherung'} s={s} patch={api.patchPlatformSettings} title="Datensicherung" hint="Eine Sicherung enthält die ganze Datenbank, alle Vereine. Wiederherstellen geschieht bewusst nicht hier, sondern durch den Betreiber auf dem Server. «Jetzt sichern» macht höchstens alle 5 Minuten eine neue Datei."
              parse={(f) => ({ backupEnabled: f.get('backupEnabled') === 'on', backupTime: txt(f, 'backupTime'), backupKeepDays: num(f, 'backupKeepDays') })}
              extra={<button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); await run(api.createBackup, 'Sicherung erstellt.'); setBusy(false) }}>{busy ? 'Sichern …' : 'Jetzt sichern'}</button>}>
              {(s) => (
                <>
                  <div className="fields">
                    <label className="check"><input name="backupEnabled" type="checkbox" defaultChecked={s.backupEnabled} /> Täglich automatisch sichern</label>
                    <label>Uhrzeit<input name="backupTime" type="time" defaultValue={s.backupTime} required /></label>
                    <Num name="backupKeepDays" label="Aufbewahren (Tage)" value={s.backupKeepDays} min={1} max={365} />
                  </div>
                  <BackupTable />
                </>
              )}
            </SettingsCard>
            <SettingsCard hidden={tab !== 'sicherheit'} s={s} patch={api.patchPlatformSettings} title="Anmelden und Sicherheit" hint="Gilt für alle Konten, in allen Vereinen."
              parse={(f) => ({ sessionDays: num(f, 'sessionDays'), maxFailedLogins: num(f, 'maxFailedLogins'), lockMinutes: num(f, 'lockMinutes'), passwordMinLength: num(f, 'passwordMinLength'), inviteDays: num(f, 'inviteDays') })}
              extra={<button type="button" className="btn danger" onClick={() => confirm('Alle anderen Personen in allen Vereinen abmelden? Deine eigene Sitzung bleibt bestehen. Alle API-Schlüssel werden ungültig, auch deine.') && run(api.revokeAllSessions, (r) => `${r.removed} Sitzungen abgemeldet.`)}>Alle abmelden, alle Vereine</button>}>
              {(s) => (
                <div className="fields roomy">
                  <Num name="sessionDays" label="Sitzung läuft ab nach (Tage)" value={s.sessionDays} min={1} max={365} />
                  <Num name="maxFailedLogins" label="Sperre nach Fehlversuchen" value={s.maxFailedLogins} min={1} max={100} />
                  <Num name="lockMinutes" label="Dauer der Sperre (Minuten)" value={s.lockMinutes} min={1} max={1440} />
                  <Num name="passwordMinLength" label="Passwort, Mindestlänge" value={s.passwordMinLength} min={8} max={128} />
                  <Num name="inviteDays" label="Einmal-Link gültig (Tage)" value={s.inviteDays} min={1} max={90} />
                </div>
              )}
            </SettingsCard>
            <SettingsCard hidden={tab !== 'sicherheit'} s={s} patch={api.patchPlatformSettings} title="Datenschutz und Registrierung" hint="Versionen der Texte unter «Rechtliches» in der Hilfe. Leer heisst: noch keine."
              parse={(f) => ({ privacyVersion: txt(f, 'privacyVersion') || null, clubTermsVersion: txt(f, 'clubTermsVersion') || null, registrationEnabled: f.get('registrationEnabled') === 'on', androidTestGroupUrl: txt(f, 'androidTestGroupUrl'), androidTestUrl: txt(f, 'androidTestUrl'), iosTestUrl: txt(f, 'iosTestUrl') })}>
              {(s) => <Registration s={s} />}
            </SettingsCard>
            <SettingsCard hidden={tab !== 'email'} s={s} patch={api.patchPlatformSettings} title="E-Mail-Versand" hint={MAIL_HINT}
              parse={(f) => ({ webmasterEmail: txt(f, 'webmasterEmail'), resetMinutes: num(f, 'resetMinutes'), passwordResetEnabled: f.get('passwordResetEnabled') === 'on', privacyUrl: txt(f, 'privacyUrl') })}
              extra={<TestMail />}>
              {(s) => (
                <>
                  <MailBlock />
                  <div className="fields roomy">
                    <label>Webmaster (erhält Feedback und Fehlermeldungen)<input name="webmasterEmail" type="email" defaultValue={s.webmasterEmail} maxLength={200} autoCapitalize="none" /></label>
                    <Num name="resetMinutes" label="Link «Passwort vergessen» gültig (Minuten)" value={s.resetMinutes} min={5} max={1440} />
                    <label className="check"><input name="passwordResetEnabled" type="checkbox" defaultChecked={s.passwordResetEnabled} /> «Passwort vergessen?» auf der Anmeldeseite anbieten</label>
                    <label>Link zur Datenschutzerklärung (Anmeldeseite)<input name="privacyUrl" type="url" defaultValue={s.privacyUrl} maxLength={500} placeholder="https://…" /></label>
                  </div>
                </>
              )}
            </SettingsCard>
          </>
        )}
      </div>
      {tab === 'admins' && <Admins />}
      {tab === 'feedback' && <PlatformFeedback />}
      {tab === 'protokoll' && <PlatformLog />}
      </SubNav>
      <Live msg={msg} />
    </>
  )
}

/** The agreement versions and self-registration (ADR 0026 §4): it opens only with both versions saved and mail on the server. */
function Registration({ s }: { s: PlatformSettings }) {
  const mail = useQuery({ queryKey: ['mailStatus'], queryFn: api.mailStatus })
  const missing = [!s.privacyVersion && 'die Version der Datenschutzvereinbarung', !s.clubTermsVersion && 'die Version der Vereinsverträge', mail.data?.state === 'off' && 'der E-Mail-Versand auf dem Server'].filter(Boolean)
  return (
    <div className="fields roomy">
      <label>Version der Datenschutzvereinbarung<input name="privacyVersion" defaultValue={s.privacyVersion ?? ''} maxLength={40} />
        <small className="muted">Sobald du eine neue Version speicherst, muss jedes Mitglied den Text beim nächsten Zugriff annehmen. Die Apps mit diesem Bildschirm müssen vorher verteilt sein.</small></label>
      <label>Version der Vereinsverträge<input name="clubTermsVersion" defaultValue={s.clubTermsVersion ?? ''} maxLength={40} />
        <small className="muted">Auftragsbearbeitungsvertrag und Nutzungsbedingungen, die ein neuer Verein annimmt.</small></label>
      <label className="check"><input name="registrationEnabled" type="checkbox" defaultChecked={s.registrationEnabled} /> Neue Vereine können sich registrieren</label>
      {missing.length > 0 && <p className="muted">Damit die Registrierung offen ist, fehlt noch: {missing.join(', ')}.</p>}
      <label>Google-Gruppe der Testpersonen<input name="androidTestGroupUrl" type="url" pattern="https://.*" defaultValue={s.androidTestGroupUrl} maxLength={500} placeholder="https://…" /></label>
      <label>Play Store: Link zum geschlossenen Test<input name="androidTestUrl" type="url" pattern="https://.*" defaultValue={s.androidTestUrl} maxLength={500} placeholder="https://…" /></label>
      <label>TestFlight: öffentlicher Link<input name="iosTestUrl" type="url" pattern="https://.*" defaultValue={s.iosTestUrl} maxLength={500} placeholder="https://…" /></label>
    </div>
  )
}

function Admins() {
  const me = useOutletContext<Me>()
  const q = useQuery({ queryKey: ['platform', 'admins'], queryFn: api.platformAdmins })
  const { msg, run } = useAct()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.addPlatformAdmin(email.trim())
      setEmail('')
      run(async () => {}, 'Plattform-Admin hinzugefügt.')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? 'Zu dieser E-Mail gibt es kein GeTu.club-Konto.' : errText(err))
    }
  }
  return (
    <section className="card">
      <h2>Plattform-Admins</h2>
      <p className="muted">Plattform-Admins sehen diesen Bereich. In einen Verein kommen sie nur, wenn sie dort Mitglied sind. Hinzufügen geht nur für ein bestehendes GeTu.club-Konto (per E-Mail).</p>
      <form className="fields gap-b" onSubmit={add}>
        <label>E-Mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" maxLength={200} required /></label>
        <button className="btn">Plattform-Admin hinzufügen</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="scroll">
        <table className="plan edit-table wide mid left stack">
          <thead><tr>{['Name', 'E-Mail', 'Mitglied in', 'Seit', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {(q.data ?? []).map((a) => (
              <tr key={a.accountId}>
                <th scope="row">{a.name}{a.email === me.email && ' (Du)'}</th>
                <td>{a.email ?? '–'}</td>
                <td>{a.clubs.join(', ') || '–'}</td>
                <td>{numericDate(a.since)}</td>
                <td><button type="button" className="link" onClick={() => confirm(`${a.name} als Plattform-Admin entfernen?`) && run(() => api.removePlatformAdmin(a.accountId), 'Entfernt.')}>Entfernen</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted sm">Die oder der letzte Plattform-Admin kann nicht entfernt werden, auch nicht sich selbst.</p>
      <Live msg={msg} />
    </section>
  )
}

function PlatformLog() {
  const [params] = useSearchParams()
  const [f, setF] = useState<PlatformAuditFilter>({ clubId: params.get('verein') ?? undefined })
  const clubs = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  const log = useInfiniteQuery({ queryKey: ['platform', 'audit', f], queryFn: ({ pageParam }) => api.platformAudit(f, pageParam), initialPageParam: undefined as string | undefined, getNextPageParam: (p) => p.nextCursor ?? undefined })
  const set = (k: string, v: string) => setF({ ...f, [k]: v || undefined })
  const rows = log.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <section className="card">
      <h2>Plattform-Protokoll</h2>
      <p className="muted">Alles, was Plattform-Admins tun, und was das System für alle Vereine tut. Einträge lassen sich nicht ändern oder löschen.</p>
      <div className="fields">
        <Select label="Verein" value={f.clubId ?? ''} onChange={(v) => set('clubId', v)} options={[{ value: '', label: 'Alle Vereine' }, ...(clubs.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <Select label="Bereich" value={f.area ?? ''} onChange={(v) => set('area', v)} options={[{ value: '', label: 'Alle Bereiche' }, ...opts(AREAS)]} />
        <label>Von<input type="date" value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
        <label>Bis<input type="date" value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
      </div>
      {log.isError && <p role="alert" className="error">Das Protokoll konnte nicht geladen werden.</p>}
      <div className="scroll">
        <table className="plan edit-table wide stack">
          <thead><tr>{['Zeit', 'Person', 'Verein', 'Bereich', 'Was'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.id}><td style={{ whiteSpace: 'nowrap' }}>{stamp(r.at)}</td><td>{r.actor}</td><td>{r.clubName ?? '–'}</td><td>{AREAS.find(([k]) => k === r.area)?.[1]}</td><td>{r.text}</td></tr>)}
            {!log.isLoading && rows.length === 0 && <tr><td colSpan={5} className="muted">Keine Einträge.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="seg" style={{ justifyContent: 'space-between' }}>
        {log.hasNextPage ? <button className="link" onClick={() => log.fetchNextPage()} disabled={log.isFetchingNextPage}>Ältere Einträge laden</button> : <span />}
        <a className="link" href={`/api/v2/platform/audit.csv?${auditQuery(f)}`}>Als CSV herunterladen</a>
      </div>
    </section>
  )
}

/** All feedback of all clubs, read only; «erledigt» stays in the club's own admin. */
function PlatformFeedback() {
  const [f, setF] = useState<{ clubId?: string; status?: string }>({})
  const clubs = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  const q = useQuery({ queryKey: ['platform', 'feedback', f], queryFn: () => api.platformFeedback(f) })
  const rows = q.data ?? []
  // The feedback secret key lives only in this component: leaving the tab forgets it.
  const [sk, setSk] = useState<Uint8Array | null>(null)
  useEffect(() => () => { if (sk) wipe(sk) }, [sk])
  const textOf = (r: (typeof rows)[number]) => {
    if (!r.textSealed) return r.text
    if (!sk) return null
    try {
      return new TextDecoder().decode(openFeedbackBox(unb64(r.textSealed), sk))
    } catch {
      return 'Nicht lesbar.'
    }
  }
  return (
    <section className="card">
      <div className="row"><h2>Feedback</h2>{newCount(rows) > 0 && <span className="chip">{newCount(rows)} neu</span>}</div>
      <p className="muted">Rückmeldungen aus allen Vereinen, neueste zuerst (höchstens 200). Der Webmaster erhält dazu eine E-Mail. Erledigt markieren können die Vereinsadmins im jeweiligen Verein.</p>
      <div className="fields gap-b">
        <Select label="Verein" value={f.clubId ?? ''} onChange={(v) => setF({ ...f, clubId: v || undefined })} options={[{ value: '', label: 'Alle Vereine' }, ...(clubs.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <Segmented label="Status" value={f.status ?? ''} onChange={(v) => setF({ ...f, status: v || undefined })} options={[{ value: '', label: 'Alle' }, { value: 'new', label: 'Neu' }, { value: 'done', label: 'Erledigt' }]} />
      </div>
      {FEEDBACK_PK && !sk && <FeedbackUnlock onKey={setSk} />}
      {q.isError && <p role="alert" className="error">Das Feedback konnte nicht geladen werden.</p>}
      <div className="scroll">
        <table className="plan edit-table wide mid left stack">
          <thead><tr>{['Zeit', 'Verein', 'Von', 'Art', 'Seite', 'Text', 'Status'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => {
              const text = textOf(r)
              return (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{stamp(r.at)}</td>
                <td>{r.clubName}</td>
                <td>{r.person?.name ?? '–'}</td>
                <td>{KIND_LABEL[r.kind]}</td>
                <td>{!r.page ? <span className="muted">–</span> : safePath(r.page.path) ? <a href={r.page.path}>{r.page.title || r.page.path}</a> : r.page.title || r.page.path}</td>
                <td title={text ?? undefined}>{text === null ? <span className="muted">Gesperrt</span> : text.length > 80 ? <details><summary>{shorten(text)}</summary>{text}</details> : text}{r.hasScreenshot && <Screenshot clubId={r.clubId} id={r.id} sk={sk} />}</td>
                <td>{r.status === 'new' ? <span className="chip">Neu</span> : <span className="chip none">Erledigt</span>}</td>
              </tr>
              )
            })}
            {q.isSuccess && rows.length === 0 && <tr><td colSpan={7} className="muted">Noch kein Feedback.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** A sealed screenshot comes as `application/octet-stream`; null means it needs the feedback key first. */
export async function openShot(shot: Blob, sk: Uint8Array | null) {
  if (shot.type !== 'application/octet-stream') return shot
  return sk ? new Blob([openFeedbackBox(new Uint8Array(await shot.arrayBuffer()), sk) as BlobPart]) : null
}

function Screenshot({ clubId, id, sk }: { clubId: string; id: string; sk: Uint8Array | null }) {
  const [shot, setShot] = useState<Blob | null>(null)
  const [src, setSrc] = useState('')
  const [error, setError] = useState('')
  const load = () => api.platformFeedbackScreenshot(clubId, id).then((b) => { setError(''); setShot(b) }, () => setError('Das Bildschirmfoto konnte nicht geladen werden.'))
  useEffect(() => {
    if (!shot) return
    let url = ''
    let gone = false
    openShot(shot, sk).then((img) => {
      if (gone) return
      if (img) setSrc(url = URL.createObjectURL(img))
      setError(img ? '' : FEEDBACK_PK ? 'Gib zuerst den geheimen Feedback-Schlüssel ein.' : 'Diese Version hat keinen Feedback-Schlüssel und kann das Bildschirmfoto nicht öffnen.')
    }, () => { if (!gone) setError('Bildschirmfoto nicht lesbar.') })
    return () => { gone = true; if (url) URL.revokeObjectURL(url); setSrc('') }
  }, [shot, sk])
  return (
    <div>
      <small className="muted block">mit Bildschirmfoto</small>
      {src ? <img src={src} alt="Bildschirmfoto zum Feedback" style={{ maxWidth: '100%' }} /> : <button type="button" className="link" onClick={load}>Bildschirmfoto ansehen</button>}
      {error && <p role="alert" className="error">{error}</p>}
    </div>
  )
}

function FeedbackUnlock({ onKey }: { onKey: (sk: Uint8Array) => void }) {
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    await loadSodium()
    const sk = feedbackSecret(typed)
    if (sk) onKey(sk)
    else setError('Der Schlüssel ist falsch abgetippt oder gehört nicht zum Feedback-Schlüssel.')
  }
  return (
    <form className="fields gap-b" onSubmit={submit}>
      <label>Geheimer Feedback-Schlüssel<input type="password" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} required /></label>
      <button className="btn">Nachrichten entsperren</button>
      <p className="muted small">Gesperrte Nachrichten liest du nur mit diesem Schlüssel. Er bleibt, bis du diese Ansicht verlässt, und wird nicht gespeichert.</p>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}
