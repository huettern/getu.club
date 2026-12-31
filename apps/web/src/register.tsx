import { FormEvent, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, RegistrationInfo } from './api'
import { PasswordInput, Shell, tooMany, useLoginPage } from './auth'
import { register } from './crypto/flow'
import { PASSWORD_MAX, passwordProblem, ruleText, weakText } from './password'
import { registerFailure, RegisterValues, stepProblem } from './registerLogic'
import { slugify } from './slug'
import { stamp } from './dates'

/** Where the full legal texts are served (ADR 0026 §7). */
export const LEGAL = {
  privacy: '/hilfe/rechtliches/datenschutzvereinbarung/',
  processing: '/hilfe/rechtliches/auftragsbearbeitung/',
  terms: '/hilfe/rechtliches/nutzungsbedingungen/',
}
export const LegalLink = ({ to, children }: { to: string; children: string }) => <a href={to} target="_blank" rel="noopener">{children}<span className="sr"> (öffnet in neuem Tab)</span></a>

export const Page = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Shell footer={false}>
    <div className="auth-form">
      <h1>{title}</h1>
      {children}
      <Link className="btn" to="/login">Zur Anmeldung</Link>
    </div>
  </Shell>
)
const Closed = () => <Page title="Registrierung geschlossen"><p>Zurzeit kann sich kein neuer Verein registrieren.</p></Page>
const DeadLink = () => (
  <Page title="Dieser Link ist nicht mehr gültig">
    <p>Er wurde schon benutzt oder ist abgelaufen. Ist dein Konto schon erstellt, melde dich an.</p>
    <Link className="btn primary" to="/registrieren">Neuen Link anfordern</Link>
  </Page>
)

/** `/registrieren`: asks for the address. The answer is the same for a known address, which gets a mail of its own. */
export function Register() {
  // Not `useLoginPage`: while the answer is on its way, the page must not say «geschlossen».
  const page = useQuery({ queryKey: ['login-page'], queryFn: api.loginPage, staleTime: Infinity })
  const [sent, setSent] = useState('')
  const [error, setError] = useState('')
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get('email')).trim()
    if (!email) return setError('Gib deine E-Mail-Adresse ein.')
    setError('')
    setBusy(true)
    try {
      await api.startRegistration(email)
      setSent(email)
    } catch (err) {
      const code = err instanceof ApiError ? err.code : ''
      if (code === 'registration_closed') setClosed(true)
      else setError(tooMany(err) || (code === 'validation' ? 'Das sieht nicht wie eine E-Mail-Adresse aus.' : 'Das hat nicht geklappt. Versuche es nochmals.'))
    }
    setBusy(false)
  }
  // Not `isLoading`: after a failed request `Shell` fetches again, and hiding it then would repeat that without end.
  if (!page.isFetched) return null
  if (closed || (page.data && !page.data.registrationEnabled)) return <Closed />
  if (sent) return <Page title="Schau in dein Postfach"><p>Wir haben dir eine E-Mail geschickt an <strong>{sent}</strong>. Der Link darin gilt 24 Stunden.</p></Page>
  return (
    <Shell>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div><h1>Verein registrieren</h1><p className="muted sm">Gib deine E-Mail-Adresse ein. Du erhältst einen Link, mit dem du weitermachst.</p></div>
        <label>E-Mail<input name="email" type="email" autoComplete="email" autoCapitalize="none" autoFocus maxLength={200} aria-describedby={error ? 'rg-err' : undefined} /></label>
        {error && <p id="rg-err" role="alert" className="error">{error}</p>}
        <button data-write className="btn primary" disabled={busy}>Link senden</button>
        <Link className="btn" to="/login">Zur Anmeldung</Link>
      </form>
    </Shell>
  )
}

const EMPTY: RegisterValues = { firstName: '', lastName: '', password: '', again: '', privacy: false, clubName: '', clubSlug: '', terms: false }

/** `/registrieren/<token>`: one form in three steps, sent as one request at the end (ADR 0026 §1). */
export function RegisterForm() {
  const { token = '' } = useParams()
  const info = useQuery({ queryKey: ['registration', token], queryFn: () => api.registration(token), retry: false })
  const code = info.error instanceof ApiError ? info.error.code : ''
  if (info.isLoading) return null
  if (code === 'registration_closed') return <Closed />
  if (code === 'invite_invalid') return <DeadLink />
  if (!info.data) return <Page title="Das hat nicht geklappt"><p>Versuche es nochmals, indem du den Link neu öffnest.</p></Page>
  return <Steps token={token} info={info.data} reread={() => void info.refetch()} />
}

