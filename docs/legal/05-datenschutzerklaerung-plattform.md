<!--
Note for us (English): Public privacy policy and imprint for getu.club (web, store listings). Covers what the platform does as controller (accounts, logs, public site) and points to the club as controller for club data. Draft, not legal advice.
-->

# Datenschutzerklärung von getu.club

Stand 28. Dezember 2026

## 1. Verantwortlich

[Betreiber], [Adresse des Betreibers], [E-Mail des Betreibers]. Für Daten, die ein Verein auf getu.club erfasst, ist der jeweilige Verein verantwortlich; wir bearbeiten sie in seinem Auftrag.

## 2. Was wir als Betreiber bearbeiten

| Daten | Zweck | Grundlage | Aufbewahrung |
|---|---|---|---|
| Registrierung eines Vereins: E-Mail-Adresse, Prüfwert des Links, Zeitpunkt | Link zustellen, Missbrauchsschutz | Vertrag, berechtigtes Interesse | 24 Stunden, höchstens eine Stunde länger |
| Zustimmung zu Auftragsbearbeitungsvertrag und Nutzungsbedingungen (Version, Zeitpunkt, Kontonummer) | Nachweis | Vertrag | solange der Verein besteht |
| Login-E-Mail, Passwort-Prüfwert (kein Passwort), Passkeys (öffentlicher Teil) | Anmeldung | Vertrag | bis Kontoschliessung |
| Öffentliche Schlüssel Ihres Kontos, deren Signatur und Ihre verschlüsselten Entsperr-Schlüssel (Passwort, Passkey, Wiederherstellungsblatt); wir können sie nicht lesen | Ende-zu-Ende-Verschlüsselung | Vertrag | bis Kontoschliessung |
| Schlüsselbund des Vereins: für jedes Mitglied mit Zugriff der verschlüsselte Vereinsschlüssel, mit Kontonummer | Ende-zu-Ende-Verschlüsselung | Vertrag | bis Kontoschliessung des Mitglieds, spätestens mit dem Verein |
| Mitgliederprotokoll des Vereins (signiert, nur anfügbar): Kontonummer, Rolle und öffentlicher Schlüssel je Änderung, dazu der öffentliche Teil des Wiederherstellungsblatts des Vereins, ohne Name und E-Mail | Prüfbarkeit der Zugriffe | berechtigtes Interesse, Vertrag | solange der Verein besteht, mit dem Verein gelöscht (60 Tage nach Vertragsende); die Kontonummer ist nach Kontoschliessung keiner E-Mail-Adresse mehr zuzuordnen |
| Hinterlegung des Wiederherstellungsschlüssels (nur wenn der Verein sie ausdrücklich einschaltet) | Wiederherstellung durch die Plattform | Einwilligung des Vereins | bis der Verein sie ausschaltet, spätestens mit dem Verein |
| Zustimmung zur Datenschutzvereinbarung (Version, Zeitpunkt) | Nachweis | rechtliche Pflicht, Vertrag | bis 3 Jahre nach Kontoschliessung (dann ohne Verbindung zu Ihrer E-Mail-Adresse, nur Kontonummer) |
| Sitzungen, Anmeldezeitpunkte, Fehlversuche | Sicherheit | berechtigtes Interesse | Sitzungen bis Ablauf, Fehlversuche 1 Tag |
| Server-Protokolle mit IP-Adresse, Art und Ziel der Anfrage (ohne Namen und ohne die Codes aus Einladungs- und Registrierungs-Links) | Sicherheit, Fehlersuche | berechtigtes Interesse | 14 Tage |
| Anzahl Anfragen pro Tag, Route und App-Version (ohne Person, Verein oder IP-Adresse) | Betrieb, Kapazitätsplanung, Ablösung alter App-Versionen | berechtigtes Interesse | unbefristet, da nicht personenbezogen |
| Push-Token und Geräteart | Mitteilungen aufs Handy | Vertrag | bis Abmeldung des Geräts |
| E-Mails (Registrierung, Einladung, Passwort, Bestätigung, Kontolöschung) | Kontoverwaltung | Vertrag | 7 Tage nach dem letzten Versandversuch |
| Rückmeldungen und freiwillige Bildschirmfotos | Fehlerbehebung | Einwilligung | bis erledigt, höchstens 12 Monate |

**Konto löschen.** Sie können Ihr Konto in der Web-App und in den Apps selbst löschen; das wirkt sofort. Gelöscht werden Login, E-Mail-Adresse, Passwort-Prüfwert, Schlüssel, Sitzungen und Geräte; im Protokoll der Plattform wird Ihre Adresse durch «Gelöschtes Konto» ersetzt. Beim Verein bleiben Ihre Einträge zu Trainings und Anlässen (siehe Vereinsdaten), im Mitgliederprotokoll Ihre Kontonummer. Sicherungskopien werden nach spätestens 12 Monaten überschrieben.

