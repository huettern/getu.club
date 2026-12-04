# J+S and NDS: reference for GeTu

What GeTu needs to know about Jugend+Sport (J+S) and the federal sports database NDS to export attendance and to pay coaches.

**Source.** Everything here comes from a friend's app, "Anwesenheitserfassung nach NDS-Standards" (developer overview of 16.11.2026 plus its `csv.ts`, `payroll.ts`, `people.ts`, `importMembers.ts`). That app follows the BASPO specification "Import der Anwesenheitskontrolle (AWK)" of 11.09.2023 and the NDS template file. The rules below were taken over from it and **not checked against the official documents**. Before the export slice of package 08 starts, put the official template file and the specification PDF into `docs/nds/` and check this page against them (see "To verify" at the end). No code was copied; the rules are written out here.

## Terms

| Term | Meaning |
| --- | --- |
| J+S | Jugend+Sport, the federal youth sport programme. Clubs run J+S courses and get subsidies per participant and activity. |
| NDS | Nationale Datenbank Sport, where J+S courses, participants, coaches and attendance live. |
| Kurs (J+S-Kurs) | A course registered in NDS for a period (usually a season or year), with its participants and coaches. All people and activities must already exist in the NDS course before attendance can be imported. |
| Aktivität | One held unit of a course on a date: type, start time, duration, place. |
| AWK | Anwesenheitskontrolle: the attendance of a course. NDS imports it as a CSV file. |
| Personennummer | The J+S person number of a participant or coach. The export identifies people only by it. |
| Nutzergruppe | A property of the NDS course that limits which durations are allowed. GeTu does not know it (as in the friend's app). |
| Leiter/in, Teilnehmer/in | The two values of FUNKTION in the export. |
| J+S-Coach | The club person who manages the courses in NDS (in GeTu: a head coach or admin). |

## Workflow in NDS (what the club does)

1. The J+S-Coach creates the course in NDS for the period and adds participants and coaches there.
2. Optionally exports the participants list ("Teilnehmende", CSV) from NDS. GeTu can read it to fill in Personennummern.
3. During the period coaches record attendance (in GeTu).
4. At the end of the period (or before a deadline) the J+S-Coach exports the AWK CSV per course from GeTu and imports it into NDS under "Anwesenheitskontrolle (AWK)".

## AWK import file

One line per person per held activity.

```
PERSONENNUMMER;FUNKTION;DATUM;AKTIVITÄTSTYP;ZEIT;DAUER;ORT
987654321;Leiter/in;09.11.2026;Training;18:30;90;Turnhalle Dorf
123456781;Teilnehmer/in;09.11.2026;Training;18:30;90;Turnhalle Dorf
123456782;Teilnehmer/in;14.11.2026;Trainingstag;;240;
```

- **Encoding and layout:** UTF-8 **with BOM**, separator `;`, line endings **CRLF**, a final CRLF after the last line, no quoting.
- **Header:** exactly `PERSONENNUMMER;FUNKTION;DATUM;AKTIVITÄTSTYP;ZEIT;DAUER;ORT`. It is byte-identical to the NDS template file, which spells `AKTIVITÄTSTYP` with Ä; the PDF specification spells it `AKTIVITAETSTYP`. Use the template spelling.
- **PERSONENNUMMER:** digits only.
- **FUNKTION:** `Leiter/in` or `Teilnehmer/in`. The friend's app writes every coach who was there as `Leiter/in`, Hilfsleiter/innen included (open question, see the end).
- **DATUM:** `DD.MM.YYYY`.
- **AKTIVITÄTSTYP:** `Training`, `Trainingstag`, `Wettkampf` or `Lagertag`.
- **ZEIT:** `HH:MM`.
- **Text fields** (ORT): replace `;`, `"`, CR and LF with a space and trim.

### Columns per activity type

| Type | ZEIT | DAUER (minutes) | ORT |
| --- | --- | --- | --- |
| Training | required | required, 45 to 300 | required |
| Trainingstag | empty | 240 or 300 | empty |
| Wettkampf | empty | empty, or 60 to 300 | empty |
| Lagertag | empty | empty | empty |

- Allowed durations (BASPO table, all Nutzergruppen together): 45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300. Training may use any of them; Wettkampf: none, or 60 to 300 from the list; Trainingstag: 240 or 300; Lagertag: none.
- Which values a course really accepts depends on its Nutzergruppe (for Wettkampf: NG 1 no duration, NG 2 60 to 300). Since the Nutzergruppe is unknown, offer all values and let NDS reject what does not fit.
- ZEIT and ORT are written only for Training; for the other types they stay empty even if known.

### Content and order

- **Order:** activities by date, then start time; within an activity coaches first, then participants.
- **Left out:** cancelled activities; activities nobody was present at; people without a Personennummer (shown on screen as a warning instead, never written with an empty number).
- Every person and every activity must already exist in the NDS course; otherwise NDS rejects the line. GeTu cannot check that.

## NDS participants export ("Teilnehmende")

Used only to fill in Personennummern.

- CSV, usually `;`, sometimes tab or `,`: detect the separator from the header line (the one that splits it into the most columns). Values may be quoted with `"` and `""` inside.
- Columns needed (header names, case-insensitive): `PERSONENNUMMER`, `NAME` (last name), `VORNAME`. Missing any of them → error «Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS)».
- **Read only those three columns and drop everything else** (birth date, AHV number, address, …). Nothing else is stored, ever.
- Encoding: NDS delivers UTF-8 (strip a BOM). Files re-saved in Excel are often Windows-1252: if decoding as UTF-8 gives replacement characters (`�`), decode as Windows-1252.
- Skip empty lines and lines without a name; de-duplicate by Personennummer (or by name when it has none).

