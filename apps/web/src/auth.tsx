import { FormEvent, InputHTMLAttributes, ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, LoginPage } from './api'
import { lockMinutes } from './people'
import { lengthProblem, PASSWORD_MAX, passwordProblem, ruleText, weakText } from './password'
import { acceptInvite, KdfRefused, login as keyLogin } from './crypto/flow'
import { Icon } from './icons'
import { stamp } from './dates'

/** The 429 answer body: `login_locked` with the seconds to wait, or the coarse per-IP `rate_limited`. */
export const tooMany = (e: unknown) =>
  !(e instanceof ApiError) ? '' : e.code === 'login_locked' ? `Zu viele Fehlversuche. Versuche es in ${lockMinutes(e.retryAfter ?? 0)} Minuten wieder.` : e.code === 'rate_limited' ? `Zu viele Anfragen. Versuche es in ${lockMinutes(e.retryAfter ?? 0)} Minuten wieder.` : ''

/** The login-page endpoint carries platform data only (privacy link, reset switch); public pages never show a club. */
export function useLoginPage(): Partial<LoginPage> {
  return useQuery({ queryKey: ['login-page'], queryFn: api.loginPage, staleTime: Infinity }).data ?? {}
}

/** Password field with a show/hide toggle, with the same labels as apps/android/app/src/main/java/ch/getu/app/Ui.kt. */
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false)
  const label = shown ? 'Passwort verbergen' : 'Passwort anzeigen'
  return (
    <span className="pw">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button type="button" className="pw-eye" aria-label={label} title={label} onClick={() => setShown(!shown)}><Icon name={shown ? 'eyeOff' : 'eye'} /></button>
    </span>
  )
}

const INVITE_HEAD = 'Willkommen im Leiterteam.'
const INVITE_LEAD = 'Mit deinem Zugang siehst du den Trainingsplan, übernimmst offene Trainings und erfasst die Anwesenheit.'
// Same apparatus order as the plan legend (ApparatusLegend). The design files show RI for Schaukelringe, the code uses SR.
const STRIP = ['Barren', 'Reck', 'Boden', 'Schaukelringe', 'Sprung']

/** Frame for the public pages: a GeTu.club brand panel on the left (the header on a phone) and the page content on the right. It never shows a club. */
export function Shell({ children, footer = true, invite = false }: { children: ReactNode; footer?: boolean; invite?: boolean }) {
  const club = useLoginPage()
  return (
    <div className="auth">
      <aside className="auth-brand">
        <svg className="auth-lanes" viewBox="12 28 72 56" aria-hidden="true"><path d="M18 60a22 22 0 0 1 22-22H78M30 60a12 12 0 0 1 12-12H78M70 38V78M60 48V78" fill="none" strokeLinecap="round" /></svg>
        <img className="auth-lockup" src="/brand/getu-club-lockup-white.svg" alt="GeTu.club" />
        <div className="auth-claim">
          <p className="auth-head">{invite ? INVITE_HEAD : <>Der Trainingsalltag deines Turnvereins<span className="wide"> an einem Ort</span>.</>}</p>
          {invite && <p className="auth-lead">{INVITE_LEAD}</p>}
          {!invite && <p className="auth-strip">{STRIP.map((c) => <span key={c}>{c}</span>)}</p>}
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-col">
          {children}
        </div>
        <p className="auth-foot">
          <img src="/brand/getu-club-symbol.svg" alt="" width={18} height={18} />läuft auf GeTu.club · <a href="/hilfe/">Hilfe</a>
          {footer && club.privacyUrl && <> · <a href={club.privacyUrl} target="_blank" rel="noreferrer">Datenschutz</a></>}
        </p>
      </main>
    </div>
  )
}

