# Trainingsplan einrichten

*[English](en/admin-training-plan.md)*

Das können Hauptleitung und Admins, unter «Optionen», «Trainingsplan». Du legst Hallen, Trainingszeiten und Gruppen fest. Daraus erzeugt die App die einzelnen Termine. Felder speichern, sobald du sie verlässt.

## 1. Halle anlegen

1. Klicke bei «Hallen» auf «+ Halle» und gib den Namen ein.
2. Gib ein, wie viele Geräte es von jeder Sorte gibt. Die App plant nie mehr Gruppen an einem Gerät, als die Halle hat.

## 2. Training und Zeiten anlegen

1. Klicke auf «+ Training» und gib einen Namen ein, zum Beispiel «Montagstraining».
2. Klicke bei «Trainingszeiten» auf «+ Zeit». Wähle Tag, Von, Bis und Halle.

Brauchst du ein Training nicht mehr, klicke auf «Training archivieren». Unter «Archivierte Trainings» holst du es mit «Wiederherstellen» zurück. Entfernst du nur eine Trainingszeit, verschwinden auch ihre Stammleitung und ihre künftigen Termine, die noch niemand geändert hat. Die App fragt vorher.

## 3. Gruppen anlegen

1. Klicke bei «Gruppen» auf «+ Gruppe».
2. Gib Gruppe, Stufe und die Anzahl benötigter Leitungen ein.
3. Klicke in der Spalte «Geräte-Rotation» auf das Feld und lege die [Rotation](#rotation) fest.
4. Wähle in den Spalten «Stamm» die [Stammleitung](#stammleitung).

In der Spalte «Farbe» wählst du den farbigen Punkt, der im Plan vor der Gruppe steht.

Brauchst du eine Gruppe nicht mehr, wähle «⋯» und «Archivieren».

## 4. Ferien und Feiertage eintragen

Trage sie im [Kalender](admin-kalender.md) ein, bevor du den Plan generierst.

## 5. Plan generieren {#plan-generieren}

Beim Generieren macht die App aus Zeiten, Gruppen, Rotation und Stammleitung die einzelnen Termine. Du brauchst das zu Beginn der Saison und nach Änderungen an diesen Regeln. **Ohne diesen Schritt** entstehen keine Termine.

1. Wähle bei «Plan generieren» Von und Bis (höchstens 365 Tage).
2. Wähle den «Modus»:
    - «Nur Lücken füllen» ergänzt fehlende Termine und lässt bestehende stehen.
    - «An Regeln anpassen» überschreibt oder entfernt bestehende Termine, die nicht mehr zu den Regeln passen. Von Hand geänderte Termine bleiben.
3. Klicke auf «Vorschau anzeigen» und prüfe die Liste.
4. Gibt es Gerätekonflikte, behebe sie oder wähle «Konflikte in Kauf nehmen».
5. Klicke auf die Schaltfläche zum Erzeugen, zum Beispiel «24 Termine erzeugen».

Einzelne Termine änderst du danach direkt im [Trainingsplan](trainingsplan.md).

## Geräte-Rotation {#rotation}

Die Rotation ist die Reihenfolge, in der eine Gruppe die Geräte durchläuft. Du brauchst sie, damit die App jedem Training die Geräte zuteilt und alle gleichmässig drankommen.

1. Füge die Geräte hinzu und ordne sie mit «↑» und «↓».
2. Stelle bei «Geräte pro Training» ein, wie viele die Gruppe pro Mal turnt.
3. Prüfe die Vorschau und klicke auf «Rotation speichern».

Die Rotation läuft nach dem letzten gehaltenen Training weiter. Bestehende Termine ändern sich erst, wenn du den Plan mit «An Regeln anpassen» neu [generierst](#plan-generieren).

**Ohne Rotation** haben neue Termine der Gruppe keine Geräte.

## Stammleitung {#stammleitung}

Die Stammleitung leitet eine Gruppe normalerweise. Du brauchst sie, damit die App diese Leute beim Generieren gleich einträgt und du nicht jeden Termin einzeln besetzen musst.

Klicke in der Spalte «Stamm» auf das Feld und wähle die Personen. Pro Trainingszeit gibt es eine Spalte. Wer für einen Tag «Abwesend» eingetragen hat, wird an diesem Tag nicht eingeteilt.

### Leute wechseln sich ab {#rhythmus}

Neben jeder gewählten Person steht der Rhythmus, zuerst «jede Woche». Klicke darauf, um ihn zu ändern:

1. Wähle bei «Alle … Wochen» die Zahl der Wochen, zum Beispiel 2.
2. Wähle bei «Ab» den ersten Einsatz.
3. Wähle bei «Bis» «ohne Ende» oder ein Datum.

«Nächste Einsätze» zeigt gleich, welche Tage das sind. Wechseln sich zwei Personen ab, gib beiden «alle 2 Wochen» und der zweiten ein «Ab» eine Woche später. In derselben Gruppe können andere weiterhin jede Woche leiten.

Die App zählt Kalenderwochen ab dem Startdatum. Ferien und der Jahreswechsel verschieben den Rhythmus nicht. Ist an einem Tag niemand an der Reihe, bleibt der Platz offen.

Auch hier gilt: Bestehende Termine ändern sich nicht von selbst.

**Ohne Stammleitung** sind neue Termine unbesetzt, und jemand muss sie [übernehmen](leiterplanung.md).

## Saison {#saison}

Die Saison ist das Vereinsjahr, zum Beispiel vom 1. August bis zum 31. Juli. Die App braucht den Beginn, damit Entschädigung, «Meine Einsätze» und die Jahresrangliste den richtigen Zeitraum zählen.

Du stellst sie nicht beim Trainingsplan ein, sondern unter «Optionen», «Entschädigung» (Admins) oder «J+S» (J+S-Coaches). Es ist dieselbe Einstellung.

1. Gib bei «Saison» den Tag und den Monat ein, an dem sie beginnt. Sie endet am Tag davor.
2. Klicke auf «Speichern».

**Mit falschem Beginn** landen Einsätze und Wettkämpfe in der falschen Saison. Der Plan selbst ändert sich dadurch nicht: Dort gilt, was du bei Von und Bis wählst.
