import { FormEvent, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Me } from './api'
import { RosterError } from './crypto/roster'
import { type ClubCtx, loadClub, newKeyAfterReset, newSheet, ownKeyWarning, settleKeys, sheetSaved, unlockWithPassword, unlockWithSheet } from './crypto/flow'
import { fingerprint } from './crypto/keys'
import { keySession, setKeyState, useKeyState } from './crypto/store'
import { Sheet } from './Sheet'
import { HelpLink, WithHelp } from './Help'
import { keyTasks } from './keyTasks'

/** The club's verified roster, keys and the admin's todo; only while this tab has the account key open. Fails with a RosterError for a fork or a bad chain. */
export function useClub(me: Me) {
  const { acct, fields } = useKeyState()
  const qc = useQueryClient()
  // Answers fetched before the club keys were open show plaintext; they are read again once the set of keys changes.
  const opened = fields && [...fields.held.keys(), ...fields.readOnly].sort().join()
  useEffect(() => void (opened !== undefined && qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'club-keys' })), [opened, qc])
  return useQuery({ queryKey: ['club-keys', me.club?.id, acct?.accountId], queryFn: () => loadClub(me), enabled: !!acct && !!me.club && me.roles.length > 0, retry: false })
}

/** The club admin's open tasks (keyTasks.ts); none while the key is locked, since the client cannot know them then. */
export function useKeyTasks(me: Me) {
  const { acct, fields } = useKeyState()
  // Read from the cache only: `useClub` loads the club, and each further caller of it reads every other query again.
  const q = useQuery<ClubCtx>({ queryKey: ['club-keys', me.club?.id, acct?.accountId], queryFn: () => loadClub(me), enabled: false })
  const club = acct && me.roles.includes('club_admin') && !(q.error instanceof RosterError) ? q.data : undefined
  const reseal = useQuery({ queryKey: ['reseal', me.club?.id], queryFn: () => api.reseal(1), enabled: !!club?.roster.head, retry: false })
  // A new club sheet opens only what this admin holds, so every current key has to be open here.
  const clubOpen = !!club && !club.readOnly.length && !!fields?.bk && [1, 2, 3].every((s) => fields.current.has(s))
  const remaining = reseal.data && reseal.data.remaining + reseal.data.items.length
  return { tasks: club ? keyTasks({ ...club, clubOpen }, remaining) : [], clubOpen, reseal }
}

/** The sheet text as a QR code; the generator is a lazy chunk. Trusted SVG from our own encoder, not from input markup. */
function Qr({ text }: { text: string }) {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    import('qrcode-generator').then(({ default: qr }) => {
      const q = qr(0, 'M')
      q.addData(text)
      q.make()
      setSvg(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }))
    })
  }, [text])
  return <div className="sheet-qr" role="img" aria-label="QR-Code des Blatts" dangerouslySetInnerHTML={{ __html: svg }} />
}

const UPGRADE: Record<string, string> = {
  upgrade: 'Dein Konto hat noch ein altes Passwort. Wir haben dir eine E-Mail mit einem Link geschickt, über den du ein neues setzt.',
  upgrade_no_mail: 'Dein Konto hat noch ein altes Passwort. Bitte einen Admin, dir unter «Personen und Logins» mit «Passwort zurücksetzen» einen Link zu geben.',
}
const isUpgrade = (text: string) => Object.values(UPGRADE).includes(text)

export const unlockError = (e: unknown) =>
  e instanceof ApiError && (e.code === 'login_locked' || e.code === 'rate_limited') ? 'Zu viele Versuche. Warte kurz und versuche es nochmals.'
    : e instanceof Error && e.message === 'bad_sheet' ? 'Das Blatt stimmt nicht. Prüfe die Zeichen und die letzten zwei.'
      : e instanceof Error && UPGRADE[e.message] ? UPGRADE[e.message]
        : 'Das hat nicht geklappt. Prüfe dein Passwort oder dein Blatt.'

