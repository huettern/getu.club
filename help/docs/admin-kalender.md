# Kalender

*[English](en/admin-calendar.md)*

Hauptleitung und Admins tragen hier Ferien, Feiertage und gesperrte Hallen ein, unter «Optionen», «Kalender».

1. Klicke auf «Eintrag hinzufügen».
2. Gib die Bezeichnung ein und wähle die Art: Schulferien, Feiertag, Halle gesperrt, Wettkampf oder Anlass.
3. Wähle «Erster Tag» und «Letzter Tag».
4. Wähle bei «Gilt für» alle Trainings, ein einzelnes Training, eine Halle oder «Einzelne Gruppen …».
5. Wähle die «Wirkung»: «Kein Training» oder «Nur Hinweis».
6. Liegen bei «Kein Training» schon Trainings im Plan, fragt die App, ob sie ausfallen sollen. Wähle «Ja, absagen» oder «Nein, behalten».
7. Klicke auf «Speichern». Vorher wird nichts gespeichert.

Zum Ändern klickst du in der Liste auf den Eintrag. Dort findest du auch «Eintrag löschen». Die Spalte «Quelle» zeigt, ob ein Eintrag von Hand erfasst ist («Manuell») oder aus einem abonnierten Kalender stammt.

!!! warning "Bestehende Termine ändern sich nicht von selbst"
    Hast du «Nein, behalten» gewählt, bleiben die Trainings im Plan. «Auswirkung auf den Plan» zeigt sie unter der Liste. Klicke auf «Zur Vorschau», prüfe sie und [erzeuge den Plan neu](admin-trainingsplan.md).

## Kalender abonnieren {#abonnieren}

Veröffentlicht zum Beispiel euer Vereinssekretariat die Termine als Kalender (ICS), übernimmt die App sie und hält sie aktuell.

1. Klicke auf «Kalender abonnieren».
2. Gib einen Namen und den Link ein. Er beginnt mit `https://` oder `webcal://`.
3. Wähle «Art neuer Einträge» und «Wirkung neuer Einträge». Vorgegeben sind «Anlass» und «Nur Hinweis».
4. Interessieren dich nur wenige Termine, wähle «Neue Einträge zuerst ausblenden». Du blendest dann nur die passenden ein.
5. Klicke auf «Abonnieren».

Die App übernimmt Termine, die heute oder später enden und innerhalb von 24 Monaten beginnen, jeweils als ganze Tage.

### Was von selbst geschieht

Die App liest den Kalender jede Stunde. Mit «Jetzt aktualisieren» liest sie ihn sofort.

- Neue Termine kommen dazu.
- Geänderte Namen und Daten werden übernommen.
- Entfernte oder abgesagte Termine verschwinden.

Klappt das Lesen nicht, bleiben alle Einträge, wie sie sind. Bei den abonnierten Kalendern steht dann der Grund und die Zeit der letzten erfolgreichen Aktualisierung.

### Was du selbst änderst, bleibt

- Änderst du den Namen oder die Daten eines Eintrags, überschreibt die App deine Änderung nicht. Der Eintrag ist «angepasst». Öffne ihn und klicke auf «Original übernehmen» und dann auf «Speichern», damit er wieder dem Kalender folgt.
- Art, Wirkung und «Gilt für» gehören dir. Eine Aktualisierung ändert sie nie.
- Verschwindet ein angepasster Eintrag aus dem Kalender, bleibt er und ist «im Original entfernt».

### Ausblenden oder löschen

- «Ausblenden»: Der Eintrag zählt weder im Plan noch in den Apps. Er folgt weiter dem Kalender, und du kannst ihn jederzeit wieder einblenden. Schalte dazu «Ausgeblendete zeigen» ein.
- «Eintrag löschen»: Der Eintrag ist weg und kommt beim Aktualisieren nicht zurück.

### Abo entfernen

Klicke beim Kalender auf «Entfernen» und wähle:

- «Einträge behalten»: Sie werden zu manuellen Einträgen. Ausgeblendete werden entfernt.
- «Einträge löschen»: Alle Einträge dieses Kalenders werden gelöscht, auch angepasste und vergangene.

!!! note "Ein abonnierter Termin sagt nie von selbst ein Training ab"
    Auch bei «Kein Training» bleiben bereits geplante Termine bestehen. «Auswirkung auf den Plan» zeigt sie.

## Nur einzelne Gruppen haben frei {#gruppen}

Trainiert in den Sportferien nur eine Gruppe? Wähle «Einzelne Gruppen …», kreuze die Gruppen an, die frei haben, und klicke auf «Übernehmen». Mit «Kein Training» entstehen für diese Gruppen keine Termine und keine offenen Plätze. Ihre [Rotation](admin-trainingsplan.md#rotation) geht danach dort weiter, wo sie aufgehört hat. Die anderen Gruppen trainieren normal.

Ein Eintrag der Art Wettkampf ist nur ein Kalendereintrag. Noten erfasst du unter [Wettkämpfe](wettkaempfe.md).
