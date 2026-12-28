<!--
Note for us (English): Draft by Claude, not legal advice. Shown at registration and on every invite acceptance, before the first login; explicit tick required; version and time stored per account (ADR 0008). Under the revised Swiss FADP (nDSG) most processing here does not need consent; this text is mainly the information duty (Art. 19 nDSG) plus the user's acceptance of the platform rules. The maintainers decide: (1) whether "Vereinbarung" or "Datenschutzhinweis mit Bestätigung" is the right form, (2) the age from which a person can accept alone (capacity of judgement, no fixed age in Swiss law; plan assumes 16), (3) whether GDPR applies for members living in the EU. Placeholders in [brackets].
-->

# Datenschutzvereinbarung für dein Konto bei getu.club

Version 1.0 · gültig ab 28. Dezember 2026

Du erstellst ein persönliches Konto auf getu.club. Diese Vereinbarung erklärt, welche Daten über dich bearbeitet werden, wer sie sehen kann und welche Rechte du hast. Ohne deine Zustimmung können wir kein Konto für dich anlegen.

## 1. Wer ist verantwortlich?

getu.club ist eine Plattform, auf der Sportvereine ihre Trainings, Leitungen, Anwesenheiten und J+S-Kurse verwalten. Zwei Stellen tragen Verantwortung:

- **Für dein Konto** (Login-E-Mail, Anmeldung, Geräte für Mitteilungen) ist der Betreiber der Plattform verantwortlich: [Betreiber], [Adresse des Betreibers], [E-Mail des Betreibers], nachfolgend «Plattform».
- **Für die Vereinsdaten** (deine Rolle im Verein, Trainings, Einsätze, Anwesenheiten, J+S-Angaben) ist **dein Verein** verantwortlich. Die Plattform bearbeitet diese Daten nur im Auftrag des Vereins (Auftragsbearbeitungsvertrag). Fragen dazu richtest du zuerst an deinen Verein.

## 2. Welche Daten über dich bearbeitet werden

| Daten | Wozu | Wer sieht sie im Klartext |
|---|---|---|
| E-Mail-Adresse, Zeitpunkt der Anmeldungen, IP-Adresse (14 Tage in Protokollen) | Login, Sicherheit, Missbrauchsschutz | Plattform |
| Bei der Registrierung eines neuen Vereins: E-Mail-Adresse und ein Prüfwert des Registrierungs-Links (24 Stunden, höchstens eine Stunde länger) | Link zustellen, Missbrauchsschutz | Plattform |
| Vereinszugehörigkeit und Rolle (z. B. Leitung, Hauptleitung, Admin) | Zugriffsrechte | Plattform und dein Verein |
| Dein Vorname, Nachname und der daraus gebildete Anzeigename (z. B. «Lea Z.»), Kontaktangaben, Geburtsjahr | Vereinsorganisation | **nur Mitglieder deines Vereins** mit passender Rolle (verschlüsselt, siehe Ziffer 4) |
| Wann du welche Leitung übernimmst, Abwesenheiten (Art, Datum) | Trainingsplanung | Plattform als Zeitpunkt und Kennnummer, dein Verein vollständig |
| J+S-Personennummer, J+S-Anerkennung, Entschädigung | J+S-Abrechnung, NDS-Export | nur J+S-Coach und Admins deines Vereins (verschlüsselt) |
| Gerätekennung für Mitteilungen (Push-Token) | Erinnerungen aufs Handy | Plattform, Apple oder Google (ohne Inhalt) |
| Rückmeldungen, die du freiwillig sendest, auf Wunsch mit Bildschirmfoto | Fehler beheben | Plattform-Team (verschlüsselt an das Support-Team) |