/** Opens the key again after a reload, with the password or the recovery sheet; after a password reset only the sheet works. */
export function UnlockForm({ me, submitLabel = 'Entsperren' }: { me: Me; submitLabel?: string }) {
  const errId = useId()
  const { recoveryNeeded, pending } = useKeyState()
  const askPassword = recoveryNeeded && !pending
  const [bySheet, setBySheet] = useState(false)
  const byPassword = !(recoveryNeeded || bySheet)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setErr('')
    try {
      await f()
    } catch (e) {
      setErr(unlockError(e))
    }
    setBusy(false)
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const v = String(f.get('v'))
    return run(() => (byPassword ? unlockWithPassword(me, v) : unlockWithSheet(me, v, String(f.get('pw') ?? ''))))
  }
  const newKey = (form: HTMLFormElement) => {
    const password = String(new FormData(form).get('pw') ?? '')
    if (askPassword && !password) return setErr('Gib zuerst dein neues Passwort ein.')
    const back = me.roles.includes('club_admin')
      ? 'Die Vereinsschlüssel bekommst du danach mit dem Wiederherstellungsblatt des Vereins (Seite «Schlüssel») oder von einem anderen Admin zurück.'
      : 'Ein Admin muss dir danach die Vereinsschlüssel neu freigeben.'
    if (confirm(`Ohne das Blatt bekommst du neue Schlüssel. ${back} Fortfahren?`)) run(() => newKeyAfterReset(me, password))
  }
  return (
    <form className="auth-form" onSubmit={submit}>
      {recoveryNeeded && <p>Du hast ein neues Passwort gesetzt. Um deine Schlüssel zu öffnen, brauchst du dein Wiederherstellungsblatt.</p>}
      <label>{byPassword ? 'Login-Passwort' : 'Wiederherstellungsblatt (alle Zeichen)'}<input data-autofocus name="v" type={byPassword ? 'password' : 'text'} autoComplete={byPassword ? 'current-password' : 'off'} autoCapitalize="none" spellCheck={false} required aria-describedby={errId} /></label>
      {askPassword && <label>Dein neues Passwort<input name="pw" type="password" autoComplete="current-password" required /></label>}
      <p id={errId} role="alert" className="error">{err}{isUpgrade(err) && <> <HelpLink id="altes-passwort" /></>}</p>
      <button className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : submitLabel}</button>
      {!recoveryNeeded && (
        <p className="unlock-alt muted">{byPassword && 'Passwort neu gesetzt? '}<button type="button" className="link" onClick={() => setBySheet(byPassword)}>{byPassword ? 'Mit dem Wiederherstellungsblatt entsperren' : 'Mit dem Passwort entsperren'}</button></p>
      )}
      {recoveryNeeded && (
        <button type="button" className="btn" disabled={busy} onClick={(e) => newKey(e.currentTarget.form!)}>
          Ich habe das Blatt nicht mehr
        </button>
      )}
    </form>
  )
}

export function useNewSheet(me: Me) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const sheet = async () => {
    if (!confirm('Neues Wiederherstellungsblatt erstellen? Das alte Blatt funktioniert danach nicht mehr.')) return
    setBusy(true)
    setErr('')
    try {
      await newSheet(me)
    } catch {
      setErr('Das hat nicht geklappt. Versuche es nochmals.')
    }
    setBusy(false)
  }
  return { busy, err, sheet }
}

/** The account's own key in the platform area's «Konto» menu: the fingerprint of the signing key (from the unlocked key and not from the server, so an admin can compare it in person before approving) and a new recovery sheet. */
export function OwnKey({ me }: { me: Me }) {
  const { acct } = useKeyState()
  const { busy, err, sheet } = useNewSheet(me)
  if (!acct) return null
  return (
    <>
      <p className="muted sm">Prüfsumme deines Schlüssels: <code>{fingerprint(acct.sPk)}</code></p>
      <button data-write type="button" className="btn" disabled={busy} onClick={sheet}>Neues Blatt erstellen</button>
      {err && <p role="alert" className="error">{err}</p>}
    </>
  )
}

const WARN = {
  fork: 'Die Mitgliederliste deines Vereins ist nicht mehr dieselbe wie bei deinem letzten Besuch: Sie wurde verändert oder gekürzt.',
  bad: 'Die Mitgliederliste deines Vereins ist ungültig.',
  own: 'Der Schlüssel, den dein Verein für dich verwahrt, ist nicht dein Schlüssel.',
}

const LOCK = <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>

// Hiding the «locked» line lasts for this tab; a browser that refuses storage shows the line again.
const hideKey = (me: Me) => 'key-line-hidden:' + me.accountId
const lineHidden = (me: Me) => {
  try {
    return !!sessionStorage.getItem(hideKey(me))
  } catch {
    return false
  }
}

