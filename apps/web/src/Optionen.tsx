import { ReactNode, useContext } from 'react'
import { Link, Navigate, useOutletContext } from 'react-router-dom'
import { OpenSwitch } from './ActingSwitch'
import { Me } from './api'
import { ownKeys } from './apiScopes'
import { hasAppTest, useAppLinks } from './AppTest'
import { Notifications } from './Benachrichtigungen'
import { hasFeature, roleLabels } from './club'
import { fingerprint } from './crypto/keys'
import { setKeyState, useKeyState } from './crypto/store'
import { useNewSheet } from './KeyBar'
import { usePhone } from './phone'
import { VersionLine } from './shell'

/** The old address of the notification settings, which help, the apps and bookmarks still use. */
export function ToNotifications() {
  return <Navigate to={(usePhone() ? '/optionen/konto' : '/optionen') + '#benachrichtigungen'} replace />
}

const Row = ({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) => (
  <div className="orow"><div><strong>{title}</strong>{sub && <span className="muted">{sub}</span>}</div>{children}</div>
)

/** «Optionen › Mein Konto»: one's own account on one page. Password, keys and deletion are the person's own, so acting and support mode hide them (ADR 0025, ADR 0024). */
export function Options() {
  const me = useOutletContext<Me>()
  const openSwitch = useContext(OpenSwitch)
  const { acct, support } = useKeyState()
  const links = useAppLinks()
  const newSheet = useNewSheet(me)
  const own = !me.actingBy && !support
  const notify = hasFeature(me, 'trainingsplan') && !support
  const app = hasAppTest(links.data) && !support
  const plat = me.platformAdmin && !support
  const roles = roleLabels(me.roles)
  // A locked key shows neither the fingerprint nor the sheet; the line at the top may be closed, so the row opens the dialog too.
  const unlock = <button type="button" className="link" onClick={() => setKeyState({ unlock: 'open' })}>Zum Anzeigen entsperren</button>
  return (
    <div className="konto">
      <header>
        <h1>Mein Konto</h1>
        {me.name && <p className="muted">{me.name}{roles && `, ${roles}`}{me.club?.name && ` im ${me.club.name}`}</p>}
      </header>
      {me.actingBy && <p className="muted">Passwort, Schlüssel und Konto kann nur {me.name.split(' ')[0] || 'die Person'} selbst ändern.</p>}
      {support && <p className="muted">Im Supportzugriff lässt sich am Konto nichts ändern.</p>}

      {!me.actingBy && (
        <section>
          <h2>Anmeldung und Schlüssel</h2>
          <div className="card orows">
            <Row title="E-Mail" sub={me.email || 'Keine E-Mail hinterlegt'} />
            {own && <Row title="Passwort" sub="Öffnet auch deinen Schlüssel"><Link data-write className="btn" to="/passwort-aendern">Ändern</Link></Row>}
            {own && (
              <Row title="Wiederherstellungsblatt" sub="Öffnet deinen Schlüssel, wenn du das Passwort vergisst">
                {acct ? <button data-write type="button" className="btn" disabled={newSheet.busy} onClick={newSheet.sheet}>Neues Blatt erstellen</button> : unlock}
              </Row>
            )}
            {newSheet.err && <p role="alert" className="error">{newSheet.err}</p>}
            {(acct || own) && (
              <Row title="Prüfsumme" sub="Vergleiche sie persönlich mit dem Admin, der dich freigibt">
                {/* From the unlocked key and not from the server, so an admin can compare it in person before approving. */}
                {acct ? <code>{fingerprint(acct.sPk)}</code> : unlock}
              </Row>
            )}
            {ownKeys(me) && <Row title="API-Schlüssel" sub="Zugang für eigene Skripte"><Link className="btn" to="/optionen/api-schluessel">Verwalten</Link></Row>}
          </div>
        </section>
      )}

      {notify && <Notifications />}

      {app && (
        <section>
          <h2>App</h2>
          <div className="card orows">
            <Row title="App fürs Telefon"><Link className="btn" to="/optionen/app">App im Test installieren</Link></Row>
          </div>
        </section>
      )}

      {(openSwitch || plat) && (
        <section>
          <h2>Ansicht</h2>
          <div className="card orows">
            {/* Safari does not focus a clicked button, and the switcher returns the focus to where it was. */}
            {openSwitch && <Row title="Ansicht wechseln" sub="Die App als andere Rolle oder Person benutzen"><button type="button" className="btn" aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), openSwitch())}>Wechseln</button></Row>}
            {plat && <Row title="Plattform-Verwaltung" sub="Alle Vereine, Konten und Sicherungen"><Link data-write className="btn" to="/plattform">Öffnen</Link></Row>}
          </div>
        </section>
      )}

      <div className="konto-foot">
        <VersionLine />
        {own && <Link data-write className="link quiet" to="/konto-loeschen">Konto löschen</Link>}
      </div>
    </div>
  )
}
