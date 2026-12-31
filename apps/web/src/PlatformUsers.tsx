import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { errText } from './act'
import { LOGIN_LABEL, ROLE_LABEL } from './people'
import { USER_FILTERS, UserFilter, usersFilter } from './usersFilter'

const STATUS = { ...LOGIN_LABEL, never: <span className="warnw">Nie angemeldet</span> }

/** Every account with its clubs, filtered locally. There is one request per visit, because each call writes a platform log line. */
export function PlatformUsers() {
  const q = useQuery({ queryKey: ['platform', 'users'], queryFn: api.platformUsers, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false })
  // The list names clubs by id only, the club page is addressed by slug.
  const clubs = useQuery({ queryKey: ['platform', 'clubs'], queryFn: api.platformClubs })
  const slug = new Map(clubs.data?.map((c) => [c.id, c.slug]))
  const [needle, setNeedle] = useState('')
  const [filter, setFilter] = useState<UserFilter>('all')
  const all = q.data ?? []
  const rows = usersFilter(all, needle, filter)
  return (
    <>
      <h1>Benutzer</h1>
      <p className="muted">Alle Konten über alle Vereine. Namen sieht nur der Verein.</p>
      <label className="search">Suche<input type="search" value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="E-Mail oder Verein" /></label>
      <div className="fchips" role="group" aria-label="Filter">
        {(Object.keys(USER_FILTERS) as UserFilter[]).map((k) => <button key={k} type="button" className="fchip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{USER_FILTERS[k].label} {q.data ? usersFilter(all, '', k).length : ''}</button>)}
      </div>
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {q.data && (
        <div className="scroll">
          <table className="plan">
            <thead><tr>{['Konto', 'Vereine und höchste Rolle', 'Login'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.accountId}>
                  <th scope="row">{u.email ?? <span className="muted">Keine E-Mail hinterlegt</span>}{u.platformAdmin && <small className="muted block">Plattform-Admin</small>}</th>
                  <td>
                    {u.clubs.map((c) => (
                      <span key={c.clubId} className="block">
                        {slug.has(c.clubId) ? <Link to={`/plattform/vereine/${slug.get(c.clubId)}/mitglieder`}>{c.clubName}</Link> : c.clubName}, {ROLE_LABEL[c.role]}
                      </span>
                    ))}
                    {!u.clubs.length && <span className="warnw">Kein Verein</span>}
                  </td>
                  <td>{STATUS[u.login] ?? u.login}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={3} className="muted">Kein Konto gefunden.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted">Rolle ändern, Login sperren oder neu einladen: Verein öffnen, dort unter «Mitglieder».</p>
    </>
  )
}