Wir speichern **keine** AHV-Nummern, Gesundheitsdaten, Fotos von Teilnehmenden, Zahlungsdaten und **keine** Daten zu Werbezwecken. Es gibt kein Tracking und keine Analyse-Dienste Dritter. In den Protokollen der Server und im Änderungsprotokoll deines Vereins stehen Kennnummern, Codes und Anzahlen, keine Namen; das Protokoll der Plattform nennt Konten mit ihrer E-Mail-Adresse.

## 3. Wo die Daten liegen

Die Plattform läuft auf Servern in der Schweiz. Der gesamte Datenverkehr läuft über Cloudflare (Cloudflare, Inc., USA und weltweit), also im Ausland: Cloudflare beendet die Verbindung und leitet sie weiter, sieht dabei also IP-Adresse, Webadressen (URLs), Sitzungsdaten, bei der Anmeldung einen aus deinem Passwort abgeleiteten Anmeldeschlüssel (nicht das Passwort selbst; er erlaubt die Anmeldung, öffnet aber keine verschlüsselten Inhalte) und alle nicht Ende-zu-Ende verschlüsselten Inhalte im Klartext. Nur ältere App-Versionen senden bei der Anmeldung noch das Passwort selbst, bis wir ihren Zugang abschalten; Cloudflare sieht es dann. Für die USA gilt: Cloudflare, Inc. ist nach dem Datenschutzrahmen Schweiz–USA (Swiss–US Data Privacy Framework) zertifiziert, damit gilt der Datenschutz dort als angemessen. Fällt das weg, gelten die Standardvertragsklauseln in [Cloudflares Datenbearbeitungsvereinbarung](https://www.cloudflare.com/cloudflare-customer-dpa/). Auswertungen zum Verkehr (darin auch IP-Adressen) können wir bei Cloudflare mindestens 30 Tage lang einsehen. Wie lange Cloudflare seine eigenen Netzwerkprotokolle aufbewahrt, legt Cloudflare [nach eigenen Regeln](https://www.cloudflare.com/privacypolicy/) fest. E-Mails versendet der Dienst Mailjet (Mailjet SAS; Frankreich, Server in Deutschland und Belgien, EU); die E-Mails enthalten keine Namen, sondern nur deine Adresse und den Text (mit Link und allenfalls dem Vereinsnamen). Für Mitteilungen auf das Handy nutzen wir Apple (APNs) und Google (Firebase Cloud Messaging); diese erhalten nur eine Gerätekennung und keinen Inhalt mit Namen. Die Liste aller Unterauftragsbearbeiter findest du unter [Transparenz](https://huettern.github.io/getu.club/transparency/).

## 4. Verschlüsselung und ihre Grenzen

Namen, Kontaktangaben, Anwesenheiten, J+S-Angaben und alle Texte deines Vereins werden **auf deinem Gerät verschlüsselt**, bevor sie die Plattform erreichen. Die Schlüssel haben nur Mitglieder deines Vereins. Der Betreiber der Plattform kann diese Daten nicht lesen, ausser ein Vereins-Admin erlaubt es für eine begrenzte Zeit (Support-Zugriff); jede Anfrage unter einer solchen Freigabe wird für die Admins deines Vereins protokolliert (ohne Inhalte, 2 Jahre aufbewahrt), und der Support-Zugriff ist nur lesend.

Nicht verschlüsselt sind: deine E-Mail-Adresse, deine Vereinszugehörigkeit und Rolle, Zeitpunkte deiner Anmeldungen und der Ablauf der Trainings (Daten, Zeiten, welche Kennnummer welche Leitung übernimmt). Weil deine Kennnummer mit deinem Konto verbunden ist, kann die Plattform sehen, **wann du welche Leitung übernimmst oder abwesend bist**, aber nicht, wie die Gruppe oder die Turnenden heissen. Die vollständige Liste steht unter [Transparenz](https://huettern.github.io/getu.club/transparency/).

Die Web-App wird von der Plattform ausgeliefert. Wir veröffentlichen jede Version mit Prüfsumme, damit unabhängig geprüft werden kann, dass sie dem öffentlichen Quellcode entspricht.

**Wichtig:** Vergisst du dein Passwort, kannst du es zurücksetzen, aber die verschlüsselten Daten siehst du erst wieder mit deinem **Wiederherstellungsblatt** oder wenn dir ein Admin deines Vereins den Zugang neu freigibt. Bewahre das Wiederherstellungsblatt sicher auf.

**Admins deines Vereins können als du handeln.** Eine Person mit Admin-Rolle deines Vereins kann die App so sehen und bedienen wie du, zum Beispiel um eine telefonisch gemeldete Abwesenheit einzutragen. Das geht, wenn du ein Login und eine Leitungsrolle hast und selbst nicht Admin bist. Sie sieht dabei, was du siehst (auch deine Abwesenheiten, Aufgaben und deine Entschädigung), aber sie kann weder deine E-Mail-Adresse noch dein Passwort oder deine Schlüssel ändern. Jedes solche Handeln steht im Protokoll deines Vereins als «Admin als du»; es endet spätestens nach 12 Stunden. Du wirst nicht benachrichtigt.

## 5. Wie lange

- Dein Konto bleibt, bis du es löschst (Ziffer 6).
- Vereinsdaten bewahrt dein Verein so lange auf, wie es für J+S und den Verein nötig ist, und löscht sie danach.
- Sicherungskopien werden nach spätestens 12 Monaten überschrieben; sie enthalten die Vereinsdaten nur verschlüsselt.

## 6. Deine Rechte

Du kannst jederzeit Auskunft verlangen, falsche Daten berichtigen lassen, auf Anfrage eine Kopie deiner Daten in einem gängigen Format erhalten und dein Konto löschen. Für Vereinsdaten wende dich an deinen Verein; die Plattform hilft dem Verein dabei. Du kannst dich beim Eidgenössischen Datenschutz- und Öffentlichkeitsbeauftragten (EDÖB) beschweren.

**Konto löschen.** Du kannst dein Konto in der Web-App und in den Apps selbst löschen («Konto löschen», mit Passwort). Die Löschung wirkt sofort: Login, E-Mail-Adresse, Passwort-Prüfwert, Schlüssel, Sitzungen und Gerätekennungen werden gelöscht, deine künftigen Leitungseinsätze werden frei, und du erhältst eine Bestätigung per E-Mail. Beim Verein bleiben dein Eintrag als Person (mit Name, ohne Konto), vergangene Anwesenheiten und Einsätze, Abwesenheiten, Hinweise, Listen, Wettkampfresultate und Protokolleinträge; der Verein kann deinen Namen danach entfernen. Im Mitgliederprotokoll des Vereins bleibt deine Kontonummer, solange der Verein besteht. Der Nachweis deiner Zustimmung bleibt 3 Jahre. Sicherungskopien werden nach spätestens 12 Monaten überschrieben. Bist du der einzige Admin eines Vereins, machst du zuerst ein anderes Mitglied zum Admin, oder du löschst den Verein mit: Er wird dann sofort gesperrt und nach 60 Tagen mit allen Daten gelöscht.

## 7. Jugendliche

Bist du jünger als [16] Jahre, brauchst du für ein eigenes Konto das Einverständnis deiner Eltern oder einer anderen erziehungsberechtigten Person. [Hinweis: Konten für Teilnehmende sind in der ersten Version nicht vorgesehen.]

## 8. Änderungen

Ändert sich diese Vereinbarung, zeigen wir dir die neue Version beim nächsten Login. Du kannst sie annehmen oder dein Konto löschen. Die Version, der du zugestimmt hast, kannst du jederzeit in deinem Profil lesen.

## 9. Kontakt

Fragen zum Datenschutz: [Betreiber], [Adresse des Betreibers], [E-Mail des Betreibers]

---

☐ Ich habe diese Datenschutzvereinbarung (Version 1.0) gelesen und bin einverstanden.
