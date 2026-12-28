import { ReactNode, useEffect, useRef, useState } from 'react'
import { VerifyBuild } from './VerifyBuild'
import { Link, Navigate, Outlet, Route, Routes, useLocation, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ACTING_ENDED, ActingEnded, api, ApiError, CLIENT_OUTDATED, endActing, Feature, Me, PRIVACY_REQUIRED, SESSION_ENDED } from './api'
import { Register, RegisterForm } from './register'
import { PrivacyGate } from './privacy'
import { AccountDeleted, DeleteAccount } from './deleteAccount'
import { ChangePassword } from './changePassword'
import { Invite, Login } from './auth'
import { ClubSelect } from './ClubSelect'
import { ActingNotice, actingNotice, hasFeature, identity, logoUrl, needsClub, roleLabels, withOwnNames } from './club'
import { dropDrafts, hasDrafts } from './drafts'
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
import { Live } from './act'
import { ActingBar } from './ActingBar'
import { ActingSwitch, Target, useSwitchView } from './ActingSwitch'
import { Sheet } from './Sheet'
import { KeyBar, KeyNotice, OwnKey, SheetPrint } from './KeyBar'
import { logout, NoSession } from './session'
import { AdminKeys } from './Schluessel'
import { keyState, resetKeys, setKeyState, useKeyState } from './crypto/store'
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
function More({ me, manager, switchClub, logout, feedback, openSwitch }: { me: Me; manager: boolean; switchClub: boolean; logout: () => void; feedback: () => void; openSwitch?: () => void }) {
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
        <Sheet label="Mehr" onClose={close} head={<h2>{me.name || me.email || 'Ohne Namen'}</h2>}>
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
            {openSwitch && <button type="button" className="more-row" aria-haspopup="dialog" onClick={() => (close(), openSwitch())}><Icon name="eye" /><span>Ansicht wechseln</span><Icon name="chevron" size={18} /></button>}
            {!me.actingBy && !keyState().support && <MoreItem to="/passwort-aendern" icon={<Icon name="eye" />} label="Passwort ändern" close={close} />}
            {switchClub && <MoreItem to="/verein" icon={<Icon name="verein" />} label="Verein wechseln" close={close} />}
            {me.platformAdmin && !keyState().support && <MoreItem to="/plattform" icon={<Icon name="verein" />} label="Plattform (alle Vereine)" close={close} />}
            <a className="more-row" href="/hilfe/"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16.5v.01" /></svg><span>Hilfe</span><Icon name="chevron" size={18} /></a>
            <button type="button" data-write className="more-row" onClick={() => (close(), feedback())}>{ICONS.fb}<span>Feedback senden</span><Icon name="chevron" size={18} /></button>
          </section>
          <button type="button" className="btn more-out" onClick={logout}><Icon name="abmelden" size={18} /> Abmelden</button>
          {!me.actingBy && <OwnKey me={me} />}
          {!me.actingBy && !keyState().support && <Link data-write className="link danger" to="/konto-loeschen" onClick={close}>Konto löschen</Link>}
          <VersionLine />
        </Sheet>
      )}
    </>
  )
}

