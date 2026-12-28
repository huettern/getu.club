<!--
Note for us (English): Draft by Claude, not legal advice. Processing agreement under Art. 9 nDSG between the club (controller) and the platform (processor). Accepted by a club admin for the club when the club is created, before any personal data. If members live in the EU and GDPR applies, the maintainers add the Art. 28 GDPR clauses (largely covered below). Annex 1 is generated from privacy/data-inventory.md; Annex 2 from the threat model and ADR 0009; Annex 3 is the public subprocessor list.
-->

# Vertrag über die Auftragsbearbeitung (ABV)

Version 1.0 · zwischen

**[Name des Vereins]**, [Adresse], vertreten durch die bei der Annahme angemeldete Person mit Admin-Rolle («Verein»)

und

**[Betreiber]**, [Adresse des Betreibers] («Plattform»)

## 1. Gegenstand

1.1 Die Plattform stellt dem Verein die Software getu.club zur Verfügung (Trainingsplanung, Leitungsplanung, Anwesenheit, J+S-Kurse, NDS-Export, Entschädigung, Sport-Pakete) und bearbeitet dabei Personendaten im Auftrag des Vereins.

1.2 Der Verein ist für die Bearbeitung der Vereinsdaten verantwortlich (Verantwortlicher). Die Plattform ist Auftragsbearbeiterin im Sinne von Art. 9 DSG. Für die Kontodaten der Nutzerinnen und Nutzer (Login, Sitzungen, Geräte) ist die Plattform selbst verantwortlich; dafür gilt die Datenschutzerklärung der Plattform.

## 2. Art der Daten und betroffene Personen

2.1 Betroffen sind Mitglieder des Vereins, Leiterinnen und Leiter, Teilnehmende (überwiegend Minderjährige) und deren Eltern.

2.2 Datenkategorien, Zweck und Schutzklasse sind in **Anhang 1** aufgeführt. Der Verein erfasst keine AHV-Nummern, Gesundheitsdaten oder Fotos von Teilnehmenden auf der Plattform.

## 3. Weisungen

3.1 Die Plattform bearbeitet die Vereinsdaten nur so, wie es für die Erbringung der Dienste nötig ist, und nach dokumentierten Weisungen des Vereins. Die Konfiguration in der Software durch eine Person mit Admin-Rolle gilt als Weisung.

3.2 Die Plattform informiert den Verein, wenn eine Weisung nach ihrer Ansicht gegen Datenschutzrecht verstösst.

## 4. Verschlüsselung und Zugriff der Plattform

4.1 Namen, Kontaktangaben, Anwesenheiten, J+S-Angaben, Entschädigungen und Texte des Vereins werden auf den Geräten der Vereinsmitglieder verschlüsselt (Ende-zu-Ende). Die Schlüssel verwahren die Mitglieder des Vereins. Die Plattform hat ohne Freigabe keinen Zugang zu diesen Inhalten.

4.2 Unverschlüsselt bearbeitet die Plattform: Vereinsname und Kurzname, Login-E-Mails, Rollen, aktivierte Pakete sowie den Ablauf (Kennnummern, Daten, Zeiten, Ressourcen, Status von Leitungsplätzen, Art von Abwesenheiten, pro Gruppe und Datum ob die Anwesenheit erfasst wurde, die Kennzeichnung «kein Training / niemand da» und die Kennzeichnung «nicht erfasst», wer Leitung hatte und wer fuhr (je als Mitglieds-Nummer, ohne Namen), die Anzahl Anwesender je Gruppe und Datum sowie ein Prüfwert je J+S-Nummer, der nur zeigt, ob zwei Nummern im selben Verein gleich sind; wer anwesend war, bleibt verschlüsselt). Diese Daten braucht die Plattform, um Anmeldung, Berechtigungen, Planerzeugung und Erinnerungen zu betreiben.

4.3 **Support-Zugriff**: Die Plattform erhält Einblick in verschlüsselte Inhalte nur, wenn eine Person mit Admin-Rolle ihn in der Software freigibt, mit Umfang, Dauer (Standard 24 Stunden, höchstens 7 Tage) und Grund. Jede Freigabe und ihr Ende sowie jede Anfrage der Support-Person unter einer Freigabe (Zeit, Konto, Methode, Route, betroffene Objekt-Nummern, Zeilenzahl; nie Inhalte) werden in für alle Admins sichtbaren, manipulationsgeschützten Protokollen festgehalten. Support-Sitzungen sind nur lesend; Schreibversuche werden abgewiesen und protokolliert. Die Protokolleinträge werden 2 Jahre nach dem Eintrag gelöscht, bei Vereinsauflösung früher. Nicht erfasst wird, was die Support-Person danach aus den geladenen Daten entschlüsselt oder ansieht. Nach Ablauf werden die betroffenen Schlüssel erneuert.

