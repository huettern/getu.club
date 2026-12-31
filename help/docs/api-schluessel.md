# API-Schlüssel

*[English](en/api-keys.md)*

Mit einem API-Schlüssel greift ein eigenes Skript auf GeTu.club zu, zum Beispiel um Anwesenheiten in eine Tabelle zu holen. Brauchst du keine Skripte, brauchst du auch keinen Schlüssel.

Alle mit einem Login können für sich Schlüssel erstellen. Das geht nur auf der Website, nicht in den Telefon-Apps. Ein API-Schlüssel hat nichts mit [deinem Schlüssel](schluessel.md) für verschlüsselte Daten zu tun.

## Schlüssel erstellen

1. Öffne «Optionen», «Mein Konto» und klicke bei «API-Schlüssel» auf «Verwalten».
2. Gib unter «Neuer Schlüssel» einen «Name» ein, zum Beispiel wofür der Schlüssel ist.
3. Wähle bei «Gültig für» 30, 90 oder 365 Tage.
4. Wähle bei jedem Bereich, was der Schlüssel darf: «Kein», «Lesen» oder «Lesen und Schreiben». Gib nur, was das Skript braucht.
5. Klicke auf «Schlüssel erstellen».
6. Klicke auf «Schlüssel kopieren» und bewahre ihn sicher auf. Er wird nur einmal angezeigt. Hast du ihn verloren, lösche ihn und erstelle einen neuen.

Die Bereiche sind «Personen und Turner:innen», «Trainings, Hallen und Gruppen», «Trainingsplan», «Anwesenheit», «Entschädigung», «J+S», «Elemente» und «Übungen und Listen».

Fehlt «API-Schlüssel»? Dann handelst du gerade für jemanden oder in einer anderen Rolle. Wechsle zurück zu [deiner eigenen Ansicht](start.md#ansicht-wechseln).

!!! warning "Behandle den Schlüssel wie ein Passwort"
    Wer ihn hat, kann damit alles tun, was du ihm erlaubt hast. Gib ihn nicht weiter. Ist er in falsche Hände geraten, lösche ihn sofort.

## Was ein Schlüssel darf

Ein Schlüssel gilt nur für den Verein, in dem du ihn erstellt hast. Er darf nie mehr als du: Ändert sich deine [Rolle](admin-personen.md#rollen), gilt das auch für ihn.

Was ein Skript ändert, steht im [Protokoll](admin-verein.md#protokoll) unter deinem Namen mit dem Zusatz «(API-Schlüssel)».

Das geht mit keinem Schlüssel:

- Personen einladen oder entfernen, Logins sperren, Rollen oder E-Mail-Adressen bestehender Personen ändern, Beitrittslinks erstellen
- Wettkämpfe lesen oder ändern
- dein Konto, deine Benachrichtigungen und deine API-Schlüssel verwalten
- die Einstellungen des Vereins, das Logo und das Protokoll

## Verschlüsselte Daten {#verschluesselte-daten}

Ein API-Schlüssel kann verschlüsselte Daten nicht lesen. Zurzeit hat der Server von vielen Daten noch eine Klartext-Kopie, und diese bekommt das Skript. Verlass dich nicht darauf: Nach der [Umstellung](verschluesselung.md) gibt es die Kopie nicht mehr.

Was ein Skript ändert, ist unverschlüsselt gespeichert, bis ein Admin es unter «Schlüssel» [verschlüsselt](schluessel.md#daten-verschluesseln).

## Wann ein Schlüssel endet {#ende}

- **Er läuft ab.** In der Liste steht dann «Abgelaufen». Erstelle einen neuen.
- **Du löschst ihn.** Klicke in der Liste auf «Löschen» und bestätige. Skripte mit diesem Schlüssel haben sofort keinen Zugriff mehr.
- **Dein Passwort** wird geändert oder zurückgesetzt.
- **Ein Admin** sperrt dein Login, ändert deine bestätigte E-Mail-Adresse oder entfernt dich aus dem Verein.
- **Ein Admin** klickt auf [«Alle Sitzungen abmelden»](admin-verein.md#sitzungen). Das beendet alle API-Schlüssel des Vereins, auch seine eigenen.

Danach brauchst du einen neuen Schlüssel. In der Liste siehst du auch, wann ein Schlüssel «Zuletzt benutzt» wurde. Lösche, was du nicht mehr brauchst.

## Für dein Skript

Das Skript schickt den Schlüssel im Header «Authorization: Bearer …» mit. Die Einzelheiten stehen auf Englisch in der [Dokumentation der API](https://github.com/huettern/getu.club/blob/main/docs/api.md) im öffentlichen Repository.
