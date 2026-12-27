import { ReactNode, useEffect, useState } from 'react'
import { VerifyBuild } from './VerifyBuild'
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, CLIENT_OUTDATED, Feature, Me, MemberRole } from './api'
import { Invite, Login } from './auth'
import { ClubSelect } from './ClubSelect'
import { hasFeature, logoUrl, lowerRoles, needsClub, roleLabels } from './club'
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
import { Wettkaempfe } from './Wettkaempfe'
import { WettkampfPage } from './Wettkampf'
import { WettkampfForm } from './WettkampfForm'
import { Jahresrangliste, Turnerin } from './Jahresrangliste'
import { Elemente } from './Elemente'
import { ElementeLists, ElementListEditor } from './ElementLists'
import { ElementPrint } from './ElementPrint'
import { ElementPage } from './Element'
import { Account, FeedbackLink, ICONS, RailLink, useFeedback, VersionLine } from './shell'
import { errText } from './act'
import { Sheet } from './Sheet'
import { KeyBar, OwnFingerprint, SheetPrint } from './KeyBar'
import { AdminKeys } from './Schluessel'
import { keyState, resetKeys, useKeyState } from './crypto/store'
import { AdminSupport, PlatformSupport, SupportBar, SupportEnded, SupportGate, useBinding } from './Support'
import { PlatformShell } from './PlatformShell'
import { PlatformClubs, PlatformNewClub } from './PlatformClubs'
import { PlatformClubPage, PlatformFeatures, PlatformMembers, PlatformSettingsTab } from './PlatformClub'
import { PlatformSystem } from './PlatformSystem'
import { PlatformUsers } from './PlatformUsers'

const MoreItem = ({ to, icon, label, sub, close }: { to: string; icon: ReactNode; label: string; sub?: string; close: () => void }) => (
  <Link className="more-row" to={to} onClick={close}>{icon}<span>{label}{sub && <small className="muted block">{sub}</small>}</span><Icon name="chevron" size={18} /></Link>
)

