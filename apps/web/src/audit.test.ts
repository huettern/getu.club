import { expect, test } from 'vitest'
import type { AuditEntry } from './api'
import { auditCsv, auditPerson, auditSentence, type AuditNames } from './audit'
import { UNREADABLE } from './names'

const names: AuditNames = {
  people: new Map([['p', 'Lea'], ['q', 'Kevin'], ['x', UNREADABLE]]),
  trainings: new Map([['t', 'Ti Montag']]),
  groups: new Map([['g', 'Ti 4'], ['h', 'Ti 5']]),
  halls: new Map([['a', 'Turnhalle']]),
}
const gs = { trainingId: 't', groupId: 'g', date: '2026-11-13' }
const S = '«Ti Montag» · Ti 4 · 13.11.2026'
const span = { from: '2027-02-01', to: '2027-02-14' }

const CASES: [string, object, string][] = [
  ['session.create', { sessionId: 's', trainingId: 't', date: '2026-11-13' }, 'Termin «Ti Montag» 13.11.2026 angelegt'],
  ['session.update', { trainingId: 't', date: '2026-11-13', fields: ['startTime', 'hallId'] }, 'Termin «Ti Montag» 13.11.2026 geändert: Beginn, Halle'],
  ['group_session.update', { ...gs, fields: ['resources'] }, `Gruppentermin ${S} geändert: Geräte`],
  ['slot.add', gs, `Leitungsplatz zu ${S} hinzugefügt`],
  ['slot.remove', gs, `Leitungsplatz von ${S} entfernt`],
  ['slot.assign', { ...gs, personId: 'p' }, `«Lea» in ${S} eingeteilt`],
  ['slot.unassign', { ...gs, personId: 'p' }, `«Lea» aus ${S} ausgetragen`],
  ['slot.until', { ...gs, personId: 'p', until: '19:30' }, `Leitung von «Lea» in ${S} bis 19:30`],
  ['slot.until', { ...gs, personId: 'p', until: null }, `Leitung von «Lea» in ${S} ohne Endzeit`],
  ['plan.generate', { from: '2026-08-01', to: '2026-12-31', mode: 'fill', summary: { create: 12, update: 3, remove: 1 } }, 'Plan generiert: 01.08.2026 bis 31.12.2026 (fehlende Termine ergänzt): 12 neu, 3 überschrieben, 1 entfernt'],
  ['plan.generate', { from: '2026-08-01', to: '2026-12-31', mode: 'rebuild', summary: { create: 0, update: 0, remove: 0 } }, 'Plan generiert: 01.08.2026 bis 31.12.2026 (an die Regeln angepasst): 0 neu, 0 überschrieben, 0 entfernt'],
  ['hall.create', { hallId: 'a' }, 'Halle «Turnhalle» angelegt'],
  ['hall.update', { hallId: 'a', fields: ['resources'] }, 'Halle «Turnhalle» geändert: Geräte'],
  ['training.create', { trainingId: 't' }, 'Training «Ti Montag» angelegt'],
  ['training.update', { trainingId: 't', fields: ['name'] }, 'Training «Ti Montag» geändert: Name'],
  ['training_time.create', { trainingId: 't', weekday: 1, startTime: '18:00', endTime: '20:00' }, 'Trainingszeit (Montag 18:00–20:00) zu «Ti Montag» hinzugefügt'],
  ['training_time.update', { timeId: 'i', trainingId: 't', fields: ['startTime'] }, 'Trainingszeit von «Ti Montag» geändert: Beginn'],
  ['training_time.delete', { timeId: 'i', trainingId: 't' }, 'Trainingszeit von «Ti Montag» entfernt'],
  ['group.create', { groupId: 'g', trainingId: 't' }, 'Gruppe «Ti 4» zu «Ti Montag» hinzugefügt'],
  ['group.update', { groupId: 'g', fields: ['level'] }, 'Gruppe «Ti 4» geändert: Stufe'],
  ['group.regular_coaches', { groupId: 'g', count: 2 }, 'Stammleitung von Gruppe «Ti 4» geändert (2 Einträge)'],
  ['calendar.create', { entryId: 'e', ...span }, 'Kalendereintrag 01.02.2027 bis 14.02.2027 angelegt'],
  ['calendar.update', { entryId: 'e', ...span, fields: ['label'] }, 'Kalendereintrag 01.02.2027 bis 14.02.2027 geändert: Bezeichnung'],
  ['calendar.delete', { entryId: 'e', ...span }, 'Kalendereintrag 01.02.2027 bis 14.02.2027 entfernt'],
  ['calendar.update', { entryId: 'e', ...span, fields: ['hidden'] }, 'Kalendereintrag 01.02.2027 bis 14.02.2027 geändert: Ausgeblendet'],
  ['calendar_feed.create', { feedId: 'f' }, 'Kalender abonniert'],
  ['calendar_feed.update', { feedId: 'f', fields: ['name', 'url', 'reviewNew'] }, 'Kalender-Abo geändert: Name, Link, Neue Einträge ausblenden'],
  ['calendar_feed.delete', { feedId: 'f', entries: 'keep' }, 'Kalender-Abo entfernt, Einträge behalten'],
  ['calendar_feed.delete', { feedId: 'f', entries: 'delete' }, 'Kalender-Abo entfernt, Einträge gelöscht'],
  ['calendar_feed.sync', { feedId: 'f' }, 'Abonnierter Kalender aktualisiert'],
  ['person.create', { personId: 'p', roles: ['coach', 'head_coach', 'js_coach'] }, 'Person «Lea» angelegt (Hauptleitung, J+S-Coach)'],
  ['person.update', { personId: 'p', fields: ['name', 'email', 'roles', 'loginLocked'], roles: ['coach'], loginLocked: true }, 'Person «Lea» geändert: Name, E-Mail, Rolle (Leitung), Login gesperrt'],
  ['person.delete', { personId: 'gone' }, 'Eine Person entfernt'],
  ['person.reset', { personId: 'p' }, 'Passwort von «Lea» zurückgesetzt, neuer Einmal-Link erzeugt'],
  ['invite.create', { personId: 'p' }, 'Einmal-Link für «Lea» erzeugt'],
  ['invite.revoke', { personId: 'p' }, 'Einmal-Link für «Lea» widerrufen'],
  ['person.js_import', { count: 12 }, 'J+S-Nummern eingelesen: 12 gesetzt'],
  ['gymnast.create', { personId: 'q', groupId: 'g' }, 'Turner:in «Kevin» in «Ti 4» angelegt'],
  ['gymnast.move', { personId: 'q', from: 'g', to: 'h' }, 'Turner:in «Kevin» von «Ti 4» nach «Ti 5» verschoben'],
  ['gymnast.move', { personId: 'q', from: null, to: 'gone' }, 'Turner:in «Kevin» von – nach gelöschte Gruppe verschoben'],
  ['gymnast.archive', { personId: 'q', archived: true }, 'Turner:in «Kevin» archiviert'],
  ['gymnast.archive', { personId: 'q', archived: false }, 'Turner:in «Kevin» wiederhergestellt'],
  ['js.course.create', { courseId: 'c' }, 'J+S-Kurs angelegt'],
  ['js.course.update', { courseId: 'c' }, 'J+S-Kurs geändert'],
  ['js.course.archive', { courseId: 'c', archived: true }, 'J+S-Kurs archiviert'],
  ['js.course.archive', { courseId: 'c', archived: false }, 'J+S-Kurs wiederhergestellt'],
  ['js.course.function', { courseId: 'c', personId: 'p' }, 'Funktion von «Lea» in einem J+S-Kurs geändert'],
  ['js.export', { courseId: 'c', from: '2026-08-01', to: '2026-12-31', lines: 3 }, 'J+S-Kurs exportiert (01.08.2026 bis 31.12.2026)'],
  ['club.create', { slug: 'x' }, 'Verein angelegt'],
  ['club.logo_set', { type: 'image/png', bytes: 1 }, 'Vereinslogo geändert'],
  ['club.logo_delete', {}, 'Vereinslogo entfernt'],
  ['settings.update', { keys: ['clubName'] }, 'Einstellungen geändert: Vereinsname'],
  ['season.update', { from: { startMonth: 8, startDay: 1 }, to: { startMonth: 9, startDay: 1 } }, 'Saisonbeginn geändert: 1. August zu 1. September'],
  ['pay.rates', { fields: ['leiter', 'fahrt'] }, 'Ansätze geändert: Leitung, Fahrt'],
  ['roster.sheet_release', {}, 'Neuer Schlüssel mit dem Vereins-Wiederherstellungsblatt freigegeben'],
  ['escrow.on', {}, 'Hinterlegung des Wiederherstellungsschlüssels bei der Plattform eingeschaltet'],
  ['escrow.off', {}, 'Hinterlegung des Wiederherstellungsschlüssels bei der Plattform ausgeschaltet'],
  ['backup.auto', { ok: true }, 'Automatische Sicherung: erfolgreich'],
  ['backup.auto', { ok: false }, 'Automatische Sicherung: fehlgeschlagen'],
  ['sessions.logout_all', { removed: 4 }, 'Alle anderen Sitzungen abgemeldet (4)'],
  ['acting.start', { actingPersonId: 'q' }, 'Handelt als «Kevin»'],
  ['acting.end', { actingPersonId: 'q' }, 'Ansicht als «Kevin» beendet'],
  ['acting.write', { method: 'PUT', route: '/me/absences/:date' }, 'Abwesenheit geändert'],
  ['acting.write', { method: 'POST', route: '/packets/getu/elements/:id/hints' }, 'Hinweis geändert'],
  ['acting.write', { method: 'PUT', route: '/packets/getu/element-lists/:id' }, 'Liste geändert'],
  ['acting.write', { method: 'PATCH', route: '/contests/:id' }, 'Wettkampf geändert'],
  ['acting.write', { method: 'PUT', route: '/attendance/:date' }, 'Anwesenheit gespeichert'],
  ['acting.write', { method: 'POST', route: '/me/devices' }, 'POST /me/devices'],
  ['auth.lockout', { personId: 'p', failures: 5, lockMinutes: 15 }, 'Login von «Lea» nach 5 Fehlversuchen für 15 Minuten gesperrt'],
  ['mail.failed', { mailId: 'm', kind: 'invite', attempts: 4 }, 'E-Mail (Einladung) konnte nach 4 Versuchen nicht gesendet werden'],
  ['mail.verify_queued', { personId: 'p' }, 'E-Mail-Bestätigung an «Lea» in die Warteschlange gestellt'],
  ['mail.invite_queued', { personId: 'p' }, 'Einladung an «Lea» in die Warteschlange gestellt'],
  ['mail.reset_queued', { personId: 'p' }, 'Passwort-Link an «Lea» in die Warteschlange gestellt'],
  ['mail.member_queued', { personId: 'p' }, 'Hinweis auf die Mitgliedschaft an «Lea» in die Warteschlange gestellt'],
  ['join_link.create', { linkId: 'l', role: 'coach', singleUse: true, approval: false }, 'Beitrittslink für Leitung erstellt, einmalig, ohne Freigabe'],
  ['join_link.create', { linkId: 'l', role: 'head_coach', singleUse: false, approval: true }, 'Beitrittslink für Hauptleitung erstellt'],
  ['join_link.delete', { linkId: 'l' }, 'Beitrittslink gelöscht'],
  ['person.join', { personId: 'p', linkId: 'l' }, 'Über einen Beitrittslink beigetreten'],
  ['join_request.approve', { requestId: 'r', personId: 'p' }, 'Beitrittsanfrage von «Lea» angenommen'],
  ['join_request.refuse', { requestId: 'r' }, 'Beitrittsanfrage abgelehnt'],
  ['api_key.create', { apiKeyId: 'k', scopes: ['attendance:read', 'people:write'] }, 'API-Schlüssel erstellt (Anwesenheit: Lesen, Personen und Turner:innen: Lesen und Schreiben)'],
  ['api_key.delete', { apiKeyId: 'k' }, 'API-Schlüssel gelöscht'],
  ['api_key.write', { apiKeyId: 'k', method: 'PUT', route: '/attendance/:date' }, 'Anwesenheit gespeichert'],
  ['mail.failed', { mailId: 'm', kind: 'join', attempts: 2 }, 'E-Mail (Beitritt) konnte nach 2 Versuchen nicht gesendet werden'],
  ['email.confirmed', {}, 'E-Mail-Adresse bestätigt'],
  ['password_reset.requested', { personId: 'p' }, '«Passwort vergessen» angefordert, Link gesendet'],
  ['elements.import', { created: 3, changed: 1, withdrawn: 0, restored: 0 }, 'Elemente importiert: 3 neu, 1 geändert, 0 zurückgezogen, 0 wiederhergestellt'],
  ['abbreviations.update', { count: 40 }, 'Abkürzungen geändert (40 Einträge)'],
  ['list.create', { listId: 'l', kind: 'list' }, 'Liste angelegt'],
  ['list.delete', { listId: 'l', kind: 'routine' }, 'Übung gelöscht'],
  ['hint.delete', { hintId: 'i', elementId: 123, authorId: 'p' }, 'Hinweis von «Lea» zu Element 123 gelöscht'],
]