4.4 **Wiederherstellung**: Der Verein sorgt dafür, dass mindestens zwei Personen mit Admin-Rolle ihre Schlüssel eingerichtet haben, und bewahrt die Wiederherstellungsblätter sicher auf. Gehen alle Schlüssel und Wiederherstellungsmittel verloren, kann die Plattform die verschlüsselten Inhalte nicht wiederherstellen. Eine Hinterlegung des Wiederherstellungsschlüssels bei der Plattform ist nur auf ausdrücklichen, protokollierten Entscheid des Vereins möglich. Mit dem Wiederherstellungsblatt des Vereins kann eine Person mit Admin-Rolle, die ihre Schlüssel verloren hat, ihren neuen Schlüssel selbst freigeben; das steht im Änderungsprotokoll. Der Verein ersetzt das Blatt, wenn eine Person, die eine Kopie haben könnte, die Admin-Rolle abgibt.

4.5 **Mitgliederprotokoll**: Die Plattform führt je Verein ein signiertes, nur anfügbares Verzeichnis der Zugänge (Kontonummer, Rolle, öffentliche Schlüssel, öffentlicher Teil des Wiederherstellungsblatts; keine Namen oder E-Mail-Adressen). Es besteht, solange der Verein besteht.

4.6 **Handeln als Mitglied**: Personen mit Admin-Rolle können die Software im Namen eines Mitglieds mit Leitungsrolle (nicht eines anderen Admins) ansehen und bedienen. Das wird im Änderungsprotokoll des Vereins mit beiden Mitglieds-Nummern festgehalten und endet spätestens nach 12 Stunden. Der Verein informiert seine Mitglieder darüber.

## 5. Datensicherheit

Die Plattform trifft die technischen und organisatorischen Massnahmen nach Art. 8 DSG und Art. 1–6 DSV, beschrieben in **Anhang 2**, und hält sie dem Stand der Technik entsprechend aktuell.

## 6. Vertraulichkeit

Personen, die bei der Plattform Zugang zu Systemen haben, sind zur Verschwiegenheit verpflichtet, auch nach Ende ihrer Tätigkeit.

## 7. Unterauftragsbearbeiter

7.1 Die Plattform setzt die in **Anhang 3** genannten Unterauftragsbearbeiter ein (Hosting in der Schweiz, Cloudflare als Weiterleitung des gesamten Datenverkehrs, E-Mail-Versand über Mailjet (Frankreich, Server in Deutschland und Belgien, EU), Apple und Google für inhaltslose Push-Mitteilungen).

7.2 Neue oder geänderte Unterauftragsbearbeiter kündigt die Plattform mindestens 30 Tage im Voraus an. Der Verein kann aus wichtigem Grund widersprechen und den Vertrag auf den Wechsel hin kündigen.

