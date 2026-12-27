---
hide:
  - navigation
---

# J+S and NDS export

*[Deutsch](../admin-js.md)*

*J+S* is Jugend+Sport, the Swiss federal youth sport programme. The *NDS* is its database for courses.

«Admin», «J+S» is only for people with the role J+S-Coach. An admin gives this role under [People and logins](admin-people.md).

## Creating a course

1. Under «J+S-Kurse» (J+S courses), click «+ Kurs» (add course).
2. Enter the name, the «NDS-Kursnummer» (NDS course number), «Ort» (place), «Von» (from) and «Bis» (to).
3. Choose the training times that belong to the course. A time belongs to only one course in the same period.

## Entering J+S numbers

- **One by one:** type the number under «Personen im Kurs» (people in the course). «Nur Lücken» (only gaps) shows who still has none.
- **From the NDS:** under «J+S-Nummern aus NDS einlesen» (read J+S numbers from NDS), choose the CSV file of participants. Check the preview and click «Übernehmen» (apply). The app matches people by name.

## Exporting attendance for the NDS

1. Under «NDS-Export», choose «Von» and «Bis». The period must be within the course and not in the future.
2. Click «Vorschau prüfen» (check preview).
3. Read the warnings. People without a J+S number are left out of the file.
4. Click «NDS-Datei herunterladen» (download NDS file) and upload the file to the NDS yourself.

!!! warning "The file contains only trainings"
    The app counts contests, training days and camp days but does not export them.

«Als Tabelle herunterladen» (download as a table) gives you the data for checking.

## Season

Under «Saison» (season) you set when the season starts. This applies to the whole club, including pay and «Meine Einsätze» (my sessions). Admins find the same setting under [Pay](admin-pay.md).
