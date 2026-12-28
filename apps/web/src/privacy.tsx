import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './api'
import { Shell } from './auth'
import { resetKeys } from './crypto/store'
import { DeleteForm } from './deleteAccount'
import { LEGAL, LegalLink } from './register'

/** Shown in place of the app while the current privacy agreement is not accepted (ADR 0026 §7). */
export function PrivacyGate({ onDone }: { onDone: () => void }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const privacy = useQuery({ queryKey: ['privacy'], queryFn: api.privacy, staleTime: 0 })
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const [ticked, setTicked] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const current = privacy.data?.current
  // Accepted on another device, or the setting was switched off.
  const done = !!privacy.data && (!current || privacy.data.accepted === current)
  useEffect(() => { if (done) onDone() }, [done])
  const accept = async () => {
    if (!ticked) return setError('Setz zuerst den Haken.')
    setError('')
    try {
      await api.acceptPrivacy(current!)
      onDone()
    } catch (e) {
      const stale = e instanceof ApiError && e.code === 'privacy_version_stale'
      if (stale) (setTicked(false), void privacy.refetch())
      setError(stale ? 'Der Text wurde gerade geändert. Lies ihn nochmals und stimme neu zu.' : 'Das hat nicht geklappt. Versuche es nochmals.')
    }
  }
  const logout = async () => {
    await api.logout().catch(() => {})
    qc.clear()
    resetKeys()
    nav('/login')
    onDone()
  }
  return (
    <Shell>
      {deleting && me.data ? <DeleteForm me={me.data} onCancel={() => setDeleting(false)} /> : (
        <div className="auth-form">
          <h1>Datenschutz</h1>
          <p>Bevor es weitergeht, brauchen wir deine Zustimmung zur aktuellen Datenschutzvereinbarung. Sie sagt, welche Daten GeTu.club speichert, wer sie sieht und welche Rechte du hast.</p>
          <p><LegalLink to={LEGAL.privacy}>Ganze Vereinbarung lesen</LegalLink></p>
          <label className="check"><input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />Ich stimme der Datenschutzvereinbarung zu.</label>
          {(error || privacy.isError) && <p role="alert" className="error">{error || 'Das hat nicht geklappt. Lade die Seite neu.'}</p>}
          <button data-write type="button" className="btn primary" disabled={!current} onClick={accept}>Einverstanden</button>
          <button type="button" className="btn" onClick={logout}>Abmelden</button>
          {!me.data?.actingBy && <button data-write type="button" className="link danger" onClick={() => setDeleting(true)}>Konto löschen</button>}
        </div>
      )}
    </Shell>
  )
}