Keine Cookies ausser dem Sitzungs-Cookie. Kein Tracking, keine Analyse- oder Werbedienste.

## 3. Verschlüsselung und was wir trotzdem sehen

Vereinsinhalte werden Ende-zu-Ende verschlüsselt, sobald die Verschlüsselung eingeführt ist; bis dahin sehen wir diese Daten, und Cloudflare sieht sie bei der Übertragung. Wir sehen: E-Mail-Adressen, öffentliche Schlüssel und verschlüsselte Schlüssel (nicht lesbar), das Mitgliederprotokoll eines Vereins (Kontonummer und Rolle je Mitglied, ohne Namen), Vereinszugehörigkeiten und Rollen, Anmeldezeitpunkte, Vereinsnamen und aktivierte Sportarten, den zeitlichen Ablauf der Trainings, welche Kennnummer welche Leitung übernimmt oder abwesend ist, wer bei einer Gruppe Leitung hatte und wer fuhr (je als Kennnummer), die Anzahl Anwesender je Gruppe und Datum sowie einen Prüfwert je J+S-Nummer (zeigt nur, ob zwei Nummern im selben Verein gleich sind). Plattform-Administratoren sehen eine Liste aller Konten mit E-Mail-Adresse, Vereinen mit Leitungsrolle samt der höchsten Rolle je Verein und Anmeldestatus (gesperrt, aktiv, eingeladen, nie angemeldet), aber ohne Namen; jedes Öffnen dieser Liste wird im Plattform-Audit-Log festgehalten. Schaltet ein Verein die Hinterlegung des Wiederherstellungsschlüssels ein, halten wir eine versiegelte Kopie; mit unserem Hinterlegungsschlüssel (nicht auf dem Server) könnten wir dann die Inhalte dieses Vereins öffnen, nur auf Entscheid des Vereins und protokolliert. Mit dieser Kopie könnten wir auch den Schlüssel eines Vereins-Admins ersetzen. Die vollständige Liste und das Sicherheitskonzept sind öffentlich: [Bedrohungsmodell](https://huettern.github.io/getu.club/security/threat-model/) und [Krypto-Spezifikation](https://huettern.github.io/getu.club/security/crypto-spec/). Jede Version der Web-App veröffentlichen wir mit Prüfsumme: [Releases](https://github.com/huettern/getu.club/releases).

### Support-Zugriff

Die Verschlüsselung der Vereinsinhalte öffnen wir nur, wenn eine Person mit Admin-Rolle Ihres Vereins uns das in der Software erlaubt.

- **Freigabe:** Der Admin wählt den Umfang (Vereinstexte und Pläne, Personen und Kontaktangaben, J+S-Angaben), die Dauer (1 Stunde bis 7 Tage, vorgeschlagen sind 24 Stunden) und schreibt einen Grund. Der Grund ist für das Plattform-Team lesbar und soll keine Namen enthalten. Die Admins können die Freigabe jederzeit beenden.
- **Zugriff:** Nur Plattform-Administratoren, nur lesend. Nach dem Ende der Freigabe werden Anfragen abgewiesen und die betroffenen Schlüssel vom nächsten Admin erneuert.
- **Protokoll:** Jede Anfrage wird festgehalten: Zeit, E-Mail-Adresse der Support-Person, Art und Ziel der Anfrage, Objekt-Nummern, Namen der Suchparameter (nie deren Werte), Ergebnis und Zeilenzahl, nie Inhalte. Die Admins Ihres Vereins sehen Freigaben und Protokoll. Einträge werden 2 Jahre aufbewahrt, mit dem Verein früher gelöscht.
- **Grenzen:** Eine Freigabe lässt uns auch alle unverschlüsselten Daten lesen, die ein Vereins-Admin sieht, unabhängig vom gewählten Umfang. Der Umfang begrenzt die verschlüsselten Inhalte erst, wenn die bisherigen Klartext-Kopien entfernt sind. Was die Support-Person nach dem Laden entschlüsselt oder ansieht, steht nicht im Protokoll.

### Handeln als Mitglied und Protokolle

Admins eines Vereins können im Namen eines Mitglieds mit Leitungsrolle handeln; das steht im Änderungsprotokoll des Vereins. Änderungs- und Anwesenheitsprotokoll enthalten Kennnummern, Codes und Anzahlen, keine Namen.

## 4. Unterauftragsbearbeiter

| Dienst | Zweck | Ort |
|---|---|---|
| Eigene Server des Betreibers | Server und Datenbank | Schweiz |
| Cloudflare, Inc. (Tunnel und TLS-Terminierung) | Weiterleitung des gesamten Datenverkehrs zwischen Ihrem Gerät und unseren Servern | USA und weltweit (Datenverkehr; USA: Swiss–US Data Privacy Framework, ersatzweise Standardvertragsklauseln, siehe unten) |
| Mailjet (Mailjet SAS) | Versand von System-E-Mails | Frankreich, Server in Deutschland und Belgien (EU) |
| Apple Inc. (APNs) | Push-Mitteilungen auf iPhones | USA (nur Gerätekennung, kein Inhalt) |
| Google LLC (Firebase Cloud Messaging) | Push-Mitteilungen auf Android | USA (nur Gerätekennung, kein Inhalt) |

Cloudflare steht im Datenweg: Die Verbindung zur Plattform wird bei Cloudflare entschlüsselt und von dort über einen Tunnel an unseren Server in der Schweiz weitergeleitet. Cloudflare bearbeitet deshalb den gesamten Datenverkehr im Klartext: Webadressen (URLs), IP-Adressen, Kopfzeilen, Sitzungs-Cookie und Sitzungs-Token, die Inhalte der Anfragen und Antworten sowie bei der Anmeldung den Anmeldeschlüssel `authKey`. Er wird auf Ihrem Gerät aus dem Passwort abgeleitet; Cloudflare sieht so nicht das Passwort. Mit dem Schlüssel kann man sich anmelden, aber keine verschlüsselten Inhalte öffnen. Ausgenommen sind ältere App-Versionen: Sie senden bis zur Abschaltung ihrer Schnittstelle das Passwort selbst, und Cloudflare sieht es dann. Inhalte, die noch nicht Ende-zu-Ende verschlüsselt sind, kann Cloudflare lesen. Auch nach der Einführung der Verschlüsselung gilt: Cloudflare liefert die Web-App an Ihren Browser aus. Es könnte sie verändern und so die Inhalte der Web-Nutzenden mitlesen. Bei den Apps für Android und iPhone bleibt die Ende-zu-Ende-Verschlüsselung davon unberührt; Cloudflare sieht dort Vereinsinhalte nur verschlüsselt. Cloudflare bearbeitet die Daten gemäss seinen Vertragsbedingungen und seiner Datenbearbeitungsvereinbarung, bei uns zur Zustellung des Verkehrs und zum Schutz vor Angriffen. Da Cloudflare ein US-Unternehmen ist, kann dabei Datenverkehr in die USA und weltweit gelangen.

**Bekanntgabe in die USA.** Cloudflare, Inc. ist nach dem Datenschutzrahmen Schweiz–USA (Swiss–US Data Privacy Framework) zertifiziert ([Liste der zertifizierten Unternehmen](https://www.dataprivacyframework.gov/list)). Für so zertifizierte Unternehmen gilt der Datenschutz in den USA als angemessen (Art. 16 Abs. 1 DSG, Anhang 1 DSV). Fällt die Zertifizierung weg, gelten die Standardvertragsklauseln in [Cloudflares Datenbearbeitungsvereinbarung](https://www.cloudflare.com/cloudflare-customer-dpa/), wie sie der EDÖB anerkennt, mit den Anpassungen für die Schweiz (Art. 16 Abs. 2 Bst. d DSG).

**Aufbewahrung bei Cloudflare.** Auswertungen zum Verkehr, die wir bei Cloudflare einsehen können (darin auch IP-Adressen), sind [mindestens 30 Tage](https://developers.cloudflare.com/changelog/post/2026-10-02-30-days-analytics-on-every-plan/) abrufbar. Davon zu unterscheiden sind die eigenen Netzwerkprotokolle von Cloudflare: Wie lange diese aufbewahrt werden, legt Cloudflare [nach eigenen Regeln](https://www.cloudflare.com/privacypolicy/) fest.

## 5. Ihre Rechte

Auskunft, Berichtigung, Datenherausgabe, Löschung und Widerspruch: per E-Mail an [E-Mail des Betreibers]; Ihr Konto löschen Sie selbst in der App. Beschwerde beim EDÖB, Feldeggweg 1, 3003 Bern.

## 6. Sicherheitslücken melden

Vertraulich auf GitHub, wie in [SECURITY.md](https://github.com/huettern/getu.club/blob/main/SECURITY.md) im öffentlichen Quellcode beschrieben.

---

## Impressum

[Betreiber] · [Adresse des Betreibers] · [E-Mail des Betreibers]
Quellcode: [https://github.com/huettern/getu.club](https://github.com/huettern/getu.club), Lizenz AGPL-3.0.