export function Login() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const club = useLoginPage()
  const [error, setError] = useState('')
  const [bad, setBad] = useState({ login: false, password: false })
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const login = String(f.get('login')).trim()
    const password = String(f.get('password'))
    const miss = { login: !login, password: !password }
    setBad(miss)
    if (miss.login || miss.password) return setError(miss.login ? 'Gib deine E-Mail-Adresse ein.' : 'Gib dein Passwort ein.')
    setError('')
    setBusy(true) // The password is stretched on this device first, which takes a moment.
    try {
      qc.setQueryData(['me'], await keyLogin(login, password))
      nav('/')
    } catch (err) {
      setBad({ login: true, password: true })
      setError(
        tooMany(err) ||
          (err instanceof KdfRefused
            ? 'Anmelden abgebrochen: Der Server verlangt zu schwache Einstellungen für dein Passwort. Gib es hier nicht ein und melde dich bei uns.'
            : err instanceof ApiError && err.code === 'invalid_credentials'
              ? 'Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht.' + (club.passwordResetEnabled ? ' Falls dein Konto noch das alte Passwortverfahren nutzt, bekommst du eine E-Mail mit einem Link.' : '')
              : 'Anmelden hat nicht geklappt. Versuche es nochmals.'),
      )
    }
    setBusy(false)
  }
  return (
    <Shell>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div><h1>Anmelden</h1><p className="muted sm">Mit deinem GeTu.club-Konto. Deinen Verein wählst du danach.</p></div>
        {/* Always rendered, so the form does not shift when an error appears. */}
        <p id="login-err" role="alert" className="error auth-err">{error}</p>
        <div className="field"><label htmlFor="login">E-Mail</label><input id="login" name="login" type="email" autoComplete="username" autoCapitalize="none" autoFocus aria-invalid={bad.login} aria-describedby="login-err" /></div>
        <div className="field">
          <span className="lab-row"><label htmlFor="password">Passwort</label>{club.passwordResetEnabled && <Link className="forgot" to="/passwort-vergessen">Passwort vergessen?</Link>}</span>
          <PasswordInput id="password" name="password" autoComplete="current-password" aria-invalid={bad.password} aria-describedby="login-err" />
        </div>
        <button className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : 'Anmelden'}</button>
        {club.passwordResetEnabled && <Link className="forgot-phone" to="/passwort-vergessen">Passwort vergessen?</Link>}
        {club.registrationEnabled && <p className="muted sm center">Neuer Verein? <Link to="/registrieren">Hier registrieren</Link></p>}
      </form>
    </Shell>
  )
}

export function InvalidLink() {
  const { passwordResetEnabled } = useLoginPage()
  return (
    <Shell footer={false}>
      <div className="auth-form">
        <h1>Dieser Link ist nicht mehr gültig</h1>
        <p>Er wurde schon benutzt, ist abgelaufen oder wurde widerrufen.</p>
        <p>{passwordResetEnabled ? 'Fordere einen neuen Link an; er kommt an deine E-Mail-Adresse. ' : ''}Hast du dein Passwort schon gesetzt, kannst du dich direkt anmelden.</p>
        {passwordResetEnabled && <Link className="btn primary" to="/passwort-vergessen">Neuen Link anfordern</Link>}
        <Link className={'btn' + (passwordResetEnabled ? '' : ' primary')} to="/login">Zur Anmeldung</Link>
      </div>
    </Shell>
  )
}

/** Verify-email links confirm on open. The ref stops React StrictMode (a development mode that runs effects twice) from posting twice, because the link is single use. */
function VerifyEmail({ token }: { token: string }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const sent = useRef(false)
  const [state, setState] = useState<'working' | 'done' | 'taken' | 'invalid' | 'error'>('working')
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    api.acceptInvite(token, {}).then(
      // The link starts no session: whoever is logged in here stays so, everybody else lands at the login.
      () => (qc.invalidateQueries({ queryKey: ['me'] }), setState('done')),
      (e) => setState(e instanceof ApiError && e.code === 'email_taken' ? 'taken' : e instanceof ApiError && e.status === 404 ? 'invalid' : 'error'),
    )
  }, [token, qc])
  useEffect(() => {
    if (state !== 'done') return
    const t = setTimeout(() => nav('/'), 2500)
    return () => clearTimeout(t)
  }, [state, nav])
  if (state === 'invalid') return <InvalidLink />
  return (
    <Shell footer={false}>
      <div className="auth-form" role="status">
        {state === 'working' && <h1>Einen Moment …</h1>}
        {state === 'done' && (
          <>
            <h1>E-Mail bestätigt</h1>
            <p>Ab jetzt meldest du dich mit dieser Adresse an. Du wirst weitergeleitet.</p>
            <Link className="btn primary" to="/">Weiter zu GeTu</Link>
          </>
        )}
        {state === 'taken' && (
          <>
            <h1>Adresse gehört jemand anderem</h1>
            <p>Diese E-Mail-Adresse gehört schon jemand anderem. Der Link wurde nicht verbraucht.</p>
            <Link className="btn primary" to="/">Weiter zu GeTu</Link>
          </>
        )}
        {state === 'error' && (
          <>
            <h1>Das hat nicht geklappt</h1>
            <p>Versuche es nochmals, indem du den Link neu öffnest.</p>
          </>
        )}
      </div>
    </Shell>
  )
}

