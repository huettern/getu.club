import { ReactNode, useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, CLIENT_OUTDATED, Feature, Me } from './api'
import { Invite, Login } from './auth'
import { ClubSelect } from './ClubSelect'
import { hasFeature, logoUrl, needsClub } from './club'
import { Icon } from './icons'
import { EmailBanner, EmailStep, Forgot } from './email'
import { needsEmailStep, readDismissal } from './emailStep'
import { today } from './dates'
import { Admin, AdminCalendar, AdminPlan } from './admin'
import { AdminElements } from './ElementAdmin'
import { AdminSystem } from './SystemAdmin'
import { AdminGroups, AdminGymnasts } from './GymnastAdmin'
import { AdminPeople } from './PeopleAdmin'
import { AdminPay } from './PayAdmin'
import { AdminJs } from './JsAdmin'
import { Mine, Plan } from './pages'
import { Board } from './Board'
import { Attendance } from './Anwesenheit'
import { Notifications } from './Benachrichtigungen'
import { Start } from './Start'
import { Elemente } from './Elemente'
import { ElementeLists, ElementListEditor } from './ElementLists'
import { ElementPrint } from './ElementPrint'
import { ElementPage } from './Element'
import { Sheet } from './Sheet'
import { FeedbackForm } from './FeedbackForm'
import { capturePage, Draft, emptyDraft, Page, THANKS } from './feedback'
import { usePhone } from './phone'
import { Live } from './act'
import { PlatformShell } from './PlatformShell'
import { PlatformClubs, PlatformNewClub } from './PlatformClubs'
import { PlatformClubPage, PlatformFeatures, PlatformMembers, PlatformSettingsTab } from './PlatformClub'
import { PlatformSystem } from './PlatformSystem'

const ICONS = {
  home: <Icon name="start" />,
  att: <Icon name="anwesenheit" />,
  plan: <Icon name="trainingsplan" />,
  board: <Icon name="leiterplanung" />,
  el: <Icon name="elemente" />,
  mine: <Icon name="meine" />,
  fb: <Icon name="feedback" />,
  admin: <Icon name="admin" />,
}

// Label under the icon on desktop and phone; `ph` hides the link on the phone bar, `short` is the label in the phone bar only
const RailLink = ({ to, label, icon, end, gap, ph, short }: { to: string; label: string; icon: ReactNode; end?: boolean; gap?: boolean; ph?: boolean; short?: string }) => (
  <NavLink to={to} end={end} aria-label={label} data-tip={label} className={'rail-link' + (gap ? ' gap' : '') + (ph ? ' ph-hide' : '')}>{icon}<span className="lbl">{short ? <><span className="dsk">{label}</span><span className="phn">{short}</span></> : label}</span></NavLink>
)

const MoreItem = ({ to, icon, label, close }: { to: string; icon: ReactNode; label: string; close: () => void }) => (
  <Link className="more-row" to={to} onClick={close}>{icon}<span>{label}</span><Icon name="chevron" size={18} /></Link>
)