/** Phone only: a grouped list (Navigation, Konto = account), with Abmelden (log out) apart at the bottom. */
function More({ me, manager, switchClub, logout, feedback, actAs }: { me: Me; manager: boolean; switchClub: boolean; logout: () => void; feedback: () => void; actAs: (r: MemberRole) => void }) {
  const [open, setOpen] = useState(false)
  const has = (f: Feature) => hasFeature(me, f)
  const path = useLocation().pathname
  const close = () => setOpen(false)
  return (
    <>
      <button type="button" className={'rail-link more' + ((path.startsWith('/admin') || path.startsWith('/meine') || path.startsWith('/benachrichtigungen') || path.startsWith('/elemente') || path.startsWith('/wettkaempfe')) ? ' active' : '')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg><span className="lbl">Mehr</span>
      </button>
      {open && (
        <Sheet label="Mehr" onClose={close} head={<h2>{me.name}</h2>}>
          <section className="more-group" aria-labelledby="more-nav">
            <p className="lab" id="more-nav">Navigation</p>
            {has('contests') && <MoreItem to="/wettkaempfe" icon={ICONS.contest} label="Wettkämpfe" sub="Rangliste, Noten, Jahresrangliste" close={close} />}
            {has('elements') && <MoreItem to="/elemente" icon={ICONS.el} label="Elemente" close={close} />}
            {has('trainingsplan') && <MoreItem to="/meine" icon={ICONS.mine} label="Meine Einsätze" close={close} />}
            {has('trainingsplan') && !keyState().support && <MoreItem to="/benachrichtigungen" icon={<Icon name="bell" />} label="Benachrichtigungen" close={close} />}
            {(manager || me.roles.includes('js_coach')) && <MoreItem to="/admin" icon={ICONS.admin} label="Admin" close={close} />}
          </section>
          <section className="more-group" aria-labelledby="more-acc">
            <p className="lab" id="more-acc">Konto</p>
            {!me.actingRole && lowerRoles(me.roles).map((r) => <button key={r} data-write type="button" className="more-row" onClick={() => (close(), actAs(r))}><span>Als {roleLabels([r])} ansehen</span><Icon name="chevron" size={18} /></button>)}
            {switchClub && <MoreItem to="/verein" icon={<Icon name="verein" />} label="Verein wechseln" close={close} />}
            {me.platformAdmin && !keyState().support && <MoreItem to="/plattform" icon={<Icon name="verein" />} label="Plattform (alle Vereine)" close={close} />}
            <a className="more-row" href="/hilfe/"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16.5v.01" /></svg><span>Hilfe</span><Icon name="chevron" size={18} /></a>
            <button type="button" data-write className="more-row" onClick={() => (close(), feedback())}>{ICONS.fb}<span>Feedback senden</span><Icon name="chevron" size={18} /></button>
          </section>
          <button type="button" className="btn more-out" onClick={logout}><Icon name="abmelden" size={18} /> Abmelden</button>
          <OwnFingerprint />
          <VersionLine />
        </Sheet>
      )}
    </>
  )
}

function Layout() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const binding = useBinding(me.data)
  const sup = useKeyState().support
  const clubs = useQuery({ queryKey: ['clubs'], queryFn: api.clubs, enabled: !!me.data?.club && !binding.isLoading && !binding.data && !sup })
  const feedback = useFeedback(me.data)
  const [actErr, setActErr] = useState('')
  // An expired session (or a logout elsewhere) must not leave keys in memory.
  useEffect(() => { if (!me.isLoading && !me.data) resetKeys() }, [me.isLoading, me.data])
  // Support mode is read-only: app.css hides every `data-write` control (also in portals, hence on the root).
  useEffect(() => {
    document.documentElement.classList.toggle('support-ro', !!sup)
    return () => document.documentElement.classList.remove('support-ro')
  }, [!!sup])
  if (me.isLoading) return null
  if (!me.data) return <Navigate to="/login" replace />
  if (binding.isLoading) return null
  if (sup?.ended) return <SupportEnded />
  if (!sup && binding.data) return <SupportGate s={binding.data} />
  if (!sup && (needsClub(me.data) || me.data.club?.status === 'suspended')) return <Navigate to="/verein" replace />
  if (!sup && needsEmailStep(me.data, readDismissal(), today())) return <Navigate to="/email-hinterlegen" replace />
  const logout = async () => {
    await api.logout().catch(() => {})
    qc.clear()
    resetKeys()
    if (sup) location.assign('/login') // the full load also drops what was decrypted
    else nav('/login')
  }
  // The server now answers as the lowered role: every cached answer may differ.
  const setMe = (next: Me) => (qc.clear(), qc.setQueryData(['me'], next), nav('/'))
  const run = (p: Promise<Me>) => p.then((m) => (setActErr(''), setMe(m))).catch((e) => setActErr(errText(e)))
  const actAs = (r: MemberRole) => run(api.setActingRole(r))
  const several = (clubs.data?.length ?? 0) > 1
  const has = (f: Feature) => hasFeature(me.data, f)
  const manager = me.data.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  return (
    <div className="shell">
      <nav className="rail" aria-label="Hauptmenü">
        <img className="mark" src="/brand/getu-club-symbol.svg" alt="GeTu.club" width={32} height={32} />
        {me.data.club && <div className="rail-club">{me.data.club.hasLogo && <img src={logoUrl()} alt="" />}<span title={me.data.club.name}>{me.data.club.name}</span></div>}
        <RailLink to="/" end label="Start" icon={ICONS.home} />
        {has('attendance') && <RailLink to="/anwesenheit" label="Anwesenheit" icon={ICONS.att} />}
        {has('trainingsplan') && <RailLink to="/trainingsplan" label="Trainingsplan" short="Plan" icon={ICONS.plan} />}
        {has('trainingsplan') && <RailLink to="/leiterplanung" label="Leiterplanung" short="Leitung" icon={ICONS.board} />}
        {has('contests') && <RailLink to="/wettkaempfe" label="Wettkämpfe" icon={ICONS.contest} ph />}
        {has('trainingsplan') && <RailLink to="/meine" label="Meine Einsätze" icon={ICONS.mine} ph />}
        {has('elements') && <RailLink to="/elemente" label="Elemente" icon={ICONS.el} ph />}
        {!sup && <FeedbackLink open={feedback.open} ph />}
        {(manager || me.data.roles.includes('js_coach')) && <RailLink to="/admin" label="Admin" icon={ICONS.admin} ph />}
        <Account me={me.data} logout={logout} switchClub={several} actAs={sup ? undefined : actAs} />
        <More me={me.data} manager={manager} switchClub={several} logout={logout} feedback={feedback.open} actAs={actAs} />
      </nav>
      {feedback.dialog}
      <main>
        <SupportBar />
        {me.data.actingRole && <p className="actbar" role="status">Du siehst GeTu als {roleLabels([me.data.actingRole])}. <button data-write type="button" className="btn" onClick={() => run(api.clearActingRole())}>Zurück</button></p>}
        {actErr && <p className="error" role="alert">{actErr}</p>}
        {me.data.club && <p className="clubbar" title={me.data.club.name}>{me.data.club.hasLogo && <img src={logoUrl()} alt="" />}{me.data.club.name}</p>}
        {!sup && !me.data.emailVerified && <EmailBanner me={me.data} />}
        {!sup && <KeyBar me={me.data} />}
        <Outlet context={me.data} />
      </main>
    </div>
  )
}

/** Route guard for a switched-off feature, for a stale tab or a bookmark. The API would answer 403 `feature_off` anyway. */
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
        <Route path="/wiederherstellungsblatt" element={<SheetPrint />} />
        <Route path="/build-pruefen" element={<VerifyBuild />} />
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
          <Route element={<Gate f="contests" />}>
            <Route path="/wettkaempfe" element={<Wettkaempfe />} />
            <Route path="/wettkaempfe/neu" element={<WettkampfForm />} />
            <Route path="/wettkaempfe/jahresrangliste" element={<Jahresrangliste />} />
            <Route path="/wettkaempfe/turnerin/:personId" element={<Turnerin />} />
            <Route path="/wettkaempfe/:id" element={<WettkampfPage />} />
            <Route path="/wettkaempfe/:id/bearbeiten" element={<WettkampfForm />} />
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
            <Route path="schluessel" element={<AdminKeys />} />
            <Route path="support" element={<AdminSupport />} />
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
          <Route path="benutzer" element={<PlatformUsers />} />
          <Route path="support" element={<PlatformSupport />} />
          <Route path="system/:tab?" element={<PlatformSystem />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
