// The sentences of the change log («Protokoll»): the server stores ids, codes, counts and dates only (table in docs/adr/0012-server-written-text.md).
import type { AuditEntry } from './api'
import { ROLE_LABEL, uiRole } from './people'
import { scopeText } from './apiScopes'

/** Display names by id, from the lists this tab has opened. */
export type AuditNames = Record<'people' | 'trainings' | 'groups' | 'halls', Map<string, string>>

const FIELDS: Record<string, string> = {
  name: 'Name', color: 'Farbe', pos: 'Reihenfolge', archived: 'Archiv', resources: 'Geräte', weekday: 'Tag', startTime: 'Beginn', endTime: 'Ende', hallId: 'Halle', facilityId: 'Halle',
  level: 'Stufe', coachesNeeded: 'Leiter benötigt', rotation: 'Rotation', perSession: 'Geräte pro Training', trainingId: 'Training', from: 'Von', to: 'Bis', label: 'Bezeichnung',
  noTraining: 'Wirkung', kind: 'Art', status: 'Status', disciplines: 'Geräte', email: 'E-Mail', roles: 'Rolle', loginLocked: 'Login-Sperre',
  hidden: 'Ausgeblendet', url: 'Link', reviewNew: 'Neue Einträge ausblenden',
  firstName: 'Vorname', lastName: 'Nachname', coachFunction: 'Funktion', jsNumber: 'J+S-Nummer',
}
const SETTINGS: Record<string, string> = {
  sessionDays: 'Sitzungsdauer (Tage)', maxFailedLogins: 'Sperre nach Fehlversuchen', lockMinutes: 'Dauer der Sperre (Minuten)', passwordMinLength: 'Passwort-Mindestlänge',
  inviteDays: 'Einmal-Link gültig (Tage)', backupEnabled: 'Automatische Sicherung', backupTime: 'Uhrzeit der Sicherung', backupKeepDays: 'Sicherungen aufbewahren (Tage)',
  clubName: 'Vereinsname', privacyUrl: 'Link zur Datenschutzerklärung', webmasterEmail: 'Webmaster (erhält Feedback und Fehlermeldungen)',
  resetMinutes: 'Link «Passwort vergessen» gültig (Minuten)', passwordResetEnabled: '«Passwort vergessen?» anbieten', usernameLoginUntil: 'Anmeldung mit Benutzername bis',
}
const RATES: Record<string, string> = { leiter: 'Leitung', hilfsleiter: 'Hilfsleitung', fahrt: 'Fahrt' }
const MAIL_KINDS: Record<string, string> = { invite: 'Einladung', reset: 'Passwort-Link', verify_email: 'E-Mail-Bestätigung', member_added: 'Hinweis auf die Mitgliedschaft', feedback: 'Rückmeldung', test: 'Test-E-Mail', join: 'Beitritt' }
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

const dmy = (d: unknown) => String(d ?? '').split('-').reverse().join('.')
const list = (v: unknown): string[] => (Array.isArray(v) ? v : [])
const label = (m: Record<string, string>, k: string) => m[k] ?? k
/** The words around a count, or nothing where the detail has none. */
const counted = (n: unknown, text: (n: number) => string) => (typeof n === 'number' ? text(n) : '')
const entries = (n: unknown) => counted(n, (c) => ` (${c} ${c === 1 ? 'Eintrag' : 'Einträge'})`)
const seasonDay = (s: any) => `${s?.startDay}. ${MONTHS[s?.startMonth - 1]}`

const roleNames = (roles: unknown) => {
  const r = list(roles) as Parameters<typeof uiRole>[0]
  const out = [r.some((x) => x === 'coach' || x === 'head_coach' || x === 'club_admin') && ROLE_LABEL[uiRole(r)], r.includes('js_coach') && 'J+S-Coach'].filter(Boolean)
  return (out.length ? out : r.includes('participant') ? ['Turner:in'] : []).join(', ')
}

