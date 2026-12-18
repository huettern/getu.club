<!--
Note for us (English): Public privacy policy and imprint for getu.club (web, store listings). Covers what the platform does as controller (accounts, logs, public site) and points to the club as controller for club data. Draft, not legal advice.
-->

# Datenschutzerklärung von getu.club

Stand [Datum]

## 1. Verantwortlich

[Name/Firma des Betreibers], [Adresse], [E-Mail]. Für Daten, die ein Verein auf getu.club erfasst, ist der jeweilige Verein verantwortlich; wir bearbeiten sie in seinem Auftrag.

## 2. Was wir als Betreiber bearbeiten

| Daten | Zweck | Grundlage | Aufbewahrung |
|---|---|---|---|
| Login-E-Mail, Passwort-Prüfwert (kein Passwort), Passkeys (öffentlicher Teil) | Anmeldung | Vertrag | bis Kontoschliessung |
| Zustimmung zur Datenschutzvereinbarung (Version, Zeitpunkt) | Nachweis | rechtliche Pflicht, Vertrag | bis 3 Jahre nach Kontoschliessung |
| Sitzungen, Anmeldezeitpunkte, Fehlversuche | Sicherheit | berechtigtes Interesse | Sitzungen bis Ablauf, Fehlversuche 1 Tag |
| Server-Protokolle mit IP-Adresse | Sicherheit, Fehlersuche | berechtigtes Interesse | 14 Tage |
| Anzahl Anfragen pro Tag, Route und App-Version (ohne Person, Verein oder IP-Adresse) | Betrieb, Kapazitätsplanung, Ablösung alter App-Versionen | berechtigtes Interesse | unbefristet, da nicht personenbezogen |
| Push-Token und Geräteart | Mitteilungen aufs Handy | Vertrag | bis Abmeldung des Geräts |
| E-Mails (Einladung, Passwort, Bestätigung) | Kontoverwaltung | Vertrag | Inhalt 7 Tage, Versandstatus 90 Tage |
| Rückmeldungen und freiwillige Bildschirmfotos | Fehlerbehebung | Einwilligung | bis erledigt, höchstens 12 Monate |

Keine Cookies ausser dem Sitzungs-Cookie. Kein Tracking, keine Analyse- oder Werbedienste.

## 3. Verschlüsselung und was wir trotzdem sehen

Vereinsinhalte werden Ende-zu-Ende verschlüsselt, sobald die Verschlüsselung eingeführt ist; bis dahin sehen wir diese Daten, und Cloudflare sieht sie bei der Übertragung. Wir sehen: E-Mail-Adressen, Vereinszugehörigkeiten und Rollen, Anmeldezeitpunkte, Vereinsnamen und aktivierte Sportarten, den zeitlichen Ablauf der Trainings und welche Kennnummer welche Leitung übernimmt oder abwesend ist. Plattform-Administratoren sehen eine Liste aller Konten mit E-Mail-Adresse, Vereinen mit Leitungsrolle samt der höchsten Rolle je Verein und Anmeldestatus (gesperrt, aktiv, eingeladen, nie angemeldet), aber ohne Namen; jedes Öffnen dieser Liste wird im Plattform-Audit-Log festgehalten. Die vollständige Liste und das Sicherheitskonzept sind öffentlich: [Link zum Bedrohungsmodell und zur Krypto-Spezifikation]. Jede Version der Web-App veröffentlichen wir mit Prüfsumme: [Link].

## 4. Unterauftragsbearbeiter

| Dienst | Zweck | Ort |
|---|---|---|
| [Hosting] | Server und Datenbank | Schweiz |
| Cloudflare, Inc. (Tunnel und TLS-Terminierung) | Weiterleitung des gesamten Datenverkehrs zwischen Ihrem Gerät und unseren Servern | USA und weltweit (Datenverkehr; Garantie für die Bekanntgabe ins Ausland offen, siehe unten) |
| Brevo (Sendinblue SAS) | Versand von System-E-Mails | Frankreich/EU |
| Apple Inc. (APNs) | Push-Mitteilungen auf iPhones | USA (nur Gerätekennung, kein Inhalt) |
| Google LLC (Firebase Cloud Messaging) | Push-Mitteilungen auf Android | USA (nur Gerätekennung, kein Inhalt) |

Cloudflare steht im Datenweg: Die Verbindung zur Plattform wird bei Cloudflare entschlüsselt und von dort über einen Tunnel an unseren Server in der Schweiz weitergeleitet. Cloudflare bearbeitet deshalb den gesamten Datenverkehr im Klartext: Webadressen (URLs), IP-Adressen, Kopfzeilen, Sitzungs-Cookie und Sitzungs-Token, die Inhalte der Anfragen und Antworten sowie Ihr Passwort bei der Anmeldung. Inhalte, die noch nicht Ende-zu-Ende verschlüsselt sind, kann Cloudflare lesen. Auch nach der Einführung der Verschlüsselung gilt: Cloudflare liefert die Web-App an Ihren Browser aus. Es könnte sie verändern und so die Inhalte der Web-Nutzenden mitlesen. Bei den Apps für Android und iPhone bleibt die Ende-zu-Ende-Verschlüsselung davon unberührt; Cloudflare sieht dort Vereinsinhalte nur verschlüsselt. Cloudflare bearbeitet die Daten gemäss seinen Vertragsbedingungen und seiner Datenbearbeitungsvereinbarung, bei uns zur Zustellung des Verkehrs und zum Schutz vor Angriffen. Da Cloudflare ein US-Unternehmen ist, kann dabei Datenverkehr in die USA und weltweit gelangen. [Garantie nach Art. 16 DSG festlegen] <!-- Swiss–US Data Privacy Framework oder Standardvertragsklauseln; beides im Repository nicht belegt. --> [Offen, Betreiber: Aufbewahrung bei Cloudflare klären.]

## 5. Ihre Rechte

Auskunft, Berichtigung, Datenherausgabe, Löschung und Widerspruch: im Profil oder per E-Mail an [Adresse]. Beschwerde beim EDÖB, Feldeggweg 1, 3003 Bern.

## 6. Sicherheitslücken melden

[security@…], siehe SECURITY.md im öffentlichen Quellcode.

---

## Impressum

[Name/Firma] · [Adresse] · [E-Mail] · [UID falls vorhanden]
Quellcode: [GitHub-Link], Lizenz AGPL-3.0.