/** In place of the club pages while this device holds none of the club's keys and the server sends no names (ADR 0020). */
export function KeyNotice({ me }: { me: Me }) {
  const { acct, pending } = useKeyState()
  return (
    <div className="card" role="status">
      <h2>Vereinsdaten sind verschlüsselt</h2>
      <p>{acct ? 'Dieses Gerät hat noch keinen Schlüssel deines Vereins. Warte, bis ein Admin ihn dir freigibt, und lade die Seite dann neu.' : pending ? 'Dein Schlüssel wird geöffnet …' : 'Entsperre oder richte zuerst deinen Schlüssel ein.'}</p>
      {!acct && !pending && <button type="button" className="btn" onClick={() => setKeyState({ unlock: 'open' })}>Entsperren</button>}
      {me.roles.includes('club_admin') && <Link className="btn" to="/admin/schluessel">Schlüssel verwalten</Link>}
    </div>
  )
}

/** Key state in the shell: set up or open the key after a login, show a recovery sheet once, warn about a bad roster, and point the admin to what waits. */
export function KeyBar({ me, locked }: { me: Me; locked?: boolean }) {
  const st = useKeyState()
  const path = useLocation().pathname
  const [hidden, setHidden] = useState(() => lineHidden(me))
  const hide = () => {
    try {
      sessionStorage.setItem(hideKey(me), '1')
    } catch { /* The line stays hidden until the next reload. */ }
    setHidden(true)
  }
  // These pages ask for the password in the page itself; `locked` means `KeyNotice` stands in for the page, so «Lesen geht» would be wrong.
  const asks = locked || path === '/admin/schluessel' || path.startsWith('/wettkaempfe')
  const club = useClub(me)
  useEffect(() => {
    if (!st.pending || st.acct || st.recoveryNeeded) return
    const live = keySession()
    settleKeys(me).catch((e) => live() && setKeyState({ error: (e instanceof Error && UPGRADE[e.message]) || 'Dein Schlüssel konnte nicht eingerichtet oder geöffnet werden. Melde dich neu an.' }))
  }, [st.pending, st.acct, st.recoveryNeeded]) // `me` stays out: a changed object must not run the setup (and its `currentAuthKey` check) twice
  const admin = me.roles.includes('club_admin')
  const warn = club.error instanceof RosterError ? (club.error.code === 'fork' ? WARN.fork : WARN.bad) : club.data && ownKeyWarning(club.data) ? WARN.own : ''
  const c = club.data
  const todo = useKeyTasks(me).tasks.length > 0 && path !== '/admin/schluessel'
  const close = () => confirm('Hast du das Blatt gesichert? Es wird nicht noch einmal angezeigt.') && sheetSaved(me.accountId)
  return (
    <>
      {st.error && <div className="email-banner" role="alert"><p>{st.error}{isUpgrade(st.error) && <> <HelpLink id="altes-passwort" /></>}</p></div>}
      {c && c.readOnly.length > 0 && <div className="email-banner" role="alert"><p>Der Server bietet für deinen Verein einen älteren Schlüssel an, als dieses Gerät schon kannte. Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das in der Web-App mit «Schlüssel erneuern» beheben.</p>{admin && <Link className="btn" to="/admin/schluessel">Schlüssel erneuern</Link>}</div>}
      {warn && <div className="email-banner" role="alert"><p><strong>Warnung.</strong> {warn} Gib vorerst keine Daten ein und sprich mit deinem Admin.</p></div>}
      {/* shortcut: a locked key is assumed to mean an account key exists (the server is not asked), so a member who never set one up sees this too; ask `GET /account/key` if that matters */}
      {!st.acct && !st.pending && !st.recoveryNeeded && !asks && !hidden && (
        <div className="email-banner key-line" role="region" aria-label="Schlüssel">
          {LOCK}
          {/* Until the contract release a locked tab reads plaintext and writes without ciphertext (api.ts `read`/`seal`). */}
          <p>Dein Schlüssel ist gesperrt. Lesen geht, beim Speichern fragen wir nach dem Passwort.</p>
          <button type="button" className="btn" onClick={() => setKeyState({ unlock: 'open' })}>Entsperren</button>
          <button type="button" className="link quiet" aria-label="Hinweis ausblenden" onClick={hide}>✕</button>
        </div>
      )}
      {st.acct && c?.roster.head && st.fields && !st.fields.held.size && me.name !== '' && (
        <div className="email-banner" role="region" aria-label="Schlüssel"><p>Ein Admin muss dich noch freigeben. Bis dahin kannst du die verschlüsselten Namen und Angaben deines Vereins nicht lesen. Lade die Seite danach neu. <HelpLink id="freigabe">Was ist das?</HelpLink></p></div>
      )}
      {st.recoveryNeeded && <div className="email-banner" role="region" aria-label="Schlüssel"><p>Dein Schlüssel ist noch gesperrt.</p><button type="button" className="btn" onClick={() => setKeyState({ unlock: 'open' })}>Mit dem Blatt entsperren</button></div>}
      {todo && <div className="email-banner" role="region" aria-label="Schlüssel"><p>Bei den Vereinsschlüsseln wartet etwas auf dich.</p><Link className="btn" to="/admin/schluessel">Schlüssel verwalten</Link></div>}
      {/* At the end of the body, so it lies over a form's own sheet whose save waits for it. */}
      {st.unlock && !st.acct && createPortal(
        <Sheet label="Entsperren" modal head={<WithHelp id="entsperren"><h2>{st.unlock === 'save' ? 'Entsperren und speichern' : 'Schlüssel entsperren'}</h2></WithHelp>} onClose={() => setKeyState({ unlock: undefined })}>
          {st.unlock === 'save' && <p>Namen speichern wir nur verschlüsselt. Deine Eingaben bleiben erhalten.</p>}
          <UnlockForm me={me} submitLabel={st.unlock === 'save' ? 'Entsperren und speichern' : undefined} />
        </Sheet>, document.body)}
      {st.sheet && createPortal(
        <Sheet label="Wiederherstellungsblatt" modal head={<h2>{st.sheet.club ? 'Wiederherstellungsblatt des Vereins' : 'Dein Wiederherstellungsblatt'}</h2>} onClose={close}>
          <div className="auth-form">
            {st.sheet.renewed && <p>Dein letztes Blatt hast du nicht bestätigt. Darum gilt es nicht mehr, und du bekommst ein neues.</p>}
            <p>{st.sheet.club ? 'Dieses Blatt öffnet alle Daten des Vereins, wenn alle Admins ihre Schlüssel verlieren. Bewahre es ausgedruckt an einem sicheren Ort auf, getrennt vom Computer. Die Plattform hat keine Kopie, ausser ihr schaltet die Treuhand ein.' : 'Mit diesem Blatt öffnest du deine Schlüssel, auch wenn du dein Passwort vergisst. Bewahre es ausgedruckt an einem sicheren Ort auf.'}</p>
            <p className="sheet-code" translate="no">{st.sheet.text}</p>
            <Qr text={st.sheet.text} />
            <p className="muted sm">Das Blatt wird nur jetzt angezeigt.</p>
            <Link className="btn" to="/wiederherstellungsblatt">Drucken oder als PDF speichern</Link>
            <button type="button" className="btn primary" onClick={() => sheetSaved(me.accountId)}>Ich habe das Blatt gesichert</button>
          </div>
        </Sheet>, document.body)}
    </>
  )
}

