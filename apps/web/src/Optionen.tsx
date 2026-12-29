import { useContext } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { OpenSwitch } from './ActingSwitch'
import { Me } from './api'
import { keyState } from './crypto/store'
import { OwnKey } from './KeyBar'
import { VersionLine } from './shell'

/** «Optionen › Allgemein»: the tasks of one's own account. Passwort, key and deletion are the person's own, so acting and support mode hide them (ADR 0025, ADR 0024). */
export function Options() {
  const me = useOutletContext<Me>()
  const openSwitch = useContext(OpenSwitch)
  const support = !!keyState().support
  const own = !me.actingBy && !support
  return (
    <div className="options">
      <h2>Allgemein</h2>
      {me.actingBy && <p className="muted">Passwort, Schlüssel und Konto kann nur {me.name.split(' ')[0] || 'die Person'} selbst ändern.</p>}
      {support && <p className="muted">Im Supportzugriff lässt sich am Konto nichts ändern.</p>}
      {own && <Link data-write className="btn" to="/passwort-aendern">Passwort ändern</Link>}
      {/* Safari does not focus a clicked button, and the switcher returns the focus to where it was. */}
      {openSwitch && <button type="button" className="btn" aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), openSwitch())}>Ansicht wechseln</button>}
      {!me.actingBy && <OwnKey me={me} />}
      {me.platformAdmin && !support && <Link data-write className="btn" to="/plattform">Plattform (alle Vereine)</Link>}
      {own && <p className="quit"><Link data-write className="link quiet" to="/konto-loeschen">Konto löschen</Link></p>}
      <VersionLine />
    </div>
  )
}
