import { PointerEvent, ReactNode, useId, useLayoutEffect, useReducer, useRef } from 'react'

const t = (page: string, name: string, text: string) => ({ page, name, text })

/** A topic for a whole help page, without an anchor on it. */
const whole = (page: string, name: string, text: string) => ({ page, name, text, whole: true })

/** Every «?» topic: the key is the anchor on the help page `help/docs/<page>.md`, except for `whole` topics. */
export const TOPICS = {
  entsperren: t('schluessel', 'Schlüssel entsperren', 'Dein Schlüssel öffnet die verschlüsselten Daten deines Vereins. Nach dem Neuladen ist er gesperrt: Entsperre ihn, damit neue Einträge verschlüsselt gespeichert werden.'),
  wiederherstellungsblatt: t('schluessel', 'Wiederherstellungsblatt', 'Mit diesem Blatt öffnest du deinen Schlüssel, wenn du dein Passwort vergessen hast. Druck es aus und bewahre es sicher auf.'),
  vereinsschluessel: t('schluessel', 'Vereinsschlüssel', 'Damit werden die Daten deines Vereins verschlüsselt. Das Ziel: Nur freigegebene Personen können sie lesen, der Server nicht.'),
  freigabe: t('schluessel', 'Freigabe', 'Neue Personen bekommen die Vereinsschlüssel erst, wenn ein Admin sie freigibt. So kommt niemand Fremdes unbemerkt dazu.'),
  'neue-schluessel': t('schluessel', 'Neue Schlüssel', 'Jemand hat keinen Zugang mehr. Mit neuen Schlüsseln kann diese Person nichts öffnen, was ab jetzt verschlüsselt wird.'),
  'aelterer-schluessel': t('schluessel', 'Älterer Schlüssel', 'Der Server bietet einen älteren Schlüssel an, als dieses Gerät kennt, zum Beispiel nach einer Wiederherstellung aus einer Sicherung. Erst mit neuen Schlüsseln kann dieses Gerät wieder verschlüsselt speichern.'),
  'fehlende-schluessel': t('schluessel', 'Fehlende Schlüssel', 'Das Vereinsblatt öffnet noch nicht alle Vereinsschlüssel. Hol das mit «Fertigstellen» nach, damit bei einem Verlust nichts fehlt.'),
  vereinsblatt: t('schluessel', 'Vereinsblatt', 'Das Wiederherstellungsblatt des Vereins ist die Reserve, wenn alle Admins ihre Schlüssel verlieren. Damit öffnest du die Vereinsschlüssel wieder.'),
  treuhand: t('schluessel', 'Treuhand', 'Eine freiwillige Reserve: Die Plattform bewahrt den Wiederherstellungsschlüssel deines Vereins auf und kann damit alle Vereinsdaten lesen.'),
  'daten-verschluesseln': t('schluessel', 'Daten verschlüsseln', 'Manche Einträge liegen noch unverschlüsselt oder mit einem alten Schlüssel auf dem Server. Hier verschlüsselst du sie mit dem aktuellen.'),
  'zwei-admins': t('schluessel', 'Zwei Admins', 'Verliert eine Person ihren Zugang, kann die zweite weiterhin alles öffnen und neue Personen freigeben.'),
  'altes-passwort': t('schluessel', 'Altes Passwort', 'Ältere Konten brauchen einmal ein neues Passwort, damit dein Schlüssel eingerichtet werden kann.'),
  supportzugriff: t('admin-verein', 'Supportzugriff', 'Soll das Support-Team bei einem Problem helfen, erlaubst du ihm hier für eine begrenzte Zeit, Daten zu lesen. Du siehst, was es gelesen hat.'),
  protokoll: t('admin-verein', 'Protokoll', 'Zeigt, wer wann was geändert hat. So kannst du Änderungen nachvollziehen.'),
  sitzungen: t('admin-verein', 'Sitzungen', 'Eine Sitzung ist eine Anmeldung auf einem Gerät. Hier meldest du alle anderen Personen ab, zum Beispiel wenn ein Gerät verloren ging.'),
  'js-kurs': t('admin-js', 'J+S-Kurse', 'Ein Kurs bündelt Trainingszeiten für einen Zeitraum, so wie er in der NDS (Nationale Datenbank Sport) angelegt ist. Du brauchst ihn für den Export.'),
  'js-nummern': t('admin-js', 'J+S-Nummern', 'Die J+S-Nummer ordnet eine Person in der NDS zu. Wer keine hat, fehlt in der Exportdatei.'),
  'nds-export': t('admin-js', 'NDS-Export', 'Eine Datei mit der Anwesenheit des Kurses, die du selbst in der NDS hochlädst. Sie enthält nur Trainings.'),
  ansaetze: t('admin-entschaedigung', 'Ansätze', 'Wie viel dein Verein pro Einsatz und pro Fahrt entschädigt. Daraus rechnet die App die Abrechnung.'),
  abrechnung: t('admin-entschaedigung', 'Abrechnung', 'Rechnet aus der gespeicherten Anwesenheit, wie viel der Verein den Leitenden schuldet. Die App zahlt nichts aus.'),
  rotation: t('admin-trainingsplan', 'Geräte-Rotation', 'Die Reihenfolge, in der die Gruppe die Geräte durchläuft. Daraus verteilt der Plan die Geräte auf die Trainings.'),
  stammleitung: t('admin-trainingsplan', 'Stammleitung', 'Wer die Gruppe normalerweise leitet, pro Trainingszeit. So musst du die Leitung nicht jedes Mal neu einteilen.'),
  'plan-generieren': t('admin-trainingsplan', 'Plan generieren', 'Erzeugt aus Trainingszeiten, Rotation und Kalender die einzelnen Termine. Ohne diesen Schritt entstehen keine.'),
  saison: t('admin-trainingsplan', 'Saison', 'Der Saisonbeginn teilt das Jahr ein, für J+S-Kurse, Entschädigung und «Meine Einsätze».'),
  rollen: t('admin-personen', 'Rollen', 'Die Rolle bestimmt, was jemand sehen und ändern darf. J+S-Coach kommt zusätzlich dazu.'),
  katalog: t('elemente', 'Katalog', 'Die Elemente des STV (Schweizerischer Turnverband), die dein Verein durchsuchen und zu Übungen zusammenstellen kann.'),
  datenqualitaet: t('elemente', 'Datenqualität', 'Zählt, was im STV-Katalog fehlt, zum Beispiel das Gerät oder das Piktogramm eines Elements.'),
  abkuerzungen: t('elemente', 'Abkürzungen', 'Kürzel, die die Elementsuche versteht, zum Beispiel «rw» für rückwärts. Beim Suchen ersetzt sie sie durch ihre Bedeutung.'),
  jahresrangliste: t('wettkaempfe', 'Jahresrangliste', 'Zeigt pro Person den besten Wettkampf der Saison. Es zählen nur abgeschlossene Wettkämpfe.'),
  anwesenheit: whole('anwesenheit', 'Anwesenheit', 'Hier erfasst du, wer im Training war und wer geleitet hat.'),
  trainingsplan: whole('trainingsplan', 'Trainingsplan', 'Zeigt, welche Gruppe wann an welchem Gerät turnt und wer sie leitet.'),
  leiterplanung: whole('leiterplanung', 'Leiterplanung', 'Hier übernimmst du offene Trainings und gibst deine ab.'),
  'meine-einsaetze': whole('leiterplanung', 'Meine Einsätze', 'Deine nächsten Trainings, deine Verfügbarkeit und deine bisherigen Einsätze.'),
  kalender: whole('admin-kalender', 'Kalender', 'Ferien, Feiertage, Hallensperrungen und Anlässe, die der Plan berücksichtigt.'),
  abonnieren: t('admin-kalender', 'Abonnierte Kalender', 'Die App liest einen veröffentlichten Kalender (ICS) stündlich. Was du hier änderst oder ausblendest, bleibt.'),
  turnerinnen: whole('admin-turnerinnen', 'Turner:innen und Gruppen', 'Turner:innen hinzufügen und ihren Gruppen zuteilen.'),
  'wieder-oeffnen': t('wettkaempfe', 'Wieder öffnen', 'Öffnet einen abgeschlossenen Wettkampf wieder. Er verschwindet aus der Jahresrangliste, bis du ihn erneut abschliesst.'),
}
export type TopicId = keyof typeof TOPICS