/** The sheet as a page to print or save as PDF. It reads the sheet from memory, so a reload shows nothing. */
export function SheetPrint() {
  const { sheet } = useKeyState()
  return (
    <div className="print-page">
      <div className="ph-bar"><Link to="/">‹ Zurück</Link><button type="button" className="btn primary" onClick={() => window.print()}>Drucken oder als PDF speichern</button></div>
      <article className="ph">
        {sheet ? (
          <>
            <h1>{sheet.club ? 'Wiederherstellungsblatt des Vereins' : 'Wiederherstellungsblatt'}</h1>
            <p className="sheet-code" translate="no">{sheet.text}</p>
            <Qr text={sheet.text} />
            <p>{sheet.club ? 'Wer dieses Blatt hat, kann alle Daten des Vereins öffnen. Bewahre es sicher auf.' : 'Wer dieses Blatt hat, kann deine Schlüssel öffnen. Bewahre es sicher auf.'}</p>
            <p>Beim Abtippen sind Gross- und Kleinschreibung, Leerzeichen und Striche egal. Die letzten zwei Zeichen sind die Prüfsumme.</p>
          </>
        ) : (
          <p role="status">Das Blatt wird nur einmal angezeigt. Ein neues eigenes Blatt erstellst du unter «Optionen › Mein Konto». Admins drucken ein neues Vereinsblatt unter «Optionen › Schlüssel».</p>
        )}
      </article>
    </div>
  )
}