function Layout() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const binding = useBinding(me.data)
  const { support: sup, fields } = useKeyState()
  // Keys of the chosen club: without them a served name stays empty and so would the club pages.
  const held = !!fields?.held.size && fields.clubId === me.data?.club?.id
  // After the contract release the server sends no names (ADR 0020): one's own come from the opened people list.
  const unnamed = me.data?.name === '' || me.data?.actingBy?.name === ''
  const people = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: held && unnamed })
  const who = me.data && withOwnNames(me.data, people.data)
  const clubs = useQuery({ queryKey: ['clubs'], queryFn: api.clubs, enabled: !!me.data?.club && !binding.isLoading && !binding.data && !sup })
  const feedback = useFeedback(me.data)
  const [actErr, setActErr] = useState('')
  const [picker, setPicker] = useState<'konto' | 'bar'>()
  const [toast, setToast] = useState('')
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 8000)
    return () => clearTimeout(t)
  }, [toast])
  const switchView = useSwitchView(who, setActErr, (name) => setToast(`Du bist wieder ${name || 'du selbst'}.`))
  const shown = useRef(false)
  // After a switch the control that had the focus is gone: go to the bar, or without one to the page's heading.
  const view = identity(me.data)
  const lastView = useRef(view)
  const path = useLocation().pathname
  useEffect(() => { if (me.data && !binding.isLoading) shown.current = true })
  const switched = useRef(false) // Stays set for the navigation that may follow a switch and take the heading away again.
  useEffect(() => {
    const was = lastView.current
    lastView.current = view
    const now = !!was && !!view && was !== view
    if (!now && !switched.current) return
    switched.current = now
    setTimeout(() => {
      if (!now && document.activeElement !== document.body) return
      const el = document.querySelector<HTMLElement>('.actbar .actsw') ?? document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('main')
      if (el && !el.matches('button')) el.tabIndex = -1
      el?.focus()
    })
  }, [view, path])
  // An expired session (or a logout elsewhere) must not leave keys in memory.
  useEffect(() => { if (!me.isLoading && !me.data) resetKeys() }, [me.isLoading, me.data])
  // After a switch of club, in this tab or another, the previous club's keys must neither open nor seal anything.
  const club = me.data?.club?.id
  useEffect(() => { if (!sup && fields && club && fields.clubId !== club) setKeyState({ fields: undefined }) }, [sup, fields, club])
  // Support mode is read-only: app.css hides every `data-write` control (also in portals, hence on the root).
  useEffect(() => {
    document.documentElement.classList.toggle('support-ro', !!sup)
    return () => document.documentElement.classList.remove('support-ro')
  }, [!!sup])
  if (me.isLoading) return null
    // The notice in App offers the retry, a login page would not help.
  if (!me.data && me.error instanceof ApiError && me.error.code === 'acting_ended') return null
  if (!me.data || !who) return <NoSession q={me} />
  // Only before the shell first shows: a switch drops this answer, and a blank page here would take the focus with it.
  if (binding.isLoading && !shown.current) return null
  if (sup?.ended) return <SupportEnded />
  if (!sup && binding.data) return <SupportGate s={binding.data} />
  if (!sup && (needsClub(me.data) || me.data.club?.status === 'suspended')) return <Navigate to="/verein" replace />
  if (!sup && !me.data.actingBy && needsEmailStep(me.data, readDismissal(), today())) return <Navigate to="/email-hinterlegen" replace />
  const several = (clubs.data?.length ?? 0) > 1
  const has = (f: Feature) => hasFeature(me.data, f)
  const manager = me.data.roles.some((r) => r === 'head_coach' || r === 'club_admin')
  // The switcher shows for the held roles of this club, so it stays while acting with fewer.
  const canAct = !sup && !!clubs.data?.find((c) => c.club.id === me.data!.club?.id)?.roles.some((r) => r === 'club_admin' || r === 'head_coach')
  // Account and key pages stay reachable without the club keys.
  const locked = !sup && me.data.name === '' && !!me.data.club && !held && !['/email-hinterlegen', '/wiederherstellungsblatt', '/benachrichtigungen', '/admin/schluessel', '/admin/support'].includes(path)
  const openSwitch = canAct ? () => setPicker('konto') : undefined
  const pick = (to: Target) => (setPicker(undefined), switchView(to))
  return (
    <>
    <ActingBar me={who} onSwitch={() => setPicker('bar')} onEnd={() => switchView(null)} />
    {/* A switch of view remounts everything below, so no form state of one identity is saved as another. */}
    <div className="shell" key={identity(me.data)}>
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
        <Account me={who} logout={logout} switchClub={several} openSwitch={openSwitch} />
        <More me={who} manager={manager} switchClub={several} logout={logout} feedback={feedback.open} openSwitch={openSwitch} />
      </nav>
      {feedback.dialog}
      <main>
        <SupportBar />
        {actErr && <p className="error" role="alert">{actErr}</p>}
        {me.data.club && <p className="clubbar" title={me.data.club.name}>{me.data.club.hasLogo && <img src={logoUrl()} alt="" />}{me.data.club.name}</p>}
        {!sup && !me.data.actingBy && !me.data.emailVerified && <EmailBanner me={who} />}
        {!sup && <KeyBar me={who} />}
        {locked ? <KeyNotice me={who} /> : <Outlet context={who} />}
      </main>
    </div>
    {/* Outside the keyed shell, so the status region stays and «Du bist wieder …» is announced. */}
    <Live msg={toast} />
    {/* After the shell: app.css selects `.env + .actbar + .shell`. */}
    {picker && <ActingSwitch me={who} from={picker} onPick={pick} onClose={() => setPicker(undefined)} />}
    </>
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

/** The pages of one's own account are closed while acting as a person (ADR 0025). */
export function NotActing() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  if (me.isLoading) return null
  // A page mounted without `me` would fetch it again, turn `isLoading` on and be unmounted here, without end.
  if (!me.data) return <NoSession q={me} />
  return me.data.actingBy ? <Navigate to="/" replace /> : <Outlet />
}

/** The club selection keeps «Beenden»: a suspended club sends an acting session here, where the shell and its bar are not shown. */
function ClubPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me }).data
  const [err, setErr] = useState('')
  const switchView = useSwitchView(me, setErr)
  return (
    <>
      {me && <ActingBar me={me} onEnd={() => switchView(null)} />}
      {err && <p className="error" role="alert">{err}</p>}
      <ClubSelect />
    </>
  )
}