7.3 Eine Bekanntgabe von Vereinsdaten ins Ausland erfolgt nur, soweit Anhang 3 dies nennt und die Voraussetzungen von Art. 16 DSG erfüllt sind. Apple und Google erhalten keine Namen oder Vereinstexte. Cloudflare (Cloudflare, Inc., USA und weltweit) bearbeitet den gesamten Datenverkehr im Klartext, und zwar bis die Ende-zu-Ende-Verschlüsselung der Vereinsinhalte eingeführt ist. Danach sieht es Vereinsinhalte nur noch verschlüsselt, weiterhin aber IP-Adressen, Webadressen (URLs), Kopfzeilen und Sitzungsdaten. Cloudflare liefert jedoch die Web-App aus und könnte sie verändern und so die Inhalte der Web-Nutzenden mitlesen; die Apps für Android und iPhone betrifft das nicht. Bei der Anmeldung sieht Cloudflare nicht das Passwort, sondern den daraus abgeleiteten Anmeldeschlüssel `authKey`; er erlaubt die Anmeldung, öffnet aber keine verschlüsselten Inhalte. Ausgenommen sind ältere App-Versionen: Sie senden bis zur Abschaltung ihrer Schnittstelle (`/api/v1`) das Passwort selbst. Die Bekanntgabe in die USA stützt sich auf Art. 16 Abs. 1 DSG und Anhang 1 DSV (angemessener Datenschutz für Unternehmen, die nach dem Datenschutzrahmen Schweiz–USA, Swiss–US Data Privacy Framework, zertifiziert sind; Cloudflare, Inc. ist zertifiziert). Fällt die Zertifizierung weg, gelten die Standardvertragsklauseln in [Cloudflares Datenbearbeitungsvereinbarung](https://www.cloudflare.com/cloudflare-customer-dpa/), wie sie der EDÖB anerkennt, mit den Anpassungen für die Schweiz (Art. 16 Abs. 2 Bst. d DSG). Die Auswertungen zum Verkehr, die der Betreiber bei Cloudflare einsehen kann (darin auch IP-Adressen), sind mindestens 30 Tage abrufbar. Die Aufbewahrung der eigenen Netzwerkprotokolle von Cloudflare legt Cloudflare [nach eigenen Regeln](https://www.cloudflare.com/privacypolicy/) fest.

## 8. Unterstützung des Vereins

8.1 Die Software ermöglicht dem Verein, Daten anzusehen, zu berichtigen und zu löschen und die in Ziffer 11.2 genannten Dateien herunterzuladen. Darüber hinaus unterstützt die Plattform den Verein im zumutbaren Rahmen bei Anfragen betroffener Personen und bei einer Datenschutz-Folgenabschätzung.

8.2 Der Verein informiert seine Mitglieder und die Eltern minderjähriger Teilnehmender über die Bearbeitung (Vorlage: Datenschutzhinweis für Vereine) und holt, wo nötig, deren Einwilligung ein.

## 9. Verletzungen der Datensicherheit

9.1 Die Plattform meldet dem Verein eine Verletzung der Datensicherheit, die Vereinsdaten betrifft, so rasch als möglich, spätestens innert [48] Stunden nach Kenntnis, mit den Angaben nach Art. 15 DSV, soweit bekannt.

9.2 Die Meldung an den EDÖB nach Art. 24 DSG obliegt dem Verein als Verantwortlichem; die Plattform unterstützt ihn dabei. Betrifft die Verletzung Kontodaten, meldet die Plattform selbst.

## 10. Kontrollen

Der Verein kann sich über die Einhaltung dieses Vertrags informieren: durch die öffentlich zugänglichen Sicherheitsdokumente und Prüfberichte, auf Anfrage durch schriftliche Auskunft und, bei begründetem Verdacht, durch eine Prüfung durch eine zur Verschwiegenheit verpflichtete Fachperson nach Vorankündigung.

## 11. Dauer, Rückgabe und Löschung

11.1 Der Vertrag gilt, solange der Verein die Plattform nutzt.

11.2 Einen Gesamtexport aller Vereinsdaten gibt es derzeit nicht. In der Web-App kann der Verein selbst herunterladen (entschlüsselt): je J+S-Kurs die NDS-Datei und die Tabelle, die Entschädigungsabrechnung und das Änderungsprotokoll (CSV). Übungen und das Wiederherstellungsblatt kann er drucken oder als PDF speichern. Alles Übrige sieht er am Bildschirm. Der Verein holt sich die Daten, die er behalten will, vor dem Vertragsende.

11.3 Bei Vertragsende wird der Verein gesperrt, und die Plattform bewahrt die Vereinsdaten 60 Tage auf. Verlangt der Verein es innert dieser Frist, schaltet die Plattform ihn wieder frei, damit eine Person mit Admin-Rolle und eingerichteten Schlüsseln die Daten ansehen und herunterladen kann. Danach löscht die Plattform die Vereinsdaten und die Konten, die zu keinem anderen Verein gehören; Sicherungskopien werden im Rahmen der Aufbewahrung (höchstens 12 Monate) überschrieben und enthalten Inhalte nur verschlüsselt.

## 12. Haftung und Schlussbestimmungen

12.1 Die Haftung richtet sich nach den Nutzungsbedingungen für Vereine.

12.2 Bei Widersprüchen geht dieser Vertrag den Nutzungsbedingungen in Fragen des Datenschutzes vor.

12.3 Es gilt Schweizer Recht. Gerichtsstand ist [Gerichtsstand].

---

**Anhang 1** – Datenkategorien, Zweck, Schutzklasse (aus der Dateninventur)
**Anhang 2** – Technische und organisatorische Massnahmen (Verschlüsselung, Zugriffskonzept, Zeilen-Isolation pro Verein, verschlüsselte Sicherungen in der Schweiz mit Wiederherstellungstests, Protokollierung, Schwachstellenmeldung, Release-Prüfsummen)
**Anhang 3** – Unterauftragsbearbeiter (Hosting: Eigene Server des Betreibers, Schweiz; Datenverkehr: Cloudflare, Inc. – Tunnel und TLS-Terminierung, USA und weltweit, sieht den gesamten Verkehr im Klartext, bei der Anmeldung den Anmeldeschlüssel `authKey` statt des Passworts (ausser bei älteren App-Versionen, siehe Ziffer 7.3); Garantie für die USA: Swiss–US Data Privacy Framework, ersatzweise Standardvertragsklauseln; E-Mail: Mailjet (Mailjet SAS), Frankreich, Server in Deutschland und Belgien (EU) – Empfängeradresse und Mailtext ohne Personennamen; Push: Apple Inc., Google LLC – nur Gerätekennung, kein Inhalt)