/** The «Person» column: who did it, and for whom while acting as somebody else. */
export const auditPerson = (e: Pick<AuditEntry, 'personId' | 'detail'> & { action?: string }, n: AuditNames) => {
  const d = e.detail ?? {}
  if (d.by === 'platform') return 'Plattform'
  if (d.by === 'system') return 'System'
  const who = (e.personId && n.people.get(e.personId)) || 'Gelöschte Person'
  // Creating and deleting a key name its id too, but a login did that.
  if (d.apiKeyId && e.action !== 'api_key.create' && e.action !== 'api_key.delete') return `${who} (API-Schlüssel)`
  return d.actingPersonId ? `${who} als ${n.people.get(d.actingPersonId as string) ?? 'gelöschte Person'}` : who
}

/** The «Was» column. An action this build does not know shows its code. */
export const auditSentence = (e: Pick<AuditEntry, 'action' | 'detail'>, n: AuditNames): string => {
  const d: Record<string, any> = e.detail ?? {}
  const quoted = (m: Map<string, string>, id: string, gone: string) => (m.has(id) ? `«${m.get(id)}»` : gone)
  const P = (id = d.personId) => quoted(n.people, id, 'gelöschte Person')
  const T = () => quoted(n.trainings, d.trainingId, 'gelöschtes Training')
  const G = (id = d.groupId) => quoted(n.groups, id, 'gelöschte Gruppe')
  const H = () => quoted(n.halls, d.hallId, 'gelöschte Halle')
  // In «Training» · group · date the group stands without quotes.
  const session = () => `${T()} · ${n.groups.get(d.groupId) ?? 'gelöschte Gruppe'} · ${dmy(d.date)}`
  const changed = (what: string) => {
    const f = list(d.fields).map((k) => (k === 'roles' && d.roles ? `Rolle (${roleNames(d.roles)})` : k === 'loginLocked' && d.loginLocked !== undefined ? (d.loginLocked ? 'Login gesperrt' : 'Login entsperrt') : label(FIELDS, k)))
    return f.length ? `${what} geändert: ${f.join(', ')}` : `${what} geändert`
  }
  const range = () => `${dmy(d.from)} bis ${dmy(d.to)}`
  const calendar = () => `Kalendereintrag ${range()}`
  const listKind = () => (d.kind === 'routine' ? 'Übung' : 'Liste')
  const change = () => {
    const r = String(d.route ?? '')
    return r.includes('absences') ? 'Abwesenheit geändert' : r.includes('hints') ? 'Hinweis geändert' : r.includes('element-lists') ? 'Liste geändert'
      : r.startsWith('/contests') ? 'Wettkampf geändert' : r.startsWith('/attendance') ? 'Anwesenheit gespeichert' : `${d.method ?? ''} ${r}`
  }
  const linkFor = () => (d.role ? ` für ${label(ROLE_LABEL, d.role)}` : '')
  switch (e.action) {
    case 'session.create': return `Termin ${T()} ${dmy(d.date)} angelegt`
    case 'session.update': return changed(`Termin ${T()} ${dmy(d.date)}`)
    case 'group_session.update': return changed(`Gruppentermin ${session()}`)
    case 'slot.add': return `Leitungsplatz zu ${session()} hinzugefügt`
    case 'slot.remove': return `Leitungsplatz von ${session()} entfernt`
    case 'slot.assign': return `${P()} in ${session()} eingeteilt`
    case 'slot.unassign': return `${P()} aus ${session()} ausgetragen`
    case 'slot.until': return `Leitung von ${P()} in ${session()} ${d.until ? `bis ${d.until}` : 'ohne Endzeit'}`
    case 'plan.generate': return `Plan generiert: ${range()} (${d.mode === 'rebuild' ? 'an die Regeln angepasst' : 'fehlende Termine ergänzt'}): ${d.summary?.create ?? 0} neu, ${d.summary?.update ?? 0} überschrieben, ${d.summary?.remove ?? 0} entfernt`
    case 'hall.create': return `Halle ${H()} angelegt`
    case 'hall.update': return changed(`Halle ${H()}`)
    case 'training.create': return `Training ${T()} angelegt`
    case 'training.update': return changed(`Training ${T()}`)
    case 'training_time.create': return `Trainingszeit (${WEEKDAYS[d.weekday - 1] ?? ''} ${d.startTime}–${d.endTime}) zu ${T()} hinzugefügt`
    case 'training_time.update': return changed(`Trainingszeit von ${T()}`)
    case 'training_time.delete': return `Trainingszeit von ${T()} entfernt`
    case 'group.create': return `Gruppe ${G()} zu ${T()} hinzugefügt`
    case 'group.update': return changed(`Gruppe ${G()}`)
    case 'group.regular_coaches': return `Stammleitung von Gruppe ${G()} geändert${entries(d.count)}`
    case 'calendar.create': return `${calendar()} angelegt`
    case 'calendar.update': return changed(calendar())
    case 'calendar.delete': return `${calendar()} entfernt`
    case 'calendar_feed.create': return 'Kalender abonniert'
    case 'calendar_feed.update': return changed('Kalender-Abo')
    case 'calendar_feed.delete': return `Kalender-Abo entfernt${d.entries === 'keep' ? ', Einträge behalten' : d.entries === 'delete' ? ', Einträge gelöscht' : ''}`
    case 'calendar_feed.sync': return 'Abonnierter Kalender aktualisiert'
    case 'person.create': return `Person ${P()} angelegt${roleNames(d.roles) && ` (${roleNames(d.roles)})`}`
    case 'person.update': return changed(`Person ${P()}`)
    case 'person.delete': return n.people.has(d.personId) ? `Person ${P()} entfernt` : 'Eine Person entfernt'
    case 'person.reset': return `Passwort von ${P()} zurückgesetzt, neuer Einmal-Link erzeugt`
    case 'invite.create': return `Einmal-Link für ${P()} erzeugt`
    case 'invite.revoke': return `Einmal-Link für ${P()} widerrufen`
    case 'person.js_import': return `J+S-Nummern eingelesen${counted(d.count, (c) => `: ${c} gesetzt`)}`
    case 'gymnast.create': return `Turner:in ${P()} in ${G()} angelegt`
    case 'gymnast.move': return `Turner:in ${P()} von ${d.from ? G(d.from) : '–'} nach ${d.to ? G(d.to) : '–'} verschoben`
    case 'gymnast.archive': return `Turner:in ${P()} ${d.archived ? 'archiviert' : 'wiederhergestellt'}`
    case 'js.course.create': return 'J+S-Kurs angelegt'
    case 'js.course.update': return 'J+S-Kurs geändert'
    case 'js.course.archive': return `J+S-Kurs ${d.archived ? 'archiviert' : 'wiederhergestellt'}`
    case 'js.course.function': return `Funktion von ${P()} in einem J+S-Kurs geändert`
    case 'js.export': return `J+S-Kurs exportiert (${range()})`
    case 'club.create': return 'Verein angelegt'
    case 'club.logo_set': return 'Vereinslogo geändert'
    case 'club.logo_delete': return 'Vereinslogo entfernt'
    case 'settings.update': return `Einstellungen geändert: ${list(d.keys).map((k) => label(SETTINGS, k)).join(', ')}`
    case 'season.update': return `Saisonbeginn geändert: ${seasonDay(d.from)} zu ${seasonDay(d.to)}`
    case 'pay.rates': return `Ansätze geändert: ${list(d.fields).map((k) => label(RATES, k)).join(', ')}`
    case 'roster.sheet_release': return 'Neuer Schlüssel mit dem Vereins-Wiederherstellungsblatt freigegeben'
    case 'escrow.on': return 'Hinterlegung des Wiederherstellungsschlüssels bei der Plattform eingeschaltet'
    case 'escrow.off': return 'Hinterlegung des Wiederherstellungsschlüssels bei der Plattform ausgeschaltet'
    case 'backup.auto': return `Automatische Sicherung: ${d.ok ? 'erfolgreich' : 'fehlgeschlagen'}`
    case 'sessions.logout_all': return `Alle anderen Sitzungen abgemeldet${counted(d.removed, (c) => ` (${c})`)}`
    case 'acting.start': return `Handelt als ${P(d.actingPersonId)}`
    case 'acting.end': return `Ansicht als ${P(d.actingPersonId)} beendet`
    case 'acting.write': case 'api_key.write': return change()
    case 'api_key.create': return `API-Schlüssel erstellt${list(d.scopes).length ? ` (${scopeText(list(d.scopes))})` : ''}`
    case 'api_key.delete': return 'API-Schlüssel gelöscht'
    case 'join_link.create': return `Beitrittslink${linkFor()} erstellt${d.singleUse ? ', einmalig' : ''}${d.approval === false ? ', ohne Freigabe' : ''}`
    case 'join_link.delete': return `Beitrittslink${linkFor()} gelöscht`
    case 'person.join': return 'Über einen Beitrittslink beigetreten'
    case 'join_request.approve': return d.personId ? `Beitrittsanfrage von ${P()} angenommen` : 'Beitrittsanfrage angenommen'
    case 'join_request.refuse': return 'Beitrittsanfrage abgelehnt'
    case 'auth.lockout': return `Login von ${P()}${counted(d.failures, (c) => ` nach ${c} Fehlversuchen`)}${counted(d.lockMinutes, (c) => ` für ${c} Minuten`)} gesperrt`
    case 'mail.failed': return `E-Mail (${label(MAIL_KINDS, d.kind)}) konnte${counted(d.attempts, (c) => ` nach ${c} Versuchen`)} nicht gesendet werden`
    case 'mail.verify_queued': return `E-Mail-Bestätigung an ${P()} in die Warteschlange gestellt`
    case 'mail.invite_queued': return `Einladung an ${P()} in die Warteschlange gestellt`
    case 'mail.reset_queued': return `Passwort-Link an ${P()} in die Warteschlange gestellt`
    case 'mail.member_queued': return `Hinweis auf die Mitgliedschaft an ${P()} in die Warteschlange gestellt`
    case 'email.confirmed': return 'E-Mail-Adresse bestätigt'
    case 'password_reset.requested': return '«Passwort vergessen» angefordert, Link gesendet'
    case 'elements.import': {
      const parts = [counted(d.created, (c) => `${c} neu`), counted(d.changed, (c) => `${c} geändert`), counted(d.withdrawn, (c) => `${c} zurückgezogen`), counted(d.restored, (c) => `${c} wiederhergestellt`)].filter(Boolean)
      return `Elemente importiert${parts.length ? `: ${parts.join(', ')}` : ''}`
    }
    case 'abbreviations.update': return `Abkürzungen geändert${entries(d.count)}`
    case 'list.create': return `${listKind()} angelegt`
    case 'list.delete': return `${listKind()} gelöscht`
    case 'hint.delete': return `Hinweis von ${P(d.authorId)} zu Element ${d.elementId} gelöscht`
    default: return e.action
  }
}

// A leading =, +, - or @ would run as a formula in a spreadsheet (same rule as apps/api/src/system.ts).
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`

/** «Als CSV herunterladen»: the columns of `GET /audit.csv`. */
export const auditCsv = (rows: AuditEntry[], n: AuditNames) =>
  [['Zeit', 'Person', 'Bereich', 'Aktion', 'Was'], ...rows.map((r) => [r.at, auditPerson(r, n), r.area, r.action, auditSentence(r, n)])].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
