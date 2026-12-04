# GeTu: handover to the coder

Wireframes: https://claude.ai/artifact/3tgMoZs7BcPTwrWJUtzbAa (canvas "GeTu Wireframes").
Status: all changes below were made in one design session on 2026-11-13. They are wireframes in German, not production code. Open the boards and click through them; the behaviour described here is what the boards show.

## 1. Domain rules decided in this session

- **Groups follow the Trainingsplan.** A group belongs to exactly one Training. Time and hall come from the Training, never from the group. There is one group list (new admin tab "Gruppen").
- **Turner:innen** is the wording (inclusive).
- **One person record.** A person can be a gymnast and also Leitung / login / admin. No second record. Login and group belong to the same person. Example: Urs and Timo are Leitung with login and also Turner:in in "Tu/Ti K5+ · Aktive".
- **Gymnasts have no login.** They are created in Admin › Turner:innen and assigned to a group there. They can't be typed in by hand in the attendance list (no "other" option).
- **Any coach can record attendance for every group.** No permission check. Their own group is shown first.

## 2. Screens added or changed

| Board | What changed |
|---|---|
| Dashboard (new) | Greeting, "Nächstes Training · heute" card with buttons "Anwesenheit erfassen" and "Trainingsplan", a table "Nächster Trainingstag · alle Gruppen" (who trains, which groups and disciplines, also when the user doesn't attend), "Danach" list, "Links" list (Anwesenheitsliste is the dark primary link). |
| Start – Desktop | Präsenz button now links to Anwesenheit. Same "Nächster Trainingstag" table inside the next-training card. |
| Anwesenheit (desktop), Anwesenheit-Handy, Anwesenheit-Panel (new) | Shared fluid panel used by both shells. See section 3. |
| Admin › Turner:innen (new) | Add form (Name, existing person, Gruppe), filter chips per group, table Name / Gruppe / Status / Auch / action. |
| Admin › Gruppen (new) | Columns Kürzel, Stufe, Training, Zeit, Turner:innen count, action. Single source for groups. |
| Admin › Personen und Logins | Intro text about persons also being Turner:in, hint "auch Turner:in · Tu/Ti K5+" on Urs and Timo, new field "Turner:in in Gruppe". |
| Admin tab order (all admin boards) | Trainingsplan, Kalender, Turner:innen, Gruppen, Personen und Logins, System. |
| Dropdown study and pickers (new) | See section 4. |

## 3. Attendance panel (modelled on the club's Google Form)

Order on the page:
1. **Stand**: shows whether attendance was already recorded for this day, by whom and when, plus a short change log. Everyone may add, remove or correct; the current state must always be visible.
2. **Tag**: date, Tätigkeit (kind of activity), Leitung chips (who was coaching).
3. **Zeige** filter: Alle / 17:15–18:45 / 18:00–20:00. This replaces the old time switcher. It only filters what is shown.
4. **Group sections**: own group first ("Deine Gruppe"), then "Weitere Gruppen". Each group has a status line, an Alle/Keine button and one toggle button per gymnast (on = dark with check, off = outlined, `aria-pressed`).
5. "Fehlt jemand?" link to Admin › Turner:innen.
6. **One submit for the whole day**: sticky bar "Tag speichern". After saving: "Tag gespeichert" with "Anpassen" and "Zum Start".

Behaviour worth keeping:
- Saving records only the groups that changed, under the current user and "jetzt", and adds a log entry.
- Changing the date resets present / meta / log to that day's data.
- Seed data (invented kids, not the names from the club's form): 8 groups, 6 Leitung (Lea, Marco, Urs, Ueli, Reto, Timo). Demo day 2026-11-13.

Data the backend needs: attendance per (date, group, person), plus per (date, group) who recorded it and when; an append-only log of changes per day.

## 4. Dropdown study and the new input pattern

Boards: "Studie Auswahlfelder", three phone boards (closed, person search "mar", group list), and the components "Dropdown-Picker" and "Dropdown-Segment".

**Rule by number of options**
- 2–3 options: segmented control (all visible).
- 4–10: styled list without search. Popover under the field on desktop, bottom sheet on phones. Second line for context (for groups: Training and time).
- More than 10, or people: list with search.

**Touch targets**: field 48 px (44 px inside table rows), list rows 52 px, search field 48 px with 16 px text (prevents zoom on iOS).

**Search (client side is enough for about 50 people)**
- Normalise: lower case, strip accents and umlauts (NFD), "ß" to "ss". ("uely" should also find Ueli; the wireframe handles ä→a, so "uely" works only via fuzzy match.)
- Split into words; every typed word must match; matches over name and the group/role line.
- Ranking: word prefix, then substring, then one typo (edit distance 1 on prefix, 2 on whole word, includes swapped letters), then letters in order.
- Highlight the match, show "n Treffer", show "«…» neu anlegen" (links to Admin › Turner:innen) when typing.
- "Zuletzt gewählt" shows the last 3 chosen people first.
- Keyboard: arrows, Enter, Escape. Mouse and touch as usual.
- If lists reach several hundred people: server-side trigram similarity (for example PostgreSQL `pg_trgm`) instead of the in-browser scoring.

**Where it was swapped in**

| Screen | Field | Now |
|---|---|---|
| Admin › Turner:innen | Gruppe (form), per-row Gruppe | Picker (group) |
| Admin › Turner:innen | Oder bestehende Person | Picker (person, with search) |
| Admin › Personen | Rolle | Segmented (Leiter / Hauptleiter / Admin) |
| Admin › Personen | Turner:in in Gruppe | Picker (group) |
| Admin › Kalender | Zeitraum | Segmented |
| Admin › Kalender | Art (filter and rows), Gilt für | Picker (list) |
| Admin › Kalender | Wirkung | Segmented (Kein Training / Nur Hinweis) |
| Admin › Trainingsplan | Tag | Segmented (Montag / Freitag) |
| Admin › Trainingsplan | Halle | Plain text "Turnhalle" while there is one hall; becomes a picker when a second hall exists |
| Admin › System (Protokoll) | Bereich | Picker (list) |
| Admin › System (Protokoll) | Person | Picker (person, with search) |
| Leiterplanung Handy | Training filter | Picker (list), shown as popover in the wireframe |

## 5. Known gaps and notes for implementation

- **Wireframe interactivity is partial.** Pickers keep their own state inside the board. Picking in a table row does not write back to the page. In Admin › Turner:innen the earlier "row moves to another group and a status line says so" behaviour is no longer wired up; the status line and the group filter still work. Build the real behaviour: choosing a group in a row moves the person and shows a confirmation line.
- **Popovers in tables.** The wireframe boards turn off horizontal scrolling on the Kalender and Turner:innen tables so popovers are not clipped. In production render the popover in a portal / top layer (or use the native `<dialog>`/popover API) so tables can keep scrolling.
- **Phone sheet.** In the wireframe the sheet is positioned inside the board. In production use a fixed bottom sheet below about 640 px width, with the page behind dimmed and scroll locked. The Leiterplanung board uses the popover variant only because that board is 1500 px tall.
- **Accessibility.** Pickers use `aria-haspopup="listbox"`, `role="listbox"` / `option`, `aria-selected`; segmented controls use `role="radiogroup"` / `radio`. Keep visible labels. Focus handling (return focus to the field on close, trap focus inside the sheet) still has to be built.
- **Not scanned for dropdowns:** Trainingsplan, Trainingsplan Handy (three boards), Anmelden, Passwort setzen, Main. I found no native selects in the parts I read; check them when you build.
- **Admin › Turner:innen Auch column** is a fixed map (Urs, Timo = "Leitung · Login") in the wireframe. In the real data it comes from the person record.
- **Two design-tool caveats:** child components cannot use class CSS (inline styles only), and a hand-edited page in the design tool may overwrite `canvas.json` if two people save at the same time.

## 6. Design tokens (unchanged)

Background #f6f4ef, ink #1c2422, muted #5b6663, border #d9d5cb, warning #a8500a, error #b3261e, cards white with 16 px radius, 44–48 px touch targets, system font, German UI text. Discipline codes: SP, BA, RE, BO, RI. Training colours: Turner Jugend #0f6466, Aktive #3d4a5c, Turnerinnen #7a3b69.