## Checking Personennummern

- Format: digits only, 4 to 10 digits after trimming (`/^\d{4,10}$/`, the friend's rule; real numbers are usually shorter, see "To verify").
- Issues to report per person: **missing**, **invalid format**, **duplicate** (the same number on two different people). Whether a number really belongs to that person cannot be checked locally.

## Coach pay (friend's model)

Internal to the club, unrelated to NDS.

- Three rates in CHF: per Einsatz as Leiter/in, per Einsatz as Hilfsleiter/in, per Fahrt (driving to a Wettkampf).
- Counted: only held activities, only coaches who said they were there. Function (Leiter/Hilfsleiter) as it was at the time of the response. A Fahrt counts when the coach marked "Ich bin gefahren" on a Wettkampf with "Fahrt möglich".
- Result per person for a period: Einsätze Leiter/in, Einsätze Hilfsleiter/in, Fahrten, Total = counts × rates, rounded to 2 decimals.
- CSV for Excel: `;`, UTF-8 with BOM, CRLF. First line «Abrechnung <period>», empty line, header `Name;Einsätze Leiter/in;Ansatz Leiter/in;Einsätze Hilfsleiter/in;Ansatz Hilfsleiter/in;Fahrten;Ansatz Fahrt;Total CHF`, one line per person sorted by name, last line `Total` with the sums. Amounts with two decimals.
- Known flaw in the friend's app, not to repeat: the rates were readable by every member through the API.

How GeTu adapts this is decided in package 08.

## Lessons from the friend's app

- Saves by two coaches on the same activity overwrite each other there (last write wins). GeTu already merges attendance deltas (package 06); keep that.
- Rights hidden only in the interface leaked through the API (pay rates, NDS member import). In GeTu every rule is enforced in the API.
- Cancellation reasons (Ferien, Feiertag, Halle nicht verfügbar, Leiter/in verhindert, Anderes) exist there; NDS does not need them, GeTu has calendar entries and cancelled sessions instead.
- The "data check" page (missing, invalid, duplicate numbers with a link to fix each) was the most useful admin page before an export.

## To verify (before the export slice)

1. Header spelling and every format detail above against the official template file and the AWK specification. Put both into `docs/nds/`.
2. Whether NDS accepts `Hilfsleiter/in` as FUNKTION, or how Hilfsleiter/innen are registered in the club's NDS courses.
3. The real format of a J+S Personennummer (length, check digit?), to tighten the 4-to-10-digit rule.
4. The club's courses: how many, which Trainings or groups each covers, their Nutzergruppe.
