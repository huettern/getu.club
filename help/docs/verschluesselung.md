# Verschlüsselung

*[English](en/encryption.md)*

!!! warning "Stand heute: die Umstellung läuft"
    - Die Web-App verschlüsselt bereits. Die Android- und die iOS-App folgen.
    - Der Server hält die Daten **noch zusätzlich im Klartext** (für uns lesbar), bis alle Apps umgestellt sind und dein Verein seine bestehenden Daten einmal verschlüsselt hat. Erst danach wird die lesbare Kopie gelöscht. Bis dahin können wir die Daten technisch noch lesen, und der Schutz auf dieser Seite gilt noch nicht vollständig.
    - Beim Anmelden geht dein Passwort seit der Umstellung nicht mehr an den Server, sondern nur ein daraus berechneter Anmeldeschlüssel.

## Kurz gesagt

Nach der Umstellung gilt: GeTu.club verschlüsselt die Daten deines Vereins auf deinem Gerät, bevor sie den Server erreichen. Der Server ist der Computer, auf dem GeTu.club läuft. Namen, Notizen, J+S-Nummern und Löhne liegen dann auf dem Server nur als unlesbarer Zeichensalat. Lesen können sie nur die Mitglieder deines Vereins, die sie für ihre Aufgabe brauchen. Wir, die Betreiber der Plattform, können sie nicht lesen. Dasselbe gilt für alle, die den Server, die Datenbank oder eine Sicherungskopie in die Hände bekommen. Ausnahmen gibt es nur, wenn dein Verein sie einschaltet: Ein Admin gibt dem Support ausdrücklich einen befristeten Zugriff, oder der Verein nutzt die Treuhand (siehe unten).

Das nennt man **Ende-zu-Ende-Verschlüsselung**: Die Daten sind nur an den beiden Enden lesbar, auf deinem Gerät und auf den Geräten deiner Vereinskolleginnen und -kollegen, nie dazwischen.

*J+S* ist Jugend+Sport, das Förderprogramm des Bundes. Die *NDS-Meldung* ist die Kursmeldung an J+S.

## Was heisst das für mich?

