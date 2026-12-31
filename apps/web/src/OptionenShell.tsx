import { ReactNode, useEffect, useRef } from 'react'
import { Link, Navigate, Outlet, useLocation, useOutletContext } from 'react-router-dom'
import { Feature, Me } from './api'
import { hasFeature } from './club'
import { Back } from './contestUi'
import { keyState } from './crypto/store'
import { SUPPORT_PK } from './crypto/keys'
import { Icon } from './icons'
import { useKeyTasks } from './KeyBar'
import { usePhone } from './phone'

// The shell of «Optionen»: «Mein Konto» for everyone, below it the club pages, which depend on the role.

type Tab = { to: string; label: string; sub: string; admin: boolean; feature?: Feature; js?: boolean }
const GROUPS: { label: string; tabs: Tab[] }[] = [
  { label: 'Training', tabs: [
    { to: 'trainingsplan', label: 'Trainings', sub: 'Zeiten und Plan', admin: false, feature: 'trainingsplan' },
    { to: 'kalender', label: 'Kalender', sub: 'Ferien und Anlässe', admin: false, feature: 'trainingsplan' },
    { to: 'gruppen', label: 'Gruppen', sub: 'Gruppen und Farben', admin: false },
  ] },
  { label: 'Personen', tabs: [
    { to: 'turnerinnen', label: 'Turner:innen', sub: 'Namen und Gruppen', admin: false },
    { to: 'personen', label: 'Personen und Logins', sub: 'Rollen und Zugänge', admin: true },
  ] },
  { label: 'Verein', tabs: [
    { to: 'js', label: 'J+S', sub: 'Kurse und Nummern', admin: false, feature: 'attendance', js: true },
    { to: 'entschaedigung', label: 'Entschädigung', sub: 'Ansätze und Abrechnung', admin: true, feature: 'attendance' },
    { to: 'schluessel', label: 'Schlüssel', sub: 'Wer die Vereinsdaten lesen kann', admin: true },
    { to: 'support', label: 'Supportzugriff', sub: 'Zugang für die Plattform', admin: true },
    { to: 'verein', label: 'Name, Logo, Protokoll', sub: 'Angaben zum Verein', admin: true },
    { to: 'elemente', label: 'Elemente-Katalog', sub: 'Elemente des Vereins', admin: true, feature: 'elements' },
  ] },
]

const Badge = ({ n }: { n: number }) => (n ? <b className="kbadge" aria-label={`${n} offen`}>{n}</b> : null)

const Row = ({ to, label, sub, badge = 0 }: { to: string; label: string; sub: ReactNode; badge?: number }) => (
  <Link className="more-row" to={to}><span>{label}<small className="muted block">{sub}</small></span><Badge n={badge} /><Icon name="chevron" size={18} /></Link>
)

export function OptionenShell() {
  const me = useOutletContext<Me>()
  const { pathname, hash } = useLocation()
  const phone = usePhone()
  const nav = useRef<HTMLElement>(null)
  const { tasks: keyTasks } = useKeyTasks(me)
  // On a narrow screen the tab row scrolls sideways, so the active tab is kept in view.
  useEffect(() => { nav.current?.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [pathname])
  const isAdmin = me.roles.includes('club_admin')
  const manager = isAdmin || me.roles.includes('head_coach')
  const js = me.roles.includes('js_coach') // A J+S coach (Jugend und Sport) without an admin role sees only the J+S tab.
  const groups = GROUPS.map((g) => ({ label: g.label, tabs: g.tabs.filter((t) => (t.js ? js : manager && (isAdmin || !t.admin)) && (!t.feature || hasFeature(me, t.feature)) && !(t.to === 'schluessel' && keyState().support) && !(t.to === 'support' && !SUPPORT_PK)) })).filter((g) => g.tabs.length)
  const tabs = groups.flatMap((g) => g.tabs)
  const [, section, current] = pathname.split('/')
  // An admin without the role may still open /admin/js, which then shows «Nur für J+S-Coaches» (only for J+S coaches).
  if (section === 'admin' && (!tabs.length || (current && !tabs.some((t) => t.to === current) && !(current === 'js' && isAdmin)))) return <Navigate to={tabs.length ? `/admin/${tabs[0].to}` : '/optionen'} replace />

  // These two pages bring their own heading.
  const titled = section === 'optionen' ? !current || current === 'konto' : current === 'schluessel'
  if (phone) {
    // Help, the apps and bookmarks link to a part of «Mein Konto», which on a phone has its own address.
    if (pathname === '/optionen' && hash) return <Navigate to={'/optionen/konto' + hash} replace />
    if (pathname === '/optionen') return (
      <>
        <h1>Optionen</h1>
        {[{ label: 'Ich', rows: [{ to: '/optionen/konto', label: 'Mein Konto', sub: hasFeature(me, 'trainingsplan') && !keyState().support ? 'Passwort, Schlüssel, Benachrichtigungen' : 'Passwort und Schlüssel' }] },
          ...groups.map((g) => ({ label: g.label, rows: g.tabs.map((t) => ({ to: `/admin/${t.to}`, label: t.label, sub: t.to === 'schluessel' && keyTasks.some((k) => k.kind === 'sheet') ? 'Neues Vereinsblatt nötig' : t.sub, badge: t.to === 'schluessel' ? keyTasks.length : 0 })) }))].map((g) => (
          <section key={g.label} aria-label={g.label}>
            <h2 className="olab">{g.label}</h2>
            <div className="card orows">{g.rows.map((r) => <Row key={r.to} {...r} />)}</div>
          </section>
        ))}
      </>
    )
    return (
      <>
        {section === 'optionen' && current !== 'konto' ? <Back to="/optionen/konto">Mein Konto</Back> : <Back to="/optionen">Optionen</Back>}
        {!titled && <h1 className="sr">Optionen</h1>}
        <Outlet context={me} />
      </>
    )
  }
  const own = section === 'optionen'
  return (
    <>
      {!titled && <h1>Optionen</h1>}
      <div className="admin-shell">
        <nav ref={nav} className="tabs" aria-label="Optionen">
          <div className="tgroup"><Link to="/optionen" className={'tab' + (own ? ' active' : '')} aria-current={own ? 'page' : undefined}>Mein Konto</Link></div>
          {groups.map((g) => (
            <div key={g.label} className="tgroup" role="group" aria-label={g.label}>
              <span className="tglabel" aria-hidden="true">{g.label}</span>
              {g.tabs.map((t) => <Link key={t.to} to={`/admin/${t.to}`} className={'tab' + (current === t.to ? ' active' : '')} aria-current={current === t.to ? 'page' : undefined}>{t.label}{t.to === 'schluessel' && <Badge n={keyTasks.length} />}</Link>)}
            </div>
          ))}
        </nav>
        <div className="admin-main"><Outlet context={me} /></div>
      </div>
    </>
  )
}