export const helpHref = (id: TopicId) => `/hilfe/${TOPICS[id].page}/${'whole' in TOPICS[id] ? '' : `#${id}`}`

/** A new tab, because the unlocked key and unsaved input live only in this one. */
export const HelpLink = ({ id, children = 'Mehr dazu' }: { id: TopicId; children?: ReactNode }) => (
  <a href={helpHref(id)} target="_blank" rel="noopener">{children}<span className="sr"> (öffnet in neuem Tab)</span></a>
)

/** `hover` closes when the mouse leaves; `pinned` (click, Enter or tap) stays until Escape, an outside tap or focus leaving. */
export type HelpState = '' | 'hover' | 'pinned'
export const helpNext = (s: HelpState, e: 'click' | 'enter' | 'leave' | 'close'): HelpState =>
  e === 'click' ? (s === 'pinned' ? '' : 'pinned') : e === 'enter' ? s || 'hover' : e === 'leave' && s === 'pinned' ? s : ''

/** The round «?» with its short explanation. Only spans, so it may stand inside a paragraph. */
export function Help({ id }: { id: TopicId }) {
  const [state, send] = useReducer(helpNext, '')
  const root = useRef<HTMLSpanElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLSpanElement>(null)
  const popId = useId()
  const open = state !== ''

  useLayoutEffect(() => {
    if (!open) return
    const el = pop.current!
    // The top layer of the Popover API keeps cards with `overflow: hidden` and moved dialogs from clipping it.
    el.showPopover?.()
    const place = () => {
      const r = btn.current!.getBoundingClientRect()
      const below = r.bottom + 6
      const above = r.top - el.offsetHeight - 6
      el.style.left = `${Math.max(8, Math.min(r.left - 8, document.documentElement.clientWidth - el.offsetWidth - 8))}px`
      el.style.top = `${below + el.offsetHeight > innerHeight - 8 && above >= 8 ? above : below}px`
    }
    place()
    const away = (e: Event) => { if (!root.current!.contains(e.target as Node)) send('close') }
    // Capture phase, so that the first Escape closes only the popover and no surrounding `Sheet` sees it, wherever the focus is.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      send('close')
      // Safari and Firefox on macOS leave the focus on the page after a click; a focused field keeps it.
      if (document.activeElement === document.body || root.current!.contains(document.activeElement)) btn.current!.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => (document.removeEventListener('pointerdown', away), document.removeEventListener('keydown', esc, true), removeEventListener('scroll', place, true), removeEventListener('resize', place))
  }, [open])

  // Touch fires pointer enter too, which would open the popover and let the following click pin it unseen.
  const mouse = (e: 'enter' | 'leave') => (p: PointerEvent) => p.pointerType === 'mouse' && send(e)

  return (
    <span
      ref={root} className="help" onPointerEnter={mouse('enter')} onPointerLeave={mouse('leave')}
      onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || send('close')}
    >
      <button ref={btn} type="button" className="help-btn" aria-label={`Hilfe: ${TOPICS[id].name}`} aria-expanded={open} aria-controls={open ? popId : undefined} onClick={() => send('click')}>?</button>
      {/* `tabIndex` lets a click inside take the focus, so that Safari does not close the popover before the link is followed. */}
      {open && <span ref={pop} id={popId} className="help-pop" tabIndex={-1} {...{ popover: 'manual' }}>{TOPICS[id].text} <HelpLink id={id} /></span>}
    </span>
  )
}

/** A heading with its badge beside it, so the heading keeps its own accessible name. */
export const WithHelp = ({ id, children }: { id?: TopicId; children: ReactNode }) => (id ? <div className="headhelp">{children}<Help id={id} /></div> : <>{children}</>)
