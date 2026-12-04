import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { Icon } from './icons'

/** The platform area: its own petrol rail and no club content. Only for `Me.platformAdmin`. */
export function PlatformShell() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const path = useLocation().pathname
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  if (me.isLoading) return null
  if (!me.data) return <Navigate to="/login" replace />
  if (!me.data.platformAdmin) return <Navigate to="/" replace />
  const logout = async () => {
    await api.logout().catch(() => {})
    qc.clear()
    nav('/login')
  }
  const system = path.startsWith('/plattform/system')
  const link = (to: string, label: string, icon: 'verein' | 'admin' | 'abmelden', on: boolean, gap?: boolean) => (
    <Link to={to} aria-label={label} data-tip={label} aria-current={on ? 'page' : undefined} className={'rail-link' + (on ? ' active' : '') + (gap ? ' gap' : '')}>
      <Icon name={icon} /><span className="lbl">{label}</span>
    </Link>
  )
  return (
    <div className="shell pshell">
      <nav className="rail plat" aria-label="Plattform">
        <img className="mark" src="/brand/getu-club-symbol.svg" alt="GeTu.club" width={32} height={32} />
        {link('/plattform', 'Vereine', 'verein', !system)}
        {link('/plattform/system', 'System', 'admin', system)}
        {link('/verein', 'Vereinswahl', 'verein', false, true)}
        <button type="button" className="rail-link" aria-label="Abmelden" data-tip="Abmelden" onClick={logout}>
          <span className="avatar" aria-hidden="true">{me.data.name.charAt(0)}</span><span className="lbl">Abmelden</span>
        </button>
      </nav>
      <main>
        <p className="platbar"><strong>GeTu.club Plattform</strong> · Du bist in keinem Verein. Trainings, Turner:innen und Anwesenheit der Vereine siehst du hier nicht.</p>
        <Outlet context={me.data} />
      </main>
    </div>
  )
}
