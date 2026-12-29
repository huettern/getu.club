import { FormEvent, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, Me } from './api'
import { PasswordInput, Shell } from './auth'
import { currentAuthKey } from './crypto/flow'
import { keyState, resetKeys } from './crypto/store'
import { allChosen, deletionFailure, OwnedClub } from './deletionLogic'
import { dropDrafts } from './drafts'
import { NoSession } from './session'

/** «Konto löschen» (ADR 0027 §6): what goes, what stays, the password and, for the only admin, what happens to the club. */
export function DeleteForm({ me, onCancel }: { me: Me; onCancel: () => void }) {
  const [clubs, setClubs] = useState<OwnedClub[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const password = String(new FormData(e.currentTarget).get('password'))
    if (!password) return setError('Gib dein Passwort ein.')
    setError('')
    setBusy(true)
    try {
      const authKey = await currentAuthKey(me.email ?? me.username ?? '', password)
      await api.deleteAccount({ currentAuthKey: authKey, ...(clubs.length ? { deleteClubs: chosen } : {}) })
      dropDrafts()
      resetKeys()
      location.assign('/konto-geloescht') // the full load also drops everything that was read and decrypted
    } catch (err) {
      const f = deletionFailure(err)
      setError(f.text)
      if (f.clubs) (setClubs(f.clubs), setChosen([]))
      setBusy(false)
    }
  }
  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      <h1>Konto löschen</h1>
      <div>
        <h2>Das wird gelöscht</h2>
        <p>Dein Login mit E-Mail-Adresse und Passwort, deine Schlüssel, deine Einstellungen und Benachrichtigungen. Du wirst auf allen Geräten abgemeldet. Deine künftigen Leitungen werden frei.</p>
      </div>
      <div>
        <h2>Das bleibt beim Verein</h2>
        <p>Dein Name (ohne Login), Anwesenheiten, vergangene Trainings, Hinweise, Listen, Wettkampfresultate, Abwesenheiten, Einträge im Protokoll und die signierte Mitgliederliste. Der Verein kann deinen Namen selbst entfernen. Der Nachweis deiner Zustimmung zum Datenschutz bleibt 3 Jahre.</p>
      </div>
      <p><strong>Das lässt sich nicht rückgängig machen.</strong></p>
      {clubs.length > 0 && (
        <fieldset className="auth-form">
          <legend>Du bist der einzige Admin</legend>
          <p>Entweder du übergibst den Verein: Mach unter «Optionen › Personen und Logins» jemand anderen zum Admin und komm dann wieder. Oder du löschst ihn mit: Er ist sofort gesperrt und wird nach 60 Tagen mit allen Daten gelöscht.</p>
          {clubs.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />
              «{c.name}» mitlöschen
            </label>
          ))}
          {clubs.some((c) => c.id === me.club?.id) && <Link to="/admin/personen">Zu «Optionen › Personen und Logins»</Link>}
        </fieldset>
      )}
      <label>Passwort<PasswordInput name="password" autoComplete="current-password" aria-describedby={error ? 'del-err' : undefined} /></label>
      {error && <p id="del-err" role="alert" className="error">{error}</p>}
      <button data-write className="btn danger" disabled={busy || !allChosen(clubs, chosen)}>{busy ? 'Einen Moment …' : 'Konto endgültig löschen'}</button>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>Abbrechen</button>
    </form>
  )
}

export function DeleteAccount() {
  const nav = useNavigate()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  if (me.isLoading) return null
  if (!me.data) return <NoSession q={me} />
  if (keyState().support) return <Navigate to="/" replace />
  return <Shell><DeleteForm me={me.data} onCancel={() => nav(-1)} /></Shell>
}

export const AccountDeleted = () => (
  <Shell footer={false}>
    <div className="auth-form" role="status">
      <h1>Dein Konto ist gelöscht</h1>
      <p>Wir haben dir zur Bestätigung eine E-Mail geschickt.</p>
      <Link className="btn primary" to="/login">Zur Anmeldung</Link>
    </div>
  </Shell>
)
