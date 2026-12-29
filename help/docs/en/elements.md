---
hide:
  - navigation
---

# Elements and routines

*[Deutsch](../elemente.md) · [All pages](index.md)*

«Elemente» holds the element catalogue of the STV, the Swiss gymnastics federation. Your club can build routines and lists from it.

## Finding an element

1. Open «Elemente» (elements; on the phone under «Mehr», more).
2. Type in the search field, for example «rolle rw» or «sw6 kippe». The «?» shows all abbreviations. The catalogue is in German.
3. If needed, narrow the results by «Gerät» (apparatus), «Schwierigkeit» (difficulty) or «Stufe» (level).
4. Tap the element. You see the drawing, the criteria and «Hinweise der Leitung» (coaches' tips).

Does the search find nothing at all? Perhaps no admin has [imported the catalogue](#katalog) yet.

To add your own tip, write it below the element and tap «Hinweis speichern» (save tip). All coaches of your club see it. You can change and delete your own tips. An admin can delete any tip.

## Creating a routine or list

- An **Übung** (routine) is a sequence on one apparatus. Its order is the contest routine.
- A **Liste** (list) collects elements in any order, also from several apparatus.

1. Open «Elemente», then «Übungen und Listen» (routines and lists).
2. Tap «Neue Übung oder Liste» (new routine or list) and choose the type. For a routine you also choose the apparatus.
3. Enter a name and add elements (60 at most).
4. Put them in order with «↑» and «↓».
5. If you like, assign it to gymnasts or groups under «Zugewiesen an» (assigned to).
6. Tap «Speichern» (save).

You can write a note («Notiz») for each element, for example about spotting. You can also select elements in the catalogue first and then choose «Zu Übung/Liste hinzufügen» (add to routine/list).

«Löschen» (delete) removes the whole routine or list for everyone in the club. This cannot be undone.

For a routine you choose the category. The app then checks the routine against the STV rules. This is a hint and does not replace the judges.

## Printing

Save first, then tap «Drucken» (print). You get one sheet per assigned person or group, with boxes to tick.

## Element catalogue (admins) {#katalog}

The catalogue («Katalog») is the list of all STV elements. Search, routines and lists use it.

In a new club the catalogue is empty, and nobody finds an element. An admin has to import it once. After that you rarely need to update it, only when the STV changes something.

1. Open «Optionen» (options), «Elemente-Verwaltung» (element management).
2. Under «Katalog aktualisieren» (update catalogue), choose the file «elements.json».
3. In the preview, check what is new, changed or withdrawn.
4. Click «Importieren» (import).

If very many elements would be withdrawn, the app warns you. Check the file first in that case.

Does it say «Die Datei ist ungültig.» (the file is not valid)? Then nothing was imported. The app gives the reason and usually also the place («Stelle») in the file. Check that you chose the right file. Otherwise pass the message on to the person who gave you the file.

**Without an update** everyone keeps searching the old version.

## Data quality (admins) {#datenqualitaet}

«Datenqualität» shows what is missing in the catalogue: elements without an apparatus, elements without a drawing and level codes without a name. This tells you why an element is missing when you filter by apparatus, or has no picture.

You do not have to do anything, the numbers are only a hint. Only a new catalogue file changes them.

## Abbreviations (admins) {#abkuerzungen}

Abbreviations («Abkürzungen») help you find elements faster: the search replaces a short form with its meaning, for example «sw» with «seitwärts» (sideways). If a digit follows «sw», it means the difficulty.

1. Open «Optionen», «Elemente-Verwaltung».
2. Under «Abkürzungen», click «Zeile hinzufügen» (add row) and enter «Kürzel» (short form) and «Bedeutung» (meaning). A short form has at most 10 characters, only a–z and 0–9.
3. Click «Speichern» (save).

**Without an entry** the app searches for the short form exactly as you type it.
