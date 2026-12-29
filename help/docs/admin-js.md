# J+S und NDS-Export

*[English](en/admin-js.md)*

«Optionen», «J+S» ist nur für Personen mit der Rolle J+S-Coach. Ein Admin vergibt sie unter [Personen und Logins](admin-personen.md).

## J+S-Kurs {#js-kurs}

Ein Kurs fasst Trainingszeiten für einen Zeitraum zusammen, so wie er in der NDS steht. Die NDS ist die Datenbank von J+S. Du brauchst den Kurs, damit die App weiss, welche Trainings und Personen in die Datei für die NDS gehören.

1. Klicke bei «J+S-Kurse» auf «+ Kurs».
2. Gib Name, NDS-Kursnummer, Ort, Von und Bis ein.
3. Wähle die Trainingszeiten, die zum Kurs gehören. Eine Zeit gehört im gleichen Zeitraum nur zu einem Kurs.

Wer in diesen Zeiten turnt oder leitet, gehört automatisch zum Kurs.

**Ohne Kurs** fehlt ein Training im Export. Die Vorschau warnt dich davor.

Ist ein Kurs vorbei, klicke auf «Kurs archivieren». Du findest ihn danach unter «Archiviert» und kannst ihn weiter exportieren.

## J+S-Nummern {#js-nummern}

Die J+S-Nummer ist die Personennummer aus der NDS. Du brauchst sie, damit J+S jede Anwesenheit der richtigen Person zuordnen kann.

- **Einzeln:** Tippe die Nummer bei «Personen im Kurs» ein. «Nur Lücken» zeigt, wem sie noch fehlt.
- **Aus der NDS:** Wähle bei «J+S-Nummern aus NDS einlesen» die CSV-Datei (eine Tabelle als Textdatei). In der NDS heisst dieser Export «Teilnehmende». Prüfe die Vorschau und klicke auf «Übernehmen». Die App ordnet nach Namen zu.

Nur J+S-Coaches sehen die Nummern.

**Ohne Nummer** fehlt die Person in der NDS-Datei.

## NDS-Export {#nds-export}

Der Export macht aus der erfassten Anwesenheit eine Datei für die NDS. So musst du die Anwesenheit dort nicht nochmals von Hand eintippen. Die App schickt nichts selbst an J+S.

1. Wähle beim «NDS-Export» Von und Bis. Der Zeitraum muss im Kurs liegen und darf nicht in der Zukunft liegen.
2. Klicke auf «Vorschau prüfen».
3. Lies die Warnungen und ergänze, was fehlt: Nummern, Leitung oder Anwesenheit. Der Kurs braucht auch einen Ort.
4. Klicke auf «NDS-Datei herunterladen» und lade die Datei selbst in der NDS hoch.

!!! warning "Die Datei enthält nur Trainings"
    Wettkämpfe, Trainingstage und Lagertage zählt die App, exportiert sie aber nicht.

«Als Tabelle herunterladen» gibt dir die Daten zum Kontrollieren.

Den Beginn der Saison stellst du ebenfalls auf dieser Seite ein. Mehr dazu: [Saison](admin-trainingsplan.md#saison).