test.each(CASES)('%s', (action, detail, want) => {
  expect(auditSentence({ action, detail: detail as Record<string, unknown> }, names)).toBe(want)
})

test('unknown action shows its code; an unreadable name and missing detail do not crash', () => {
  expect(auditSentence({ action: 'thing.new', detail: {} }, names)).toBe('thing.new')
  expect(auditSentence({ action: 'invite.create', detail: { personId: 'x' } }, names)).toBe('Einmal-Link für «(nicht lesbar)» erzeugt')
  for (const [action] of CASES) expect(() => auditSentence({ action, detail: {} }, names)).not.toThrow()
})

test('a missing count is left out of the sentence', () => {
  const said = (action: string) => auditSentence({ action, detail: { personId: 'p', groupId: 'g', kind: 'invite' } }, names)
  expect(['group.regular_coaches', 'person.js_import', 'sessions.logout_all', 'auth.lockout', 'mail.failed', 'elements.import', 'abbreviations.update'].map(said)).toEqual([
    'Stammleitung von Gruppe «Ti 4» geändert',
    'J+S-Nummern eingelesen',
    'Alle anderen Sitzungen abgemeldet',
    'Login von «Lea» gesperrt',
    'E-Mail (Einladung) konnte nicht gesendet werden',
    'Elemente importiert',
    'Abkürzungen geändert',
  ])
})

