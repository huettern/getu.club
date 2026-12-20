import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { errText } from './act'
import { LOGIN_LABEL, ROLE_LABEL } from './people'
import { usersFilter } from './usersFilter'

const STATUS = { ...LOGIN_LABEL, never: 'Nie angemeldet' }

/** Every account with its clubs, filtered locally. There is one request per visit, because each call writes a platform log line. */
export function PlatformUsers() {
  const q = useQuery({ queryKey: ['platform', 'users'], queryFn: api.platformUsers, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false })
  const [needle, setNeedle] = useState('')
  const rows = usersFilter(q.data ?? [], needle)
  return (
    <>
      <h1>Benutzer</h1>
      <p className="muted">Alle Konten über alle Vereine, mit der höchsten Rolle pro Verein. Konten ohne Verein sind auch aufgeführt.</p>
      <label className="search">Suche<input type="search" value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="E-Mail oder Verein" /></label>
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {q.data && (
        <div className="scroll">
          <table className="plan">
            <thead><tr>{['E-Mail', 'Vereine mit Rolle', 'Status'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.accountId}>
                  <th scope="row">{u.email ?? '–'}{u.platformAdmin && <small className="muted block">Plattform-Admin</small>}</th>
                  <td>{u.clubs.length ? u.clubs.map((c) => `${c.clubName} (${ROLE_LABEL[c.role]})`).join(', ') : <span className="muted">In keinem Verein</span>}</td>
                  <td>{STATUS[u.login] ?? u.login}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={3} className="muted">Kein Konto gefunden.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
