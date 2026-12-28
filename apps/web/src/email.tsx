import { FormEvent, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Me } from './api'
import { Shell, tooMany } from './auth'
import { addDays, formatDate, today } from './dates'
import { bannerText, deadlineOpen, resendLabel, resendLeft, waitText, writeDismissal } from './emailStep'
import { NoSession } from './session'

/** Error text for POST /me/email. */
export const mailError = (e: unknown) =>
  !(e instanceof ApiError) ? 'Das hat nicht geklappt. Versuche es nochmals.'
  : e.code === 'email_taken' ? 'Diese E-Mail-Adresse gehört schon jemand anderem.'
  : e.status === 429 ? waitText(e.retryAfter)
  : e.code === 'validation' ? 'Das sieht nicht wie eine E-Mail-Adresse aus.'
  : 'Das hat nicht geklappt. Versuche es nochmals.'

/** A clock that ticks every second for the resend countdown. Changing `since` restarts it. */
function useLeft(since: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [since])
  return resendLeft(since, now)
}

const Back = () => <Link className="btn" to="/login">Zurück zur Anmeldung</Link>

export function Forgot() {
  const [email, setEmail] = useState('')
  const [sentAt, setSentAt] = useState(0)
  const [error, setError] = useState('')
  const left = useLeft(sentAt)
  const send = async (to: string) => {
    setError('')
    try {
      await api.passwordReset(to)
      setEmail(to)
      setSentAt(Date.now())
    } catch (e) {
      setError(tooMany(e) || 'Das hat nicht geklappt. Versuche es nochmals.')
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    send(String(new FormData(e.currentTarget).get('email')).trim())
  }
  if (sentAt)
    return (
      <Shell footer={false}>
        <div className="auth-form">
          <h1>Schau in dein Postfach</h1>
          <p>Falls zu <strong>{email}</strong> ein Login besteht, ist ein Link unterwegs.</p>
          <p className="muted">Nichts angekommen? Spam-Ordner prüfen und Schreibweise der Adresse kontrollieren. Ein neuer Link macht den vorherigen ungültig.</p>
          {error && <p role="alert" className="error">{error}</p>}
          <button type="button" className="btn" disabled={left > 0} onClick={() => send(email)}>{resendLabel(left)}</button>
          <Back />
        </div>
      </Shell>
    )
  return (
    <Shell footer={false}>
      <form className="auth-form" onSubmit={submit}>
        <h1>Passwort vergessen</h1>
        <p className="muted sm">Gib die E-Mail-Adresse deines Logins ein. Du erhältst einen Link, mit dem du ein neues Passwort setzt. Er funktioniert nur einmal.</p>
        <label>E-Mail<input name="email" type="text" inputMode="email" autoComplete="username" autoCapitalize="none" autoFocus required aria-describedby={error ? 'fg-err' : undefined} /></label>
        {error && <p id="fg-err" role="alert" className="error">{error}</p>}
        <button className="btn primary">Link senden</button>
        <Back />
      </form>
    </Shell>
  )
}

/** The «E-Mail hinterlegen» (add an email address) page: a top-level page for a logged-in person without a verified address. */
export function EmailStep() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const [sent, setSent] = useState<{ to: string; at: number } | null>(null)
  const [error, setError] = useState('')
  const left = useLeft(sent?.at ?? 0)
  if (me.isLoading) return null
  if (!me.data) return <NoSession q={me} />
  if (me.data.emailVerified) return <Navigate to="/" replace />
  const { name, email, usernameLoginUntil: until } = me.data
  const open = deadlineOpen(until, today())
  const send = async (to: string) => {
    setError('')
    try {
      await api.setEmail(to)
      setSent({ to, at: Date.now() })
      qc.invalidateQueries({ queryKey: ['me'] })
    } catch (e) {
      setError(mailError(e))
    }
  }
  const go = (v: 'later' | 'sent') => (writeDismissal(v), nav('/'))
  if (sent)
    return (
      <Shell footer={false}>
        <div className="auth-form">
          <h1>Bestätige deine Adresse</h1>
          <p>Wir haben einen Link an <strong>{sent.to}</strong> geschickt. Sobald du ihn öffnest, meldest du dich mit dieser Adresse an.</p>
          <p className="muted">Du kannst GeTu bis dahin normal benutzen. Oben steht ein Hinweis, bis die Adresse bestätigt ist.</p>
          {error && <p role="alert" className="error">{error}</p>}
          <button type="button" className="btn" disabled={left > 0} onClick={() => send(sent.to)}>{resendLabel(left)}</button>
          <button type="button" className="btn" onClick={() => setSent(null)}>Adresse ändern</button>
          <button type="button" className="btn primary" onClick={() => go('sent')}>Weiter zu GeTu</button>
        </div>
      </Shell>
    )
  return (
    <Shell footer={false}>
      <form className="auth-form" onSubmit={(e) => (e.preventDefault(), send(String(new FormData(e.currentTarget).get('email')).trim()))}>
        <h1>Hoi {name.split(' ')[0]}, neu meldest du dich mit E-Mail an</h1>
        <p>
          Mit der E-Mail-Adresse kannst du dein Passwort künftig selbst zurücksetzen. Beim Bestätigen setzt du ein neues Passwort. Leg dein Wiederherstellungsblatt bereit, falls du schon eines hast.
        </p>
        <label>E-Mail<input name="email" type="text" inputMode="email" autoComplete="email" autoCapitalize="none" defaultValue={email ?? ''} autoFocus required aria-describedby={error ? 'em-err' : undefined} />{email && <small className="muted">Vom Admin vorgeschlagen; du kannst sie ändern.</small>}</label>
        {error && <p id="em-err" role="alert" className="error">{error}</p>}
        <button className="btn primary">Bestätigungslink senden</button>
        {open && <button type="button" className="btn" onClick={() => go('later')}>Später, weiter zu GeTu</button>}
        {open && <p className="muted">«Später» gibt es nur bis {formatDate(until!)}. Danach erscheint diese Seite nach jeder Anmeldung, bis die Adresse bestätigt ist.</p>}
      </form>
    </Shell>
  )
}

/** Shown on every logged-in page while the e-mail is unverified. */
export function EmailBanner({ me }: { me: Me }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [msg, setMsg] = useState('')
  const resend = async () => {
    if (!me.email) return nav('/email-hinterlegen')
    try {
      await api.setEmail(me.email)
      setMsg(`Link an ${me.email} gesendet.`)
      qc.invalidateQueries({ queryKey: ['me'] })
    } catch (e) {
      setMsg(mailError(e))
    }
  }
  return (
    <div className="email-banner" role="region" aria-label="E-Mail bestätigen">
      <p><strong>E-Mail noch nicht bestätigt.</strong> {bannerText(me.usernameLoginUntil, today())}</p>
      <button type="button" className="btn" onClick={resend}>Link erneut senden</button>
      <p role="status" className="muted">{msg}</p>
    </div>
  )
}
