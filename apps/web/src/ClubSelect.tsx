import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { errText } from './act'
import { initials, logoUrl, roleLabels } from './club'
import { useLoginPage } from './auth'
import { keyState, setKeyState } from './crypto/store'
import { logout, NoSession } from './session'

/** Shown after login with several memberships, and from «Verein wechseln» (change club). Only the current club's logo can be fetched, so the other cards show initials. */
export function ClubSelect() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const clubs = useQuery({ queryKey: ['clubs'], queryFn: api.clubs })
  const { privacyUrl } = useLoginPage()
  if (me.isLoading) return null
  if (!me.data) return <NoSession q={me} />
  const choose = async (id: string) => {
    try {
      const next = await api.chooseClub(id)
      setKeyState({ fields: undefined }) // The keys too: the new club's are loaded in the shell.
      qc.clear() // Every cached answer belongs to the previous club.
      qc.setQueryData(['me'], next)
      nav('/')
    } catch (e) {
      setError(errText(e))
    }
  }
  const list = clubs.data ?? []
  // A platform admin without any membership has nothing to choose.
  if (me.data.platformAdmin && clubs.isSuccess && list.length === 0) return <Navigate to="/plattform" replace />
  return (
    <div className="clubsel">
      <header>
        <img src="/brand/getu-club-lockup.svg" alt="GeTu.club" height={36} />
        <span className="who"><span className="mail">{me.data.email}</span><button type="button" className="link" onClick={logout}>Abmelden</button></span>
      </header>
      <main>
        <h1>Hoi {me.data.name.split(' ')[0]}, wähle deinen Verein</h1>
        {list.length > 1 && <p className="muted">Du bist in {list.length} Vereinen dabei. Wechseln kannst du jederzeit über dein Konto.</p>}
        {(error || clubs.isError) && <p role="alert" className="error">{error || 'Die Vereine konnten nicht geladen werden.'}</p>}
        <ul>
          {list.map((m) => (
            <li key={m.club.id}>
              <button type="button" className={'club-card' + (m.lastOpened ? ' last' : '')} disabled={m.club.status === 'suspended'} onClick={() => choose(m.club.id)}>
                {m.club.hasLogo && m.club.id === me.data.club?.id ? <img src={logoUrl()} alt="" /> : <span className="tile" aria-hidden="true">{initials(m.club.name)}</span>}
                <span className="txt">
                  <strong>{m.club.name}</strong>
                  <span className="muted">{m.club.status === 'suspended' ? 'Zurzeit gesperrt. Wende dich an deinen Verein.' : roleLabels(m.roles)}</span>
                  {m.club.status === 'suspended' ? <span className="chip locked">Gesperrt</span> : m.lastOpened && <span className="chip tag">Zuletzt geöffnet</span>}
                </span>
                {m.club.status !== 'suspended' && <span className="chev" aria-hidden="true">›</span>}
              </button>
            </li>
          ))}
        </ul>
        {me.data.platformAdmin && (
          <Link className="club-card plat" to="/plattform">
            <span className="tile" aria-hidden="true">G</span>
            <span className="txt"><strong>Plattform-Verwaltung</strong><span className="muted">Vereine, Mitglieder, Funktionen, Sicherungen</span></span>
            <span className="chev" aria-hidden="true">›</span>
          </Link>
        )}
        <p className="muted sm">Ein Verein fehlt? Der Admin dieses Vereins lädt dich mit deiner E-Mail-Adresse ein.</p>
        {!me.data.actingBy && !keyState().support && <p><Link data-write className="link danger" to="/konto-loeschen">Konto löschen</Link></p>}
      </main>
      {privacyUrl && <p className="foot"><a href={privacyUrl} target="_blank" rel="noreferrer">Datenschutz</a></p>}
    </div>
  )
}
