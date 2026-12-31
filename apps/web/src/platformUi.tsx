import { ReactNode, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { Feature } from './api'
import { FEATURE_LABEL, NEEDS } from './features'


export const FEATURE_TEXT: Record<Feature, string> = {
  trainingsplan: 'Trainingsplan, Leiterplanung, Meine Einsätze; unter «Optionen» Trainingsplan und Kalender.',
  attendance: 'Anwesenheit erfassen, Anwesenheitsliste auf der Startseite und Erinnerungen an die Leitung (Push, standardmässig an); unter «Optionen» J+S mit Export für NDS und Entschädigung.',
  elements: 'Elemente-Katalog mit Hinweisen; unter «Optionen › Elemente-Verwaltung» der Katalog-Import.',
  lists: 'Übungen und Listen zusammenstellen, prüfen, zuweisen und als A4 drucken.',
  contests: 'Wettkämpfe anlegen, Noten erfassen, Live-Rangliste und Jahresrangliste. Braucht eingerichtete Vereinsschlüssel.',
}
export const needsText = (f: Feature) => (NEEDS[f] ? `Braucht ${FEATURE_LABEL[NEEDS[f]!]}.` : '')

/** A secret the server shows only once (an invite link, a join link, an API key), with a copy button. */
export function CopyLink({ url, label = 'Einmal-Link', button = 'Link kopieren' }: { url: string; label?: string; button?: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="copylink">
      <input readOnly value={url} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(url).then(() => setDone(true), () => {})}>{done ? 'Kopiert' : button}</button>
    </div>
  )
}

/** The scaffolding of an admin page: a side list, and a scrolling row below 1024px, around one group of tabs. `to` works as in NavLink. */
export const SubNav = ({ label, tabs, children }: { label: string; tabs: [string, string][]; children: ReactNode }) => (
  <div className="admin-shell">
    <nav className="tabs" aria-label={label}>
      <div className="tgroup">{tabs.map(([to, l]) => <NavLink key={to} to={to} className="tab">{l}</NavLink>)}</div>
    </nav>
    <div className="admin-main">{children}</div>
  </div>
)