/** Phone only: grouped list (Navigation, Konto) and Abmelden apart at the bottom. */
function More({ me, manager, switchClub, logout, feedback }: { me: Me; manager: boolean; switchClub: boolean; logout: () => void; feedback: () => void }) {
  const [open, setOpen] = useState(false)
  const has = (f: Feature) => hasFeature(me, f)
  const path = useLocation().pathname
  const close = () => setOpen(false)
  return (
    <>
      <button type="button" className={'rail-link more' + ((path.startsWith('/admin') || path.startsWith('/meine') || path.startsWith('/benachrichtigungen') || path.startsWith('/elemente')) ? ' active' : '')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg><span className="lbl">Mehr</span>
      </button>
      {open && (
        <Sheet label="Mehr" onClose={close} head={<h2>{me.name}</h2>}>
          <section className="more-group" aria-labelledby="more-nav">
            <p className="lab" id="more-nav">Navigation</p>
            {has('elements') && <MoreItem to="/elemente" icon={ICONS.el} label="Elemente" close={close} />}
            {has('trainingsplan') && <MoreItem to="/meine" icon={ICONS.mine} label="Meine Einsätze" close={close} />}
            {has('trainingsplan') && <MoreItem to="/benachrichtigungen" icon={<Icon name="bell" />} label="Benachrichtigungen" close={close} />}
            {(manager || me.roles.includes('js_coach')) && <MoreItem to="/admin" icon={ICONS.admin} label="Admin" close={close} />}
          </section>
          <section className="more-group" aria-labelledby="more-acc">
            <p className="lab" id="more-acc">Konto</p>
            {switchClub && <MoreItem to="/verein" icon={<Icon name="verein" />} label="Verein wechseln" close={close} />}
            {me.platformAdmin && <MoreItem to="/plattform" icon={<Icon name="verein" />} label="Plattform (alle Vereine)" close={close} />}
            <button type="button" className="more-row" onClick={() => (close(), feedback())}>{ICONS.fb}<span>Feedback senden</span><Icon name="chevron" size={18} /></button>
          </section>
          <button type="button" className="btn more-out" onClick={logout}><Icon name="abmelden" size={18} /> Abmelden</button>
        </Sheet>
      )}
    </>
  )
}

function Account({ me, manager, switchClub, logout }: { me: Me; manager: boolean; switchClub: boolean; logout: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', off)
    document.addEventListener('keydown', off)
    return () => (document.removeEventListener('mousedown', off), document.removeEventListener('keydown', off))
  }, [open])
  return (
    <div className="account" ref={box}>
      <button className="avatar" aria-label={`Konto: ${me.name}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>{me.name.charAt(0)}</button>
      {open && (
        <div className="menu">
          <strong>{me.name}</strong>
          {hasFeature(me, 'trainingsplan') && <Link className="btn" to="/benachrichtigungen" onClick={() => setOpen(false)}>Benachrichtigungen</Link>}
          {switchClub && <Link className="btn" to="/verein" onClick={() => setOpen(false)}>Verein wechseln</Link>}
          {me.platformAdmin && <Link className="btn" to="/plattform" onClick={() => setOpen(false)}>Plattform (alle Vereine)</Link>}
          <button className="btn" onClick={logout}><Icon name="abmelden" size={18} /> Abmelden</button>
        </div>
      )}
    </div>
  )
}

/** Page as it is when the dialog opens: route plus the page's own <h1>. */
const capture = (): Page | null => capturePage(location, document.querySelector('main h1')?.textContent)

function Layout() {
  const nav = useNavigate()
  const phone = usePhone()
  // The draft lives here, above the routes, so it survives closing the dialog; logout unmounts it.
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [fb, setFb] = useState<{ page: Page | null } | null>(null)
  const [thanks, setThanks] = useState('')
  useEffect(() => {
    if (!thanks) return
    const t = setTimeout(() => setThanks(''), 8000)
    return () => clearTimeout(t)
  }, [thanks])
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const clubs = useQuery({ queryKey: ['clubs'], queryFn: api.clubs, enabled: !!me.data?.club })
  if (me.isLoading) return null
  if (!me.data) return <Navigate to="/login" replace />
  if (needsClub(me.data) || me.data.club?.status === 'suspended') return <Navigate to="/verein" replace />
  if (needsEmailStep(me.data, readDismissal(), today())) return <Navigate to="/email-hinterlegen" replace />
  const logout = async () => {
    await api.logout().catch(() => {})
    qc.clear()
    nav('/login')
  }
  const several = (clubs.data?.length ?? 0) > 1
  const has = (f: Feature) => hasFeature(me.data, f)
  const manager = me.data.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  return (
    <div className="shell">
      <nav className="rail" aria-label="Hauptmenü">
        <img className="mark" src="/brand/getu-club-symbol.svg" alt="GeTu.club" width={32} height={32} />
        {me.data.club && <div className="rail-club">{me.data.club.hasLogo && <img src={logoUrl()} alt="" />}<span>{me.data.club.name}</span></div>}
        <RailLink to="/" end label="Start" icon={ICONS.home} />
        {has('attendance') && <RailLink to="/anwesenheit" label="Anwesenheit" icon={ICONS.att} />}
        {has('trainingsplan') && <RailLink to="/trainingsplan" label="Trainingsplan" short="Plan" icon={ICONS.plan} />}
        {has('trainingsplan') && <RailLink to="/leiterplanung" label="Leiterplanung" short="Leitung" icon={ICONS.board} />}
        {has('trainingsplan') && <RailLink to="/meine" label="Meine Einsätze" icon={ICONS.mine} ph />}
        {has('elements') && <RailLink to="/elemente" label="Elemente" icon={ICONS.el} ph />}
        {(manager || me.data.roles.includes('js_coach')) && <RailLink to="/admin" label="Admin" icon={ICONS.admin} gap />}
        <button type="button" className="rail-link ph-hide fb-open" aria-label="Feedback senden" aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), setFb({ page: capture() }))}>{ICONS.fb}<span className="lbl">Feedback</span></button>
        <Account me={me.data} manager={manager} logout={logout} switchClub={several} />
        <More me={me.data} manager={manager} switchClub={several} logout={logout} feedback={() => setFb({ page: capture() })} />
      </nav>
      {fb && (
        <Sheet label="Feedback senden" modal={!phone} onClose={() => setFb(null)} head={<h2>Feedback senden</h2>}>
          <FeedbackForm me={me.data} page={fb.page} draft={draft} setDraft={setDraft} onCancel={() => setFb(null)} onSent={() => (setDraft(emptyDraft()), setFb(null), setThanks(THANKS))} />
        </Sheet>
      )}
      {thanks && <Live msg={thanks} />}
      <main>
        {me.data.club && <p className="clubbar">{me.data.club.hasLogo && <img src={logoUrl()} alt="" />}{me.data.club.name}</p>}
        {!me.data.emailVerified && <EmailBanner me={me.data} />}
        <Outlet context={me.data} />
      </main>
    </div>
  )
}

/** Route guard for a switched-off feature (stale tab, bookmark): the API would answer 403 `feature_off` anyway. */
function Gate({ f }: { f: Feature }) {
  const me = useOutletContext<Me>()
  if (hasFeature(me, f)) return <Outlet context={me} />
  return (
    <>
      <h1>Nicht verfügbar</h1>
      <p>Diese Funktion ist für deinen Verein ausgeschaltet.</p>
      <p><Link className="btn" to="/">Zur Startseite</Link></p>
    </>
  )
}

const ENV_NAME = { dev: 'Entwicklung', test: 'Testumgebung' } as const

export function App() {
  const env = useQuery({ queryKey: ['env'], queryFn: api.health, staleTime: Infinity }).data?.env
  const [outdated, setOutdated] = useState(false)
  useEffect(() => {
    const on = () => setOutdated(true)
    window.addEventListener(CLIENT_OUTDATED, on)
    return () => window.removeEventListener(CLIENT_OUTDATED, on)
  }, [])
  return (
    <>
      {outdated && <div role="alert" className="email-banner"><p>Diese Version von GeTu.club ist veraltet. Lade die Seite neu.</p><button className="btn" onClick={() => location.reload()}>Neu laden</button></div>}
      {env && env !== 'prod' && <div className="env">{ENV_NAME[env]}</div>}
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/passwort-vergessen" element={<Forgot />} />
        <Route path="/email-hinterlegen" element={<EmailStep />} />
        <Route path="/einladung/:token" element={<Invite />} />
        <Route path="/verein" element={<ClubSelect />} />
        <Route path="/elemente/uebungen/:id/drucken" element={<ElementPrint />} />
        <Route element={<Layout />}>
          <Route path="/" element={<Start />} />
          <Route element={<Gate f="trainingsplan" />}>
            <Route path="/trainingsplan" element={<Plan />} />
            <Route path="/leiterplanung" element={<Board />} />
            <Route path="/boerse" element={<Navigate to="/leiterplanung" replace />} />
            <Route path="/meine" element={<Mine />} />
          </Route>
          <Route element={<Gate f="attendance" />}>
            <Route path="/anwesenheit" element={<Attendance />} />
            <Route path="/benachrichtigungen" element={<Notifications />} />
          </Route>
          <Route element={<Gate f="elements" />}>
            <Route path="/elemente" element={<Elemente />} />
            <Route path="/elemente/:id" element={<ElementPage />} />
            <Route element={<Gate f="lists" />}>
              <Route path="/elemente/uebungen" element={<ElementeLists />} />
              <Route path="/elemente/uebungen/:id" element={<ElementListEditor />} />
            </Route>
          </Route>
          <Route path="/admin" element={<Admin />}>
            <Route index element={<Navigate to="trainingsplan" replace />} />
            <Route path="trainingsplan" element={<AdminPlan />} />
            <Route path="kalender" element={<AdminCalendar />} />
            <Route path="turnerinnen" element={<AdminGymnasts />} />
            <Route path="gruppen" element={<AdminGroups />} />
            <Route path="personen" element={<AdminPeople />} />
            <Route path="js" element={<AdminJs />} />
            <Route element={<Gate f="attendance" />}><Route path="entschaedigung" element={<AdminPay />} /></Route>
            <Route path="elemente" element={<AdminElements />} />
            <Route path="verein" element={<AdminSystem />} />
          </Route>
        </Route>
        <Route path="/plattform" element={<PlatformShell />}>
          <Route index element={<PlatformClubs />} />
          <Route path="vereine/neu" element={<PlatformNewClub />} />
          <Route path="vereine/:slug" element={<PlatformClubPage />}>
            <Route index element={<Navigate to="mitglieder" replace />} />
            <Route path="mitglieder" element={<PlatformMembers />} />
            <Route path="funktionen" element={<PlatformFeatures />} />
            <Route path="einstellungen" element={<PlatformSettingsTab />} />
          </Route>
          <Route path="system" element={<PlatformSystem />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