- **Du merkst im Alltag fast nichts.** Du meldest dich wie gewohnt mit deinem Passwort an. Damit wird auch dein Schlüssel geöffnet. Lädst du die Seite im Browser neu, ist er wieder gesperrt, und du gibst dein Passwort nochmals ein ([Entsperren](schluessel.md#entsperren)).
- **Dein Passwort ist wichtiger als anderswo.** Es öffnet nicht nur dein Konto, sondern auch deinen Schlüssel. Der Server kennt dein Passwort nicht und kann es dir nicht zurückgeben.
- **Bewahre dein Wiederherstellungsblatt auf.** Vergisst du dein Passwort, kannst du dich per E-Mail-Link wieder anmelden. Deinen Schlüssel öffnet danach aber nur noch das Blatt oder ein Telefon, auf dem [«Mit diesem Gerät entsperren»](schluessel.md#geraet-entsperren) eingerichtet ist. Fehlt beides, bekommst du einen neuen Schlüssel, und ein Admin muss dir die Vereinsdaten neu freigeben.
- **Admins tragen etwas mehr Verantwortung.** Bevor ein Verein Personendaten verschlüsselt speichern kann, braucht er mindestens zwei Admins mit eingerichtetem Schlüssel. Zudem sollte er das Wiederherstellungsblatt des Vereins ausgedruckt sicher aufbewahren. Verlieren alle Admins ihren Schlüssel und ist das Blatt weg, sind die verschlüsselten Daten verloren, sobald die Umstellung abgeschlossen ist. Auch wir können sie dann nicht wiederherstellen, ausser der Verein hat die Treuhand eingeschaltet (siehe unten).

## Was ist verschlüsselt, was nicht?

| Verschlüsselt (nach der Umstellung kann es nur der Verein lesen) | Nicht verschlüsselt (der Server braucht es) |
| --- | --- |
| Namen von Personen, Notizen, Texte des Vereins | E-Mail-Adresse deines Kontos |
| J+S-Nummern, Anerkennungen, Lohnansätze und Beträge | Welcher Verein, welche Rollen, welche Sportart |
| Kursnummern für die NDS-Meldung | Wochentage, Daten, Uhrzeiten, Hallen und Geräte als Codes |
| | Zahlen und Zustände, z. B. ob ein Einsatz besetzt ist |

Nach der Umstellung sieht der Server also, *wann* trainiert wird und *wie viele* dabei sind, aber nicht, *wer*. So kann er weiterhin den Trainingsplan erstellen, Konflikte finden, Erinnerungen senden und Berechtigungen prüfen.

Feedback und Screenshots, die du uns schickst, werden ebenfalls verschlüsselt, aber für uns: Nur wir können sie lesen, nicht dein Verein.

---

## Für Technikinteressierte

Die Details stehen in der [Krypto-Spezifikation](https://github.com/huettern/getu.club/blob/main/docs/security/crypto-spec.md) (Entwurf) im öffentlichen Repository. Hier eine Zusammenfassung.

### Bausteine

Die Verschlüsselung verwendet nur **libsodium** und keine selbst erfundenen Verfahren:

| Zweck | Verfahren |
| --- | --- |
| Felder verschlüsseln | XChaCha20-Poly1305, 256-Bit-Schlüssel, zufällige 192-Bit-Nonce |
| Schlüssel an eine Person weitergeben | X25519 Sealed Box |
| Signaturen | Ed25519 |
| Aus dem Passwort ableiten | Argon2id (mindestens 3 Durchläufe, 64 MiB) |
| Hashes, Blind Index | BLAKE2b |

Das bequeme Entsperren auf einem Gerät nutzt zusätzlich dessen eigenen Schlüsselspeicher: Android Keystore, iOS Keychain oder einen nicht exportierbaren Schlüssel im Browser. Später kommt eine eigene Implementierung von Shamirs Geheimnisteilung dazu, mit eigenen Testvektoren.

Verschlüsselte Werte und weitergegebene Schlüssel beginnen mit einem Byte, das ihr Verfahren nennt. So lässt sich später ein Verfahren ergänzen, ohne alle Daten auf einmal umzuschreiben.

### Dein Konto

1. Deine App normalisiert das Passwort (Unicode NFKC) und leitet daraus mit Argon2id und einem zufälligen Salz einen Wurzelschlüssel ab.
2. Aus dem Wurzelschlüssel entstehen zwei Teile: ein **Anmeldeschlüssel**, den der Server nur gehasht speichert, und ein **Entsperrschlüssel**, der dein Gerät nie verlässt.
3. Der Entsperrschlüssel öffnet deinen **Konto-Hauptschlüssel**. Dazu gehören ein X25519-Schlüsselpaar, an das dir Vereinsschlüssel zugestellt werden, und ein Ed25519-Paar zum Signieren.
4. Dein **Wiederherstellungsblatt** enthält ein zweites, zufälliges Geheimnis (256 Bit, als 13 Vierergruppen und Prüfzeichen), das den Konto-Hauptschlüssel ebenfalls öffnet. Passkey und Geräte-Entsperrung sind weitere solche Wege.

Fragt ein Server nach schwächeren Argon2id-Einstellungen, als die Spezifikation verlangt, verweigert die App die Anmeldung.

### Die Schlüssel des Vereins

- Ein Verein hat je einen Schlüssel pro Bereich: **Verein** (Texte), **Personen** und **J+S**, dazu einen Suchschlüssel für J+S-Nummern. Leitende bekommen Verein und Personen, J+S-Coaches zusätzlich J+S und den Suchschlüssel, Admins alle, damit sie die Schlüssel weitergeben können. J+S-Nummern und den NDS-Export zeigt die App trotzdem nur in der Rolle J+S-Coach.
- Ein Admin verschlüsselt jeden Bereichsschlüssel in der Web-App an den öffentlichen Schlüssel jedes berechtigten Mitglieds und signiert ihn.
- Wer welche Schlüssel hat, steht in einer **Mitgliederliste mit Hash-Kette**, deren Einträge Admins signieren. Jede App prüft Kette und Signaturen. Einen Eintrag ohne Admin-Signatur, eine umgeschriebene oder abgeschnittene Liste erkennt sie und warnt. Zudem prüft jede App, ob in der Liste wirklich dein eigener Schlüssel steht.
- Eine Lücke bleibt beim Beitritt: Mit einer Einladung per E-Mail könnte ein böswilliger Server den Schlüssel eines neuen Mitglieds austauschen, bevor ein Admin ihn signiert. Das erkennt nur die Prüfung des eigenen Schlüssels oder ein Vergleich der Schlüssel-Fingerabdrücke unter Admins. Einladungen ohne diese Lücke kommen später.
- Verlässt jemand den Verein, erstellt ein Admin [neue Bereichsschlüssel](schluessel.md#neue-schluessel). Was danach geschrieben wird, kann die Person nicht mehr lesen.
- Für J+S-Nummern gibt es einen **Blind Index**, einen geheimen Hash, mit dem eine Nummer gefunden werden kann, ohne dass der Server sie kennt.

### Das Wiederherstellungsblatt des Vereins

Jeder Verein hat einen **Vereins-Wiederherstellungsschlüssel**. Alle Bereichsschlüssel sind auch an ihn verschlüsselt. Sein geheimer Teil wird bei der Einrichtung standardmässig einmal als Blatt gedruckt. Mit diesem Blatt kann ein Admin alles öffnen, wenn alle bisherigen Admin-Schlüssel verloren sind. Die Plattform bekommt keine Kopie davon, ausser der Verein schaltet die Treuhand ein.

### Was ist die Treuhand (Escrow)?

Die **Treuhand** ist eine freiwillige Absicherung für Vereine, die fürchten, ihr Blatt zu verlieren. Sie ist standardmässig **aus** und wird nur nach einem ausdrücklichen Entscheid des Vereins von einem Admin eingeschaltet.

- **So funktioniert sie:** Die Web-App des Admins verschlüsselt den geheimen Vereins-Wiederherstellungsschlüssel an einen öffentlichen Schlüssel der Plattform (X25519 Sealed Box) und signiert das Ergebnis. Der Server speichert nur diese verschlossene Box.
- **Wer sie öffnen kann:** Nur wer den privaten Treuhandschlüssel der Plattform hat. Die Betreiber bewahren ihn offline auf, nie auf einem Server oder in einem Repository. Die Web-App bringt den öffentlichen Schlüssel fest eingebaut mit und nimmt ihn nie aus einer Antwort des Servers. Solange die Web-App selbst unverändert ist, kann ein manipulierter Server also keinen eigenen Schlüssel unterschieben (siehe «Grenzen»).
- **Der Preis:** Mit eingeschalteter Treuhand **können die Betreiber im Notfall alle Daten des Vereins öffnen**. Die Treuhand tauscht also ein Stück Vertraulichkeit gegen die Sicherheit, die Daten nicht zu verlieren. Ohne Treuhand liegt die Verantwortung ganz beim Verein.
- **Ausschalten:** Die Plattform könnte die Box behalten haben. Darum erstellt die App beim Ausschalten zuerst einen neuen Vereins-Wiederherstellungsschlüssel (mit neuem Blatt) und neue Bereichsschlüssel und löscht die Box erst danach. Was danach geschrieben wird, kann der alte Treuhandschlüssel nicht mehr öffnen. Was vorher geschrieben wurde, bleibt für ihn lesbar. Das gilt auch für den Suchschlüssel der J+S-Nummern, der nie erneuert wird: Mit ihm lassen sich J+S-Nummern durch Ausprobieren herausfinden.
- **Wo:** Ein Admin schaltet sie unter «Optionen», «Schlüssel» mit «Treuhand einschalten» ein.

### Support-Zugriff

Braucht ein Verein Hilfe mit seinen Daten, kann ein Admin dem Support einen **befristeten Zugriff** geben (1 Stunde bis 7 Tage):

- Der Zugriff ist nur lesend. Jede Anfrage des Supports landet in einem Protokoll, das die Admins sehen.
- Der Admin wählt, welche verschlüsselten Bereiche der Support öffnen darf. Alles Unverschlüsselte (Tabelle oben) sieht der Support unabhängig davon.
- Endet der Zugriff, erstellt ein Admin neue Bereichsschlüssel. Das schützt, was danach geschrieben wird. Was der Support schon gesehen hat, bleibt gesehen.
- Es gibt ihn nur, wo die Plattform ihn eingerichtet hat. So geht es: [Supportzugriff](admin-verein.md#supportzugriff).

### Grenzen

Ehrlich gesagt schützt die Verschlüsselung nicht vor allem:

- **Metadaten** bleiben sichtbar: wer in welchem Verein ist, mit welcher Rolle, und wie der Trainingsplan aussieht (siehe Tabelle oben).
- **Die Web-App kommt vom selben Server.** Eine veränderte Version könnte Schlüssel abgreifen. Dagegen helfen reproduzierbare Builds, Prüfsummen und eine Seite zum [Prüfen des Builds](/build-pruefen). Diese Seite erkennt aber nur zufällige Fehler, keinen gezielten Angriff. Wirklich prüfen lässt sich ein Build nur von aussen, mit der im öffentlichen Repository veröffentlichten Prüfsumme. Gegen dieses Risiko sind installierte Apps der stärkere Weg, sobald sie verschlüsseln.
- **Was ein Mitglied lesen darf, kann es auch weitergeben.**
- Keine externe Prüffirma hat die Kryptografie begutachtet. Die Spezifikation ist öffentlich, und alle Apps prüfen sich gegen dieselben Testvektoren.
