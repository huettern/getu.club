---
hide:
  - navigation
---

# J+S and NDS export

*[Deutsch](../admin-js.md) · [All pages](index.md)*

*J+S* is Jugend+Sport, the Swiss federal youth sport programme. The *NDS* is its database for courses.

«Optionen» (options), «J+S» is only for people with the role J+S-Coach. An admin gives this role under [People and logins](admin-people.md).

## J+S course {#js-kurs}

A course groups training times for a period, the way it is entered in the NDS. You need it so that the app knows which trainings and people belong in the file for the NDS.

1. Under «J+S-Kurse» (J+S courses), click «+ Kurs» (add course).
2. Enter the name, the «NDS-Kursnummer» (NDS course number), «Ort» (place), «Von» (from) and «Bis» (to).
3. Choose the training times that belong to the course. A time belongs to only one course in the same period.

Whoever trains or coaches at these times belongs to the course automatically.

**Without a course** a training is missing from the export. The preview warns you.

When a course is over, click «Kurs archivieren» (archive course). You then find it under «Archiviert» (archived) and can still export it.

## J+S numbers {#js-nummern}

The J+S number is the person number from the NDS. You need it so that J+S can match each attendance to the right person.

- **One by one:** type the number under «Personen im Kurs» (people in the course). «Nur Lücken» (only gaps) shows who still has none.
- **From the NDS:** under «J+S-Nummern aus NDS einlesen» (read J+S numbers from NDS), choose the CSV file (a table saved as a text file). In the NDS this export is called «Teilnehmende» (participants). Check the preview and click «Übernehmen» (apply). The app matches people by name.

Only J+S coaches see the numbers.

**Without a number** the person is missing from the NDS file.

## NDS export {#nds-export}

The export turns the recorded attendance into a file for the NDS. This saves you typing the attendance in there again by hand. The app sends nothing to J+S itself.

1. Under «NDS-Export», choose «Von» and «Bis». The period must be within the course and not in the future.
2. Click «Vorschau prüfen» (check preview).
3. Read the warnings and add what is missing: numbers, coaches or attendance. The course also needs a place.
4. Click «NDS-Datei herunterladen» (download NDS file) and upload the file to the NDS yourself.

!!! warning "The file contains only trainings"
    The app counts contests, training days and camp days but does not export them.

«Als Tabelle herunterladen» (download as a table) gives you the data for checking.

You also set the start of the season on this page. More under [Season](admin-training-plan.md#saison).
