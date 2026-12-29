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

Hat die Person ihr Passwort gesetzt, braucht sie vielleicht noch deine Freigabe für die Vereinsschlüssel. Siehe [Wartet auf Freigabe](schluessel.md#freigabe).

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

**Mit der falschen Rolle** fehlen jemandem Seiten, oder die Person sieht zu viel. Nach einer Änderung steht sie vielleicht unter [«Wartet auf Freigabe»](schluessel.md#freigabe).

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
