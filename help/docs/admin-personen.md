# Personen, Rollen und Logins

*[English](en/admin-people.md)*

Nur Admins sehen «Optionen», «Personen und Logins». Hier verwaltest du alle, die ein Login brauchen. Turner:innen brauchen kein Login. Du legst sie unter [Turner:innen und Gruppen](admin-turnerinnen.md) an.

Eine Person kann beides sein: Wähle bei ihr unter «Turner:in in Gruppe» eine Gruppe. Eine Person ohne Login kannst du trotzdem als [Stammleitung](admin-trainingsplan.md#stammleitung) einteilen.

## Jemanden einladen

1. Öffne «Optionen», dann «Personen und Logins».
2. Klicke auf «+ Person».
3. Gib Vorname, Name und «E-Mail (Login)» ein.
4. Wähle die «Rolle»: Leitung, Hauptleitung oder Admin.
5. Klicke auf «Speichern».
6. Klicke in der Liste bei der Person auf «Einladen». Die Einladung geht per E-Mail an die Person.

Kommt die E-Mail nicht an, klicke auf «Link kopieren» und gib den Link selbst weiter. Es gilt immer nur der neuste Link. Öffnet die Person den kopierten Link, ist ihre Adresse noch nicht bestätigt. Sie bekommt dann eine E-Mail und setzt beim [Bestätigen](anmelden.md#email-bestaetigen) nochmals ein neues Passwort. Dafür braucht sie ihr Wiederherstellungsblatt.

Hat die Person ihr Passwort gesetzt, braucht sie vielleicht noch deine Freigabe für die Vereinsschlüssel. Siehe [Personen freigeben](schluessel.md#freigabe).

## Beitrittslink für mehrere Leute {#beitrittslinks}

Mit einem Beitrittslink tragen sich Leiterinnen und Leiter selbst ein. Du schickst zum Beispiel einen Link in den Leiter-Chat. Das geht nur auf der Website, nicht in den Telefon-Apps.

Steht jemand schon in der Liste, nimm für diese Person [«Einladen»](#jemanden-einladen). Mit dem Beitrittslink entsteht sonst eine zweite Person.

### Link erstellen

1. Öffne «Optionen», «Personen und Logins» und gehe nach unten zu «Beitrittslinks».
2. Wähle «Rolle für den Link»: Leitung oder Hauptleitung. Admins musst du einzeln einladen.
3. Gib bei «Gültig (Tage, 1 bis 30)» ein, wie lange der Link gilt.
4. Kreuze «Nur einmal verwendbar» an, wenn der Link nur für eine Person ist.
5. Lass «Ein Admin muss jede Person freigeben» angekreuzt, wenn du jede Person zuerst prüfen willst.
6. Klicke auf «Beitrittslink erstellen», dann auf «Link kopieren». Der Link wird nur einmal angezeigt.

!!! warning "Ohne Freigabe kommen alle mit dem Link hinein"
    Nimmst du das Häkchen bei «Ein Admin muss jede Person freigeben» weg, kommt jede Person mit dem Link in den Verein und sieht danach seine Daten. Das gilt auch, wenn jemand den Link weiterschickt.

Was die Leute mit dem Link machen, steht unter [Mit einem Beitrittslink beitreten](anmelden.md#beitreten).

Steht dort «Beitrittslinks brauchen den E-Mail-Versand, und der ist auf diesem Server ausgeschaltet.»? Dann kannst du keine Beitrittslinks erstellen. Füge die Leute mit «+ Person» hinzu.

### Link löschen

Die Liste unter «Beitrittslinks» zeigt alle Links, die noch gelten. Ändern kannst du einen Link nicht. Klicke auf «Löschen» und erstelle einen neuen. Der gelöschte Link gilt sofort nicht mehr, auch nicht für Leute, die ihre E-Mail noch nicht bestätigt haben. Offene Anfragen bleiben.

### Offene Anfragen {#offene-anfragen}

Braucht der Link eine Freigabe, stehen die Leute über der Liste der Personen unter «Offene Anfragen». Alle Admins mit bestätigter E-Mail-Adresse bekommen dazu eine E-Mail. Den Namen siehst du erst nach dem Anmelden.

1. Prüfe Name, E-Mail und Rolle. Steht die Person schon in der Liste, lehne ab und nimm «Einladen».
2. Klicke auf «Annehmen» oder «Ablehnen».

- **Annehmen:** Die Person ist im Verein und bekommt eine E-Mail. Hat sie noch kein Passwort, setzt sie es über den Link darin.
- **Ablehnen:** Die Anfrage wird gelöscht. Die Person bekommt **keine** E-Mail. Sag es ihr selbst. War der Link nur einmal verwendbar, ist er verbraucht.
- **Nichts tun:** Nach 30 Tagen wird die Anfrage gelöscht.

Mit «Annehmen» gibst du noch keine Vereinsschlüssel weiter. Hat die Person ihr Passwort gesetzt, musst du sie vielleicht unter «Schlüssel» noch [freigeben](schluessel.md#freigabe). Das gilt auch für Leute, die ohne Freigabe beigetreten sind. Ihr Name ist zuerst unverschlüsselt gespeichert, bis du unter «Schlüssel» [die Daten verschlüsselst](schluessel.md#daten-verschluesseln).

## Rollen {#rollen}

Die Rolle bestimmt, was jemand in der App sehen und ändern darf. So sieht zum Beispiel nicht jede Leitung die Löhne. Gib jeder Person nur die Rolle, die sie für ihre Aufgabe braucht.

Du änderst sie bei der Person unter «Bearbeiten». Der Verein sollte [zwei Admins](schluessel.md#zwei-admins) haben.

| Aufgabe | Leitung | Hauptleitung | Admin |
| --- | --- | --- | --- |
| Plan ansehen, Anwesenheit erfassen, eigene Einsätze | ja | ja | ja |
| Trainings, Hallen, Kalender und Gruppen ändern, Plan generieren | nein | ja | ja |
| Turner:innen und Wettkämpfe verwalten | nein | ja | ja |
| Personen, Logins, Entschädigung, Verein, Schlüssel | nein | nein | ja |

J+S-Coach ist eine zusätzliche Rolle, die du bei der Person unter «Bearbeiten» ankreuzt. Nur in dieser Rolle sieht man J+S-Nummern und den NDS-Export. Admins ohne diese Rolle können mit [«Ansicht wechseln»](start.md#ansicht-wechseln) dazu wechseln.

Die «Funktion» (Leitung oder Hilfsleitung) ist keine Rolle. Sie zählt für J+S und die Entschädigung und gilt ab dem nächsten erfassten Tag.

**Mit der falschen Rolle** fehlen jemandem Seiten, oder die Person sieht zu viel. Nach einer Änderung musst du sie vielleicht unter «Schlüssel» neu [freigeben](schluessel.md#freigabe).

## Für jemanden handeln

Klicke in der Liste bei der Person auf «Handeln als». Du siehst die App dann wie diese Person und kannst für sie etwas ändern. Das Protokoll hält fest, dass du es warst. Bei anderen Admins fehlt der Knopf. Mehr dazu: [Ansicht wechseln](start.md#ansicht-wechseln).

## Probleme mit dem Login lösen

- **Passwort vergessen:** Meist hilft «Passwort vergessen?» auf der Anmeldeseite. Sonst klicke auf «Passwort zurücksetzen». Die Person bekommt einen Link per E-Mail, und du kannst ihn auch kopieren. Er gilt einmal. Die Person wird überall abgemeldet und braucht danach ihr [Wiederherstellungsblatt](schluessel.md#wiederherstellungsblatt).
- **Kein Zugang mehr:** Klicke auf «Login sperren». Die Person wird sofort überall abgemeldet. Mit «Login entsperren» machst du die Sperre rückgängig.
- **Telefon verloren:** So geht es: [Ein Gerät ist verloren](admin-verein.md#geraet-verloren).

Ein Verein braucht immer mindestens einen aktiven Admin. Dein eigenes Login kannst du nicht sperren.

## Jemand verlässt den Verein {#austritt}

1. Nimm die Person im [Trainingsplan](admin-trainingsplan.md#stammleitung) aus der Stammleitung.
2. Wähle bei ihren kommenden Trainings eine andere Leitung oder «Offen».
3. Öffne «Optionen», «Personen und Logins» und klicke bei der Person auf «Bearbeiten», dann auf «Person entfernen».
4. Erstelle [neue Schlüssel](schluessel.md#neue-schluessel).

Vergangene Trainings, erfasste Anwesenheiten und die Abrechnung bleiben erhalten. Das Entfernen kannst du nicht rückgängig machen.

Meldet die App, die Person sei im Plan eingeteilt? Dann ist sie noch Stammleitung oder in einem kommenden Training eingetragen. Wiederhole Schritt 1 und 2. Nur das Login zu sperren, genügt nicht: Die Vereinsschlüssel ändern sich dadurch nicht.
