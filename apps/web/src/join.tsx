// The public pages of a join link (docs/adr/0030-join-links.md §2).
import { FormEvent, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError, JoinResult } from './api'
import { Shell, tooMany } from './auth'
import { ROLE_LABEL } from './people'
import { Page } from './register'

export const JoinDead = ({ again }: { again?: string }) => (
  <Page title="Dieser Link ist nicht mehr gültig">
    <p>Er ist abgelaufen, wurde schon benutzt oder gelöscht. {again ? 'Fordere eine neue E-Mail an.' : 'Frag im Verein nach einem neuen Link.'}</p>
    {again && <Link className="btn primary" to={again}>Neue E-Mail anfordern</Link>}
  </Page>
)

/** `/beitreten/<token>`: asks for the address only, and every address gets the same answer. */
export function Join() {
  const { token = '' } = useParams()
  const info = useQuery({ queryKey: ['join', token], queryFn: () => api.joinInfo(token), retry: false })
  const [sent, setSent] = useState('')
  const [dead, setDead] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get('email')).trim()
    if (!email) return setError('Gib deine E-Mail-Adresse ein.')
    setError('')
    setBusy(true)
    try {
      await api.startJoin(token, email)
      setSent(email)
    } catch (err) {
      const code = err instanceof ApiError ? err.code : ''
      if (code === 'invite_invalid') setDead(true)
      else setError(tooMany(err) || (code === 'validation' ? 'Das sieht nicht wie eine E-Mail-Adresse aus.' : 'Das hat nicht geklappt. Versuche es nochmals.'))
    }
    setBusy(false)
  }
  if (dead || (info.error instanceof ApiError && info.error.code === 'invite_invalid')) return <JoinDead />
  if (info.isLoading) return null
  if (!info.data) return <Page title="Das hat nicht geklappt"><p role="alert">{tooMany(info.error) || 'Versuche es nochmals, indem du den Link neu öffnest.'}</p></Page>
  if (sent) return <Page title="Schau in dein Postfach"><p role="status">Wir haben dir eine E-Mail geschickt an <strong>{sent}</strong>. Der Link darin gilt höchstens 24 Stunden.</p></Page>
  const { clubName, role, approval } = info.data
  return (
    <Shell>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div>
          <h1>Beitreten: {clubName}</h1>
          <p className="muted sm">Du trittst als <strong>{ROLE_LABEL[role]}</strong> bei. {approval ? 'Ein Admin des Vereins muss dich freigeben.' : 'Eine Freigabe braucht es nicht.'}</p>
        </div>
        <label>E-Mail<input name="email" type="email" autoComplete="email" autoCapitalize="none" autoFocus maxLength={200} aria-describedby={error ? 'jn-err' : undefined} /></label>
        {error && <p id="jn-err" role="alert" className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>Weiter</button>
        <Link className="btn" to="/login">Zur Anmeldung</Link>
      </form>
    </Shell>
  )
}

/** Where a confirmation leads. Only the path of the invite is taken, so the page never leaves this origin. */
export function joinOutcome(r: JoinResult): { go: string } | 'login' | 'requested' {
  if (r.state !== 'joined') return 'requested'
  const path = r.inviteUrl ? new URL(r.inviteUrl, 'http://x').pathname : ''
  return path.startsWith('/einladung/') ? { go: path } : 'login'
}

export function JoinEnd({ end }: { end: 'login' | 'requested' | 'member' }) {
  if (end === 'requested') return (
    <Page title="Anfrage gesendet">
      <p role="status">Ein Admin des Vereins entscheidet. Danach bekommst du eine E-Mail. Hörst du 30 Tage nichts, frag im Verein nach.</p>
    </Page>
  )
  if (end === 'member') return <Page title="Du bist schon dabei"><p role="status">Diese E-Mail-Adresse gehört schon zum Verein. Melde dich an. Hast du noch kein Passwort, frag im Verein nach einer Einladung.</p></Page>
  return <Page title="Willkommen"><p role="status">Du bist jetzt im Verein. Melde dich mit deinem Passwort an.</p></Page>
}

/** `/beitreten/<token>/<code>`: nothing is sent on opening, because mail scanners open links. */
export function JoinConfirm() {
  const { token = '', code = '' } = useParams()
  const nav = useNavigate()
  const [end, setEnd] = useState<'login' | 'requested' | 'member' | 'dead'>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const firstName = String(f.get('firstName')).trim()
    const lastName = String(f.get('lastName')).trim()
    if (!firstName || !lastName) return setError('Gib deinen Vornamen und Nachnamen ein.')
    setError('')
    setBusy(true)
    try {
      const to = joinOutcome(await api.confirmJoin(token, { code, firstName, lastName }))
      if (typeof to === 'string') setEnd(to)
      else nav(to.go, { replace: true })
    } catch (err) {
      const c = err instanceof ApiError ? err.code : ''
      if (c === 'invite_invalid') setEnd('dead')
      else if (c === 'already_member') setEnd('member')
      else setError(tooMany(err) || 'Das hat nicht geklappt. Versuche es nochmals.')
      setBusy(false)
    }
  }
  if (end === 'dead') return <JoinDead again={`/beitreten/${token}`} />
  if (end) return <JoinEnd end={end} />
  return (
    <Shell footer={false}>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div><h1>Wie heisst du?</h1><p className="muted sm">So erscheinst du im Verein.</p></div>
        <label>Vorname<input name="firstName" autoComplete="given-name" autoFocus maxLength={100} aria-describedby={error ? 'jc-err' : undefined} /></label>
        <label>Nachname<input name="lastName" autoComplete="family-name" maxLength={100} aria-describedby={error ? 'jc-err' : undefined} /></label>
        {error && <p id="jc-err" role="alert" className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : 'Beitreten'}</button>
      </form>
    </Shell>
  )
}
