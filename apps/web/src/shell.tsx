import { ReactNode, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, APP_VERSION, Me } from './api'
import { hasFeature } from './club'
import { OwnKey } from './KeyBar'
import { Icon } from './icons'
import { Live } from './act'
import { keyState } from './crypto/store'
import { Sheet } from './Sheet'
import { FeedbackForm } from './FeedbackForm'
import { capturePage, Draft, emptyDraft, keepDraft, keptDraft, Page, THANKS } from './feedback'
import { usePhone } from './phone'

// The rail, shared by the club app (App.tsx) and the platform area (PlatformShell.tsx).

export const ICONS = {
  home: <Icon name="start" />,
  att: <Icon name="anwesenheit" />,
  plan: <Icon name="trainingsplan" />,
  board: <Icon name="leiterplanung" />,
  el: <Icon name="elemente" />,
  contest: <Icon name="wettkampf" />,
  mine: <Icon name="meine" />,
  fb: <Icon name="feedback" />,
  admin: <Icon name="admin" />,
}

// The icon set has no person icon. It uses the same grid and stroke as Icon.
const PERSON = (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6" /></svg>
)

// Label under the icon on desktop and phone. `ph` hides the link on the phone bar, `short` is the label used only in the phone bar, and `on` overrides the route match.
export const RailLink = ({ to, label, icon, end, ph, short, on }: { to: string; label: string; icon: ReactNode; end?: boolean; ph?: boolean; short?: string; on?: boolean }) => (
  <NavLink to={to} end={end} aria-label={short ? `${label} (${short})` : label} data-tip={label} aria-current={on === undefined ? undefined : on ? 'page' : false} className={({ isActive }) => 'rail-link' + ((on ?? isActive) ? ' active' : '') + (ph ? ' ph-hide' : '')}>{icon}<span className="lbl">{short ? <><span className="dsk">{label}</span><span className="phn">{short}</span></> : label}</span></NavLink>
)

/** Page as it is when the dialog opens: route plus the page's own <h1>. */
const capture = (): Page | null => capturePage(location, document.querySelector('main h1')?.textContent)

/** The feedback dialog and its thank-you line. Render `dialog` once, and call `open` from the button. */
export function useFeedback(me: Me | undefined) {
  const phone = usePhone()
  const [draft, setLocal] = useState<Draft>(() => keptDraft(me?.id))
  const setDraft = (d: Draft) => (me && keepDraft(me.id, d), setLocal(d))
  const [fb, setFb] = useState<{ page: Page | null } | null>(null)
  const [thanks, setThanks] = useState('')
  useEffect(() => {
    if (!thanks) return
    const t = setTimeout(() => setThanks(''), 8000)
    return () => clearTimeout(t)
  }, [thanks])
  const dialog = (
    <>
      {fb && me && (
        <Sheet label="Feedback senden" modal={!phone} onClose={() => setFb(null)} head={<h2>Feedback senden</h2>}>
          <FeedbackForm me={me} page={fb.page} draft={draft} setDraft={setDraft} onCancel={() => setFb(null)} onSent={() => (setDraft(emptyDraft()), setFb(null), setThanks(THANKS))} />
        </Sheet>
      )}
      <Live msg={thanks} />
    </>
  )
  return { open: () => setFb({ page: capture() }), dialog }
}

export const FeedbackLink = ({ open, ph }: { open: () => void; ph?: boolean }) => (
  <button type="button" className={'rail-link fb-open' + (ph ? ' ph-hide' : '')} aria-label="Feedback senden" data-tip="Feedback senden" aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), open())}>{ICONS.fb}<span className="lbl">Feedback</span></button>
)

/** App, server and API version. The server's version comes from `GET /healthz` and shows `–` until it answers. */
export function VersionLine() {
  const server = useQuery({ queryKey: ['env'], queryFn: api.health, staleTime: Infinity }).data?.version ?? '–'
  // plain <a>, not <Link>: this component is rendered without a router in tests
  return <p className="muted">App {APP_VERSION} · Server {server} · API v2 · <a href="/build-pruefen">Prüfsumme prüfen</a></p>
}

export function Account({ me, switchClub, logout, openSwitch }: { me: Me; switchClub: boolean; logout: () => void; openSwitch?: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const plat = useLocation().pathname.startsWith('/plattform')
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
      <button type="button" className="rail-link" aria-label={`Konto: ${me.name || me.email || 'Ohne Namen'}`} data-tip="Konto" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>{PERSON}<span className="lbl">Konto</span></button>
      {open && (
        <div className="menu">
          <strong>{me.name || me.email || 'Ohne Namen'}</strong>
          {/* The Konto button takes the focus first, so the switcher returns it there: this menu is gone by then. */}
          {openSwitch && <button type="button" className="btn" aria-haspopup="dialog" onClick={() => (box.current?.querySelector<HTMLElement>('button.rail-link')?.focus(), setOpen(false), openSwitch())}>Ansicht wechseln</button>}
          {hasFeature(me, 'trainingsplan') && <Link data-write className="btn" to="/benachrichtigungen" onClick={() => setOpen(false)}>Benachrichtigungen</Link>}
          {!me.actingBy && !keyState().support && <Link data-write className="btn" to="/passwort-aendern" onClick={() => setOpen(false)}>Passwort ändern</Link>}
          {switchClub && <Link className="btn" to="/verein" onClick={() => setOpen(false)}>Verein wechseln</Link>}
          {me.platformAdmin && !plat && <Link data-write className="btn" to="/plattform" onClick={() => setOpen(false)}>Plattform (alle Vereine)</Link>}
          <a className="btn" href="/hilfe/">Hilfe</a>
          <button className="btn" onClick={logout}><Icon name="abmelden" size={18} /> Abmelden</button>
          {!me.actingBy && <OwnKey me={me} />}
          {!me.actingBy && !keyState().support && <Link data-write className="link danger" to="/konto-loeschen" onClick={() => setOpen(false)}>Konto löschen</Link>}
          <VersionLine />
        </div>
      )}
    </div>
  )
}