test('person column: acting, platform, system, deleted', () => {
  expect(auditPerson({ personId: 'p', detail: { actingPersonId: 'q' } }, names)).toBe('Lea als Kevin')
  expect(auditPerson({ personId: 'p', detail: { apiKeyId: 'k' } }, names)).toBe('Lea (API-Schlüssel)')
  expect(auditPerson({ personId: 'p', action: 'api_key.create', detail: { apiKeyId: 'k' } }, names)).toBe('Lea')
  expect(auditPerson({ personId: null, detail: { by: 'platform' } }, names)).toBe('Plattform')
  expect(auditPerson({ personId: null, detail: { by: 'system' } }, names)).toBe('System')
  expect(auditPerson({ personId: null, detail: {} }, names)).toBe('Gelöschte Person')
  expect(auditPerson({ personId: 'gone', detail: {} }, names)).toBe('Gelöschte Person')
})

test('CSV: the server columns, quotes doubled, a formula start escaped', () => {
  const r: AuditEntry = { id: '1', at: '2027-01-05T10:00:00Z', personId: 'e', area: 'system', action: '=x', detail: {} }
  expect(auditCsv([r], { ...names, people: new Map([['e', '@"Eve"']]) })).toBe('"Zeit","Person","Bereich","Aktion","Was"\r\n"2027-01-05T10:00:00Z","\'@""Eve""","system","\'=x","\'=x"\r\n')
})
