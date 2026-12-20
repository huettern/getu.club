import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { Icon } from './icons'
import { Account, FeedbackLink, ICONS, RailLink, useFeedback } from './shell'

/** The platform area: its own petrol rail and no club content. Only for users with `Me.platformAdmin`. */
export function PlatformShell() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const path = useLocation().pathname
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const feedback = useFeedback(me.data)
  if (me.isLoading) return null
  if (!me.data) return <Navigate to="/login" replace />
  if (!me.data.platformAdmin) return <Navigate to="/" replace />
  const logout = async () => {
    await api.logout().catch(() => {})
    qc.clear()
    nav('/login')
  }
  const system = path.startsWith('/plattform/system')
  const users = path.startsWith('/plattform/benutzer')
  return (
    <div className="shell pshell">
      <nav className="rail plat" aria-label="Plattform">
        <img className="mark" src="/brand/getu-club-symbol.svg" alt="GeTu.club" width={32} height={32} />
        <RailLink to="/plattform" label="Vereine" icon={<Icon name="verein" />} on={!system && !users} />
        <RailLink to="/plattform/benutzer" label="Benutzer" icon={ICONS.mine} />
        <RailLink to="/plattform/system" label="System" icon={ICONS.admin} />
        <FeedbackLink open={feedback.open} />
        <Account me={me.data} logout={logout} switchClub />
      </nav>
      {feedback.dialog}
      <main>
        <p className="platbar"><strong>GeTu.club Plattform</strong> · Du bist in keinem Verein. Trainings, Turner:innen und Anwesenheit der Vereine siehst du hier nicht.</p>
        <Outlet context={me.data} />
      </main>
    </div>
  )
}