export function Invite() {
  const { token = '' } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api.invite(token) })
  const min = invite.data?.passwordMinLength ?? 0
  const sending = useRef(false) // A double tap must not redeem the link twice.
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const password = String(f.get('password'))
    const short = lengthProblem(password, min)
    if (short) return setError(short)
    if (password !== f.get('again')) return setError('Die beiden Passwörter sind nicht gleich.')
    // The server never sees the password, so the weak-password rule runs here (ADR 0016 decision 2).
    if (sending.current) return
    sending.current = true
    try {
      const weak = await passwordProblem(password, { minLength: min, words: [invite.data?.email?.split('@')[0] ?? '', invite.data?.name ?? ''] })
      if (weak) return setError(weakText(weak))
      qc.setQueryData(['me'], await acceptInvite(token, password))
      nav('/')
    } catch (err) {
      const code = err instanceof ApiError ? err.code : ''
      setError(tooMany(err) || (code === 'email_taken' ? 'Diese E-Mail-Adresse gehört schon jemand anderem.' : code === 'invite_invalid' ? 'Der Link ist ungültig oder abgelaufen.' : 'Das hat nicht geklappt. Versuche es nochmals.'))
    } finally {
      sending.current = false
    }
  }
  if (invite.isLoading) return null
  if (!invite.data) return <InvalidLink />
  if (invite.data.purpose === 'verify_email') return <VerifyEmail token={token} />
  const reset = invite.data.purpose === 'reset'
  return (
    <Shell invite={!reset}>
      <form className="auth-form" onSubmit={submit}>
        <div>
          <h1>{reset ? 'Neues Passwort setzen' : invite.data.name ? `Hoi ${invite.data.name.split(' ')[0]}` : 'Hoi'}</h1>
          <p className="muted sm">
            {reset ? 'Wähle ein neues Passwort' : 'Du wurdest zu GeTu.club eingeladen. Wähle ein Passwort'}
            {invite.data.email && <> für <strong>{invite.data.email}</strong></>}.{reset ? '' : ' Nach der Anmeldung wählst du deinen Verein.'}
          </p>
        </div>
        {reset && <p className="muted sm">Hast du schon Schlüssel eingerichtet, öffnest du sie danach nur mit deinem Wiederherstellungsblatt. Hast du es nicht mehr, bekommst du neue Schlüssel, und ein Admin muss dir die Vereinsschlüssel neu freigeben.</p>}
        <label>Neues Passwort<PasswordInput name="password" autoComplete="new-password" maxLength={PASSWORD_MAX} autoFocus required aria-describedby={error ? 'pw-err' : undefined} /><small className="muted">{ruleText(min)}</small></label>
        <label>Passwort wiederholen<PasswordInput name="again" autoComplete="new-password" required aria-describedby={error ? 'pw-err' : undefined} /></label>
        {error && <p id="pw-err" role="alert" className="error">{error}</p>}
        <button className="btn primary">Passwort setzen und anmelden</button>
        <p className="muted sm center">Der Link gilt nur einmal, bis {stamp(invite.data.expiresAt)}.</p>
      </form>
    </Shell>
  )
}