export function Steps({ token, info, reread }: { token: string; info: RegistrationInfo; reread: () => void }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { privacyUrl } = useLoginPage()
  const [v, setV] = useState(EMPTY)
  const [slugTouched, setSlugTouched] = useState(false)
  const [step, setStep] = useState(0)
  const [error, setError] = useState('')
  const [dead, setDead] = useState<'invalid' | 'closed'>()
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<RegisterValues>) => setV((old) => ({ ...old, ...p }))
  const min = info.passwordMinLength
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = stepProblem(step, v, min)
    if (problem) return setError(problem)
    setError('')
    if (step === 0) {
      // The server never sees the password, so the weak-password rule runs here (ADR 0016 decision 2).
      const weak = await passwordProblem(v.password, { minLength: min, words: [info.email.split('@')[0], v.firstName, v.lastName] }).catch(() => 'offline')
      if (weak) return setError(weak === 'offline' ? 'Das hat nicht geklappt. Versuche es nochmals.' : weakText(weak))
    }
    if (step < 2) return setStep(step + 1)
    setBusy(true)
    try {
      const me = await register(token, v.password, { firstName: v.firstName.trim(), lastName: v.lastName.trim(), clubName: v.clubName.trim(), clubSlug: v.clubSlug, privacyVersion: info.privacyVersion, clubTermsVersion: info.clubTermsVersion })
      qc.clear()
      qc.setQueryData(['me'], me)
      nav('/')
    } catch (err) {
      const f = registerFailure(err)
      if (typeof f === 'string') return setDead(f)
      if (f.reread) (set({ privacy: false, terms: false }), reread())
      setStep(f.step)
      setError(f.text)
      setBusy(false)
    }
  }
  if (dead === 'closed') return <Closed />
  if (dead === 'invalid') return <DeadLink />
  return (
    <Shell footer={false}>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div><h1>Verein registrieren</h1><p className="muted sm">Schritt {step + 1} von 3, für <strong>{info.email}</strong>.</p></div>
        <div hidden={step !== 0}>
          <div className="auth-form">
            <label>Vorname<input value={v.firstName} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" maxLength={100} /></label>
            <label>Nachname<input value={v.lastName} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" maxLength={100} /></label>
            <label>Passwort<PasswordInput value={v.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" maxLength={PASSWORD_MAX} /><small className="muted">{ruleText(min)}</small></label>
            <label>Passwort wiederholen<PasswordInput value={v.again} onChange={(e) => set({ again: e.target.value })} autoComplete="new-password" /></label>
          </div>
        </div>
        <div hidden={step !== 1}>
          <div className="auth-form">
            <p>GeTu.club speichert, was du und dein Verein erfassen. Lies, was mit deinen Daten passiert: <LegalLink to={LEGAL.privacy}>Datenschutzvereinbarung</LegalLink>.</p>
            {privacyUrl && <p><LegalLink to={privacyUrl}>Datenschutzerklärung der Plattform</LegalLink></p>}
            <label className="check"><input type="checkbox" checked={v.privacy} onChange={(e) => set({ privacy: e.target.checked })} />Ich stimme der Datenschutzvereinbarung zu.</label>
          </div>
        </div>
        <div hidden={step !== 2}>
          <div className="auth-form">
            <label>Name des Vereins<input value={v.clubName} onChange={(e) => set({ clubName: e.target.value, ...(slugTouched ? {} : { clubSlug: slugify(e.target.value) }) })} placeholder="TV Musterdorf" maxLength={100} /></label>
            <label>Kürzel<input value={v.clubSlug} onChange={(e) => (setSlugTouched(true), set({ clubSlug: e.target.value }))} autoCapitalize="none" spellCheck={false} maxLength={40} /><small className="muted">Steht in Adressen und lässt sich später nicht ändern.</small></label>
            <p>Für den Verein gelten der <LegalLink to={LEGAL.processing}>Auftragsbearbeitungsvertrag</LegalLink> und die <LegalLink to={LEGAL.terms}>Nutzungsbedingungen</LegalLink>.</p>
            <label className="check"><input type="checkbox" checked={v.terms} onChange={(e) => set({ terms: e.target.checked })} />Ich darf für den Verein zustimmen und nehme beides an.</label>
          </div>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        <button data-write className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : step < 2 ? 'Weiter' : 'Verein erstellen'}</button>
        {step > 0 && <button type="button" className="btn" disabled={busy} onClick={() => (setError(''), setStep(step - 1))}>Zurück</button>}
        <p className="muted sm center">Der Link gilt nur einmal, bis {stamp(info.expiresAt)}.</p>
      </form>
    </Shell>
  )
}
