import { FormEvent, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError, Me } from './api'
import { PasswordInput, Shell, tooMany, useLoginPage } from './auth'
import { changePassword, KdfRefused } from './crypto/flow'
import { keyState } from './crypto/store'
import { lengthProblem, PASSWORD_MAX, PASSWORD_MIN, passwordProblem, ruleText, weakText } from './password'
import { NoSession } from './session'

const WRONG = 'Das alte Passwort stimmt nicht.'

const failure = (e: unknown) =>
  tooMany(e) ||
  (e instanceof KdfRefused ? 'Abgebrochen: Der Server verlangt zu schwache Einstellungen für dein Passwort. Gib es hier nicht ein und melde dich bei uns.'
    : e instanceof ApiError && e.code === 'invalid_credentials' ? WRONG
      : e instanceof Error && e.message === 'wrong_password' ? WRONG
        : e instanceof Error && e.message === 'recovery_needed' ? 'Dein Schlüssel ist noch gesperrt. Öffne ihn zuerst mit deinem Wiederherstellungsblatt und ändere dann das Passwort.'
          // `fetch` rejects with a TypeError when the answer is lost, which can be after the server has saved.
          : e instanceof TypeError ? 'Die Verbindung ist abgebrochen, vielleicht gilt das neue Passwort schon.'
            : 'Das hat nicht geklappt. Versuche es nochmals.')

export function ChangeForm({ me, onDone }: { me: Me; onDone: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const min = useLoginPage().passwordMinLength ?? PASSWORD_MIN
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const [old, password, again] = ['old', 'password', 'again'].map((n) => String(f.get(n)))
    const short = !old ? 'Gib dein altes Passwort ein.' : lengthProblem(password, min) || (password !== again ? 'Die beiden neuen Passwörter sind nicht gleich.' : '')
    if (short) return setError(short)
    setError('')
    setBusy(true) // Both passwords are stretched on this device, which takes a moment.
    try {
      // The server never sees the password, so the weak-password rule runs here (ADR 0016 decision 2).
      const weak = await passwordProblem(password, { minLength: min, words: [me.email?.split('@')[0] ?? '', me.name] })
      if (weak) setError(weakText(weak))
      else {
        await changePassword(me, old, password)
        setDone(true)
      }
    } catch (err) {
      setError(failure(err))
    }
    setBusy(false)
  }
  if (done) {
    return (
      <div className="auth-form" role="status">
        <h1>Passwort geändert</h1>
        <p>Ab jetzt meldest du dich mit dem neuen Passwort an. Auf deinen anderen Geräten wurdest du abgemeldet. Dein Wiederherstellungsblatt bleibt gültig.</p>
        <button type="button" className="btn primary" onClick={onDone}>Weiter</button>
      </div>
    )
  }
  const described = error ? 'change-err' : undefined
  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      <h1>Passwort ändern</h1>
      <label>Altes Passwort<PasswordInput name="old" autoComplete="current-password" aria-describedby={described} /></label>
      <label>Neues Passwort<PasswordInput name="password" autoComplete="new-password" maxLength={PASSWORD_MAX} aria-describedby={described} /><small className="muted">{ruleText(min)}</small></label>
      <label>Neues Passwort wiederholen<PasswordInput name="again" autoComplete="new-password" aria-describedby={described} /></label>
      {error && <p id="change-err" role="alert" className="error">{error}</p>}
      <button data-write className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : 'Passwort ändern'}</button>
      <button type="button" className="btn" disabled={busy} onClick={onDone}>Abbrechen</button>
    </form>
  )
}

export function ChangePassword() {
  const nav = useNavigate()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  if (me.isLoading) return null
  if (!me.data) return <NoSession q={me} />
  if (keyState().support) return <Navigate to="/" replace />
  return <Shell><ChangeForm me={me.data} onDone={() => nav(-1)} /></Shell>
}