const ENV_NAME = { dev: 'Entwicklung', test: 'Testumgebung' } as const

export function App() {
  const env = useQuery({ queryKey: ['env'], queryFn: api.health, staleTime: Infinity }).data?.env
  const [outdated, setOutdated] = useState(false)
  const qc = useQueryClient()
  const [ended, setEnded] = useState<ActingNotice>()
  const [mustAccept, setMustAccept] = useState(false)
  useEffect(() => {
    const on = () => setMustAccept(true)
    window.addEventListener(PRIVACY_REQUIRED, on)
    return () => window.removeEventListener(PRIVACY_REQUIRED, on)
  }, [])
  const stuck = useRef(false)
  useEffect(() => {
    const on = async (e: Event) => {
      const detail = (e as CustomEvent<ActingEnded>).detail
      const was = detail.was ?? qc.getQueryData<Me>(['me'])
      const unsaved = hasDrafts()
      dropDrafts()
      if (detail.me) {
        await qc.cancelQueries({ queryKey: ['me'] })
        qc.setQueryData(['me'], detail.me)
      } else if (!stuck.current) void qc.invalidateQueries({ queryKey: ['me'] }) // Once only: the next failure says the same.
      stuck.current = !detail.me
      setEnded((p) => actingNotice(detail, was, unsaved, p))
    }
    window.addEventListener(ACTING_ENDED, on)
    return () => window.removeEventListener(ACTING_ENDED, on)
  }, [qc])
  const [signedOut, setSignedOut] = useState(false)
  const path = useLocation().pathname
  useEffect(() => {
    const on = () => {
      resetKeys() // Layout's own reset does not run on «/verein» or under the privacy gate.
      setMustAccept(false) // The gate would stand in front of the login.
      // Without a `me` nobody was logged in here, so there is nothing to explain.
      if (!qc.getQueryData(['me'])) return
      setSignedOut(true)
      qc.setQueryData(['me'], null) // Every page without `me` goes to the login.
    }
    window.addEventListener(SESSION_ENDED, on)
    return () => window.removeEventListener(SESSION_ENDED, on)
  }, [qc])
  useEffect(() => {
    const on = () => setOutdated(true)
    window.addEventListener(CLIENT_OUTDATED, on)
    return () => window.removeEventListener(CLIENT_OUTDATED, on)
  }, [])
  return (
    <>
      {outdated && <div role="alert" className="email-banner"><p>Diese Version von GeTu.club ist veraltet. Lade die Seite neu.</p><button className="btn" onClick={() => location.reload()}>Neu laden</button></div>}
      {ended && (
        <div role="alert" className="actend">
          <p>
            <strong>{ended.still ? 'Die Ansicht wurde gewechselt.' : `Die Ansicht als ${ended.name || 'andere Person'} ist beendet.`}</strong><br />
            {ended.lost && 'Deine letzte Änderung wurde nicht gespeichert. '}
            {ended.stuck ? 'Der Wechsel zurück hat nicht geklappt.' : !ended.still && `Du bist wieder ${ended.me || 'du selbst'}.`}
          </p>
          {ended.stuck && <button type="button" className="btn primary" onClick={() => void endActing()}>Nochmals versuchen</button>}
          <button type="button" className="btn" onClick={() => setEnded(undefined)}>Verstanden</button>
        </div>
      )}
      {signedOut && path === '/login' && <div role="alert" className="email-banner"><p>Du wurdest abgemeldet. Melde dich wieder an. Nicht gespeicherte Eingaben sind verloren.</p><button type="button" className="btn" onClick={() => setSignedOut(false)}>Verstanden</button></div>}
      {env && env !== 'prod' && <div className="env">{ENV_NAME[env]}</div>}
      {/* In place of every page: the server refuses all of them until the agreement is accepted. */}
      {mustAccept ? <PrivacyGate onDone={() => (qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'env' }), setMustAccept(false))} /> : <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/passwort-vergessen" element={<Forgot />} />
        <Route element={<NotActing />}>
          <Route path="/email-hinterlegen" element={<EmailStep />} />
          <Route path="/wiederherstellungsblatt" element={<SheetPrint />} />
          <Route path="/konto-loeschen" element={<DeleteAccount />} />
          <Route path="/passwort-aendern" element={<ChangePassword />} />
        </Route>
        <Route path="/einladung/:token" element={<Invite />} />
        <Route path="/registrieren" element={<Register />} />
        <Route path="/registrieren/:token" element={<RegisterForm />} />
        <Route path="/konto-geloescht" element={<AccountDeleted />} />
        <Route path="/verein" element={<ClubPage />} />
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
      </Routes>}
    </>
  )
}
