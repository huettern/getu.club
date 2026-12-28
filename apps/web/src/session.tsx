import { Navigate, useRouteError } from 'react-router-dom'
import { api, ApiError } from './api'
import { hasDrafts, leave } from './drafts'

/**
 * Logs out. The full page load drops everything in memory: keys, decrypted names and cached answers.
 * With unsaved work it asks first, because afterwards nothing can be saved any more.
 * If the request fails the session cookie is still valid, so the page stays and says so.
 */
export async function logout() {
  if (hasDrafts() && !window.confirm('Ungespeicherte Änderungen: Nicht alles ist gespeichert. Beim Abmelden wird es verworfen. Trotzdem abmelden?')) return
  try {
    await api.logout()
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) return window.alert('Abmelden hat nicht geklappt. Du bist noch angemeldet. Prüfe die Verbindung und versuche es nochmals.')
  }
  leave.confirmed = true
  location.assign('/login')
}

/** For a page without `me`: the login only when there is no session, else a retry, because a server or network error says nothing about the session. */
export function NoSession({ q }: { q: { error: unknown; refetch: () => unknown } }) {
  if (!q.error || (q.error instanceof ApiError && q.error.status === 401)) return <Navigate to="/login" replace />
  return (
    <div role="alert" className="email-banner">
      <p>Der Server antwortet gerade nicht. Prüfe deine Verbindung und versuche es nochmals.</p>
      <button type="button" className="btn" onClick={() => void q.refetch()}>Nochmals versuchen</button>
    </div>
  )
}

/** The router's error page, in place of its English default. */
export function Crashed() {
  console.error(useRouteError())
  return (
    <div role="alert" className="email-banner">
      <p>Etwas ist schiefgelaufen. Lade die Seite neu.</p>
      <button type="button" className="btn primary" onClick={() => location.reload()}>Neu laden</button>
    </div>
  )
}
