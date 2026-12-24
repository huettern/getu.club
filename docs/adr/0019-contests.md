# ADR 0019: Contests and Jahresrangliste

Status: accepted (2026-12-21), amended 2026-12-24 (see «Amendments»; where they differ from the text, the text below already follows them) · Date: 2026-12-20 · Deciders: the maintainers · Reviewed by: architect (privacy, security, reliability to follow on the contract and the migration)

## Context

- Noah's feature backlog has two option packets:
    - **Contest Mode**: a head coach creates a contest that can be live, adds gymnasts, and grades are entered during the contest; club members watch a live club-internal ranking. GeTu: one to six disciplines out of Ba, Re, Bo, SR, Sp, SSB per contest, grades 0 to 10, higher is better, the sum counts. A preset per sport makes it easy to set up.
    - **Jahresrangliste**: the archive of all contests, also for contests entered afterwards or long past; each gymnast sees when they scored what, personal best, season best, and the ranking of the club, whole or per category.
- Post-v1: «Road to v1» in the internal `docs/TODO.md` (M2 to M7) did not name it. Noah pulled it in on 2026-12-24, on top of the sealed-field code already on `main` (amendment 7).
- ADR 0013 decision 2: a packet supplies competition forms, «designed in their own record when the first one is built». This is that record.
- Roles in v2 (`api/v2/core.yaml`): `coach` < `head_coach` < `club_admin`. Participants have no login from v2 (ADR 0001 decision 8, crypto spec §3), so a gymnast cannot enter or watch their own grades in v1.
- Data classes (crypto spec §3): a grade is a child's performance, so `personal`, sealed with the `people` key. The server cannot sum, rank or range-check what it cannot read.
- Switchable parts of a club are features (`club.features`, `apps/api/src/features.ts`); the season is already a club setting (`GET /settings/season`, default 1 August).

## Decision

### 1. One feature, Jahresrangliste is the archive view

One feature `contests` covers both option packets. A contest has three states (`status`, a plain string with `x-extensible-enum: [planned, live, closed]`):

| State | Who writes grades | Clients | In Jahresrangliste |
|---|---|---|---|
| `planned` | head coach | no refresh | no |
| `live` | head coach and coach | refresh every 15 s while the contest screen is open and in front | no |
| `closed` | head coach (corrections) | no refresh | yes |

- A past contest is a contest that never goes live: create it (`planned`), enter the grades, close it. Entering the grades of a contest after the event is the same.
- «Add it to the Jahresrangliste» at the end of a contest is closing it. A head coach may reopen (`closed` to `live` or `planned`).
- Any state may be set from any state; the server checks only that the value is one it knows.

### 2. Preset per sport, in the packet manifest

The packet's `manifest.json` gets one key, `contest`. GeTu:

```json
"contest": {
  "disciplines": ["RE", "BO", "SR", "SP", "BA"],
  "categories": ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "KD", "KH"],
  "score": { "max": 1000, "decimals": 2 }
}
```

- `disciplines`: the codes ticked when a new contest is created, in this order; the head coach unticks or adds any of the packet's `resourceTypes` (SSB included), at least one. Names come from the `resource.<code>` terms.
- `categories`: the category codes a gymnast can start in, in display order (decision for Noah 1). A code is shown as is; no terms.
- `score`: a grade is an integer from 0 to `max` in units of 10^-`decimals` (GeTu: hundredths, 0.00 to 10.00). Clients show and accept two decimals.
- Fixed for every sport until a second one needs otherwise: higher is better, the total is the sum of the contest's disciplines, a missing grade counts 0 in the total.
- A contest stores its `packet` like `training.packet` (ADR 0013 decision 8: set to the club's only packet, no picker).
- The manifest test (ADR 0013 decision 2) also checks: every `contest.disciplines` code is a resource code, categories are unique, `max` > 0.

### 3. Ranking is computed in the clients

The server returns rows; every client computes totals and ranks from the decrypted grades. Before encryption it could do it on the server, but then it would be rewritten at M6, so it starts in the clients.

- Terms: an entry's **count** is the number of its own disciplines (amendment 1); its **total** the sum of their grades, a missing grade counting 0; **graded** how many of them have a grade; its **average** total / count, rounded half up to hundredths in integer arithmetic, `floor((2 × total + count) / (2 × count))` (amendment 4). An entry with no grade at all has not **started**: unranked in the contest, absent from the Jahresrangliste and the gymnast view.
- **Contest ranking**: one list per category and count («K3, 4 Geräte», «K3, 5 Geräte»; amendment 3), categories in preset order, then count ascending. Total descending; equal totals share a rank (1, 1, 3); entries that have not started follow, without a rank. While the contest is `live` every row shows «graded von count Geräten» (amendment 5).
- **Jahresrangliste** for a season (from `GET /settings/season`): the closed contests whose date lies in it. **Nach Kategorie**: one list per category and count, each person ranked by their best total there (decision for Noah 3). **Ganzer Verein**: one list, each person ranked by their best average of the season, on the rounded value, equal values sharing a rank, with the category of that contest beside the name (amendment 4). Each row shows the person, the best value, which contest and how many contests they started (in the list's category and count, or in the season).
- **Gymnast view**: every closed contest of one gymnast, newest first, with the grades per discipline and the total; per category and count, the personal best (all seasons) and the season best by total; per category and discipline, the same by grade.
- Equal best values keep the earlier contest (date, then id), in every view. Rows of equal rank are ordered by person id in the pure function; a client may order them by name for display.
- One pure function per view in each client, with shared cases in `packets/getu/golden/contest.json` that the web, Android and iOS tests all load, as the parity rule asks for `routineCheck`. Format: three arrays `contest`, `season`, `gymnast` of `{ name, input, output }`; inputs are opened values (category codes, grades as integers in hundredths, ids as strings) in the shape of `Contest`, plus `season { from, to }` and `personId`; outputs are the lists above with `rank` (null when not started), `total` or `average`, `graded`, `contestId`, `starts`, `personal` and `season` (null without a start in the season). The file's `about` states the rules again.

### 4. Roles

| Action | Who |
|---|---|
| Read contests, rankings, Jahresrangliste | every member (`coach` and up) |
| Create, change, delete a contest; set its gymnasts, their categories and disciplines | `head_coach` and up |
| Enter or clear a grade | `head_coach` and up in any state; `coach` while the contest is `live` (409 `contest_not_live` otherwise; decision for Noah 2) |
| Gymnasts enter or watch their own grades | not possible: participants have no login (ADR 0001 decision 8). Needs participant logins, which are not in v1. |

### 5. Data and data classes

Three core tables, not packet tables: the contest itself is the same for every sport; only the preset differs. Each has `club_id`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `club_isolation` policy, explicit `GRANT` to `getu_app`, composite foreign keys with `ON DELETE CASCADE`, and `COMMENT ON COLUMN … IS 'class: …'` on every column.

| Column | Class | Stored |
|---|---|---|
| `contest.id`, `packet`, `date`, `disciplines` (text[]), `status`, `updated_at` | structure | plaintext |
| `contest.name` (e.g. «Kantonaler GeTu-Wettkampf») | club_words | sealed only: `name_ct`, scope `club` |
| `contest_entry.id`, `contest_id`, `person_id`, `disciplines` (text[]) | structure | plaintext |
| `contest_entry.category` | personal | sealed only: `category_ct`, scope `people` |
| `contest_score.id`, `entry_id`, `discipline`, `updated_at` | structure | plaintext |
| `contest_score.value` | personal | sealed only: `value_ct`, scope `people` |

- Unique: `(contest_id, person_id)` on entries, `(entry_id, discipline)` on scores. `person_id` must be a person with role `participant` (checked on write). `contest_entry.disciplines` is a non-empty subset of the contest's; a score's `discipline` is one of its entry's.
- Deleting a person deletes their entries and grades (cascade); archiving a participant keeps them.
- Every write to an entry or a grade sets `contest.updated_at` in the same transaction; it is the contest's `ETag`.
- **What the server sees** (adds to the metadata list in `docs/security/threat-model.md` §7): that a contest exists, its date, state and discipline codes; which participants are entered in it and on which disciplines; which of those have a grade; when each write happened (`updated_at`; contest writes are not in the audit log). **It cannot see**: the contest's name, the category, the grades, the totals and ranks.
- **What the server checks**: the state, discipline codes against the packet, the contest and the entry, the participant role, the roles of §4. It cannot check the grade's range or the category against the preset; clients check both before sealing (crypto spec §5). A member who stores a grade out of range spoils a club-internal ranking only; accepted (crypto spec §1: a member is trusted with what they can read).
- Sealed fields use the field envelope (crypto spec §5) with fixed names `contest|name`, `contest_entry|category`, `contest_score|value` (in the §5 table and `crypto/vectors/v1/fields-map.json`). Rows are created with client-chosen ids, as every create with a sealed field (ADR 0020 decision 6): `POST /contests`, the items of `PUT …/entries` and `PUT …/scores/{discipline}` carry an `id`.

### 6. Live without a push channel

«Live» is refresh: the open contest screen asks `GET /contests/{id}` with `If-None-Match` every 15 s while the contest is `live` and the screen is in front; an unchanged contest answers 304 with no body (the element catalogue's pattern). Pull to refresh everywhere. No push, no websocket: a club watches a few dozen gymnasts, and 15 s is soon enough for a ranking.

### 7. Contract (v2, `api/v2/core.yaml`, tag `contests`)

`Feature` gains `contests`. All routes need the feature on (403 `feature_off`) and go into `FEATURE_OF_V2`.

| Operation | Who | Body → result |
|---|---|---|
| `GET /contests?from=&to=` | coach | → `Contest[]` with entries and grades, date order; default the current season; at most 400 days |
| `GET /contests?personId=` | coach | → every contest that person has an entry in, only their entry; for the gymnast view (all seasons). With `from`/`to` too: 400 `validation` |
| `GET /contests/{id}` | coach | → `Contest`; `ETag`, 304 on `If-None-Match` |
| `POST /contests` | head_coach | `{ id, nameCt, date, disciplines, status? }` → 201 `Contest` (`status` default `planned`) |
| `PATCH /contests/{id}` | head_coach | any of `{ nameCt, date, disciplines, status }` → `Contest`; a discipline removed from the contest leaves every entry and deletes its grades (the web asks first); an entry left with none gets all of the new list |
| `DELETE /contests/{id}` | head_coach | → 204 |
| `PUT /contests/{id}/entries` | head_coach | `[{ id, personId, categoryCt, disciplines? }]` replaces the list; `disciplines` default all of the contest's; kept persons keep their row, id (another id: 409 `list_stale`) and the grades of kept disciplines; a discipline taken from an entry deletes that grade; removed persons lose entry and grades → `Contest` |
| `PUT /contests/{id}/entries/{personId}/scores/{discipline}` | head_coach; coach while `live` | `{ id, valueCt }` → `ContestScore`; 404 when the person has no entry, 400 `validation` when the discipline is not the entry's, 409 `contest_not_live`; a stored grade keeps its id (another id: 409 `list_stale`) |
| `DELETE /contests/{id}/entries/{personId}/scores/{discipline}` | as `PUT` | → 204 |

- Schemas `Contest`, `ContestEntry`, `ContestScore`, `ContestStatus` (`x-extensible-enum: [planned, live, closed]`), `ContestDisciplines`. The three sealed properties are `nameCt`, `categoryCt`, `valueCt` (`Sealed`, required, never null); there is no plaintext property (core «Sealed fields», paragraph «Sealed only»).
- Names of gymnasts come from `GET /participants`, which the client already has and opens; a contest carries ids only.
- No `oneOf`, `not` or enum; nothing nullable. A cleared grade is a deleted row, not a null.
- Problem codes: `contest_not_live` (409) is new; otherwise `forbidden`, `not_found`, `validation`, `feature_off`, `list_stale` and the sealed-field codes `id_taken`, `key_epoch_stale`, `key_setup_required`.

### 8. Clients

- **Web**: a «Wettkämpfe» page (list by season, create, gymnasts and categories, grade grid per discipline, live ranking with a category filter), «Jahresrangliste» (season and category picker), and a contest tab on a gymnast's page. The grade grid is keyboard first: one row per gymnast, one column per discipline, Enter moves down.
- **Android and iOS**: the contest list, the rankings, grade entry (by apparatus, because grades are entered at the venue on a phone; decision for Noah 4), the Jahresrangliste and the gymnast view, as the boards in `design/05-wettkaempfe/` show. Creating contests, setting gymnasts, going live, closing and reopening stay on the web (ADR 0014 decision 11: native apps carry daily tasks).
- Gymnasts have no login (§4): a coach shows them the screen. No PDF, export or share.

### 9. Migration and releases

Expand only: migration `050_contests.sql` adds the three tables, sealed from the first row (amendment 7), and widens the `club.features` CHECK by `contests`; no data moves, nothing to contract. No released client reads these tables, so no plaintext copy and no expand phase are needed.

| Step | Ships in | What old apps see |
|---|---|---|
| Expand: `050_contests.sql`, API routes, contract, the three names in the field registry | one server release | v2 apps without the screens ignore the new feature value (`Feature` is open, `x-extensible-enum`). While `/api/v1` is served, its edge drops `contests` from `Me.features`, because v1's `Feature` is a closed enum and released Android builds crash on an unknown value (ADR 0014 decision 4). Feature off for every club until a club admin turns it on. |
| Web, then Android and iOS | the next web deploy and store releases | apps without the screens show nothing |

## Pull requests (after Noah's decisions; each with `privacy`, the migration with `security` and `reliability`, UI text with `swiss`)

1. **Contract and preset** (architect). Owns `api/v2/core.yaml`, `api/v2/crypto.yaml` (one sentence on `/club/reseal`), `api/v2/openapi.yaml` (bundle), `packets/getu/manifest.json` (`contest` key) and its manifest test, `packets/getu/golden/contest.json`, the three names in `crypto/vectors/generate.mjs`, `crypto/vectors/v1/fields-map.json` (generated) and the crypto spec §5 table. Check: `npx --yes @redocly/cli@1 lint`, the subset lint, the bundle-stale check, `pnpm test` in `packets/getu` and `crypto`.
2. **API** (coder-api, Sonnet). Owns `apps/api/migrations/050_contests.sql`, new `apps/api/src/contests.ts`, `apps/api/src/features.ts` (`FEATURES`, `FEATURE_OF_V2`), the `club.features` CHECK, `apps/api/src/sealed.ts` and `crypto.ts` for the sealed-only fields (amendment «Sealed-only fields»), the v1 edge, their tests (roles of §4, `contest_not_live`, `feature_off`, 304 on an unchanged contest, cascade on entry removal, discipline, entry-discipline and participant checks, client ids and `list_stale`, a rotated epoch resealed through `/club/reseal`, no column or log line with a name, category or grade in plaintext). Lands in one commit with pull request 1's field names: the registry refuses to start when `fields-map.json` names a field without a spec, and the features test refuses contract routes without a feature. `privacy` adds the rows to `docs/privacy/data-inventory.md` and the metadata line to `docs/security/threat-model.md` §7. Check: `pnpm stack:test-db && pnpm test`, `pnpm build`.
3. **Web** (coder-web, Sonnet). Owns the contest, Jahresrangliste and gymnast-view pages under `apps/web/src`, the three ranking functions and their test over `contest.json`. Check: `pnpm test`, `pnpm build`.
4. **Android, then iOS** (coder-android, coder-ios, Sonnet), after decision 4. Owns the contest screens and the ranking functions with a test over `contest.json`. Check: `pnpm android:test`, `pnpm ios:test`.

## Consequences

- A second sport adds a `contest` key to its manifest; time-based or lower-is-better sports add the fields they need then.
- The server never computes a ranking, so encryption changes nothing in the ranking code.
- Contests and grades are part of the club export (crypto spec §9) and of `docs/privacy/data-inventory.md`.

## Alternatives

- Two features (Contest Mode, Jahresrangliste): the archive is the same rows in another view; a switch for it alone buys nothing. Rejected.
- Contest tables in the packet (`packet_getu_contest*`): every sport would copy the same tables for the same contest. Rejected; the packet supplies only the preset.
- Ranking on the server: impossible once grades are sealed. Rejected.
- `better` and `total` keys in the preset: only one value exists; added with the first sport that needs another. Rejected for now.
- Category as structure: no server rule needs it, and it states a child's level, so it stays sealed. Rejected.
- All grades of an entry in one sealed value: two coaches entering different disciplines of one gymnast would overwrite each other. Rejected.
- Websocket or server-sent events for live: a new channel and proxy setup for a 15 s refresh. Rejected.
- Link to the calendar or to the attendance kind «Wettkampf», awards (Auszeichnungen), locations, scores per apparatus judge: not asked for. Skipped.

## Decisions

Noah accepted every recommendation on 2026-12-21: K1 to K7, KD and KH; coaches enter grades only while `live`; the season ranking takes the best total; grade entry in the native apps; equal totals share a rank; built after M6.

1. **Categories**: K1 to K7, KD (Damen), KH (Herren)? Recommended: yes, as the STV GeTu categories; a club that needs more asks.
2. **Plain coaches enter grades while a contest is live?** At the venue the coach at the apparatus is often not a head coach. Recommended: yes, only in state `live`; 409 `contest_not_live` otherwise.
3. **Jahresrangliste rule**: rank per category by the best contest total of the season? Recommended: yes; alternatives are the sum or the average of all contests, which punish a gymnast who missed one.
4. **Grade entry in the native apps** (not only on the web)? Recommended: yes, list, live ranking and grade entry; creating contests on the web.
5. **Equal totals**: share a rank (1, 1, 3), or a tie-break (e.g. the higher best discipline)? Recommended: share the rank unless the STV rules for club rankings name a tie-break.
6. **Pull in before v1?** Recommended: no, build after M6, so the grades are sealed from the first row. Superseded 2026-12-24: pulled in on the sealed-field code already on `main`, sealed from the first row all the same (amendment 7).

## Amendments (2026-12-24)

Noah, from the boards in `design/05-wettkaempfe/` (internal repository). The sections above are edited to match.

1. **Disciplines per entry.** `contest_entry.disciplines` (text[], structure, plaintext): the apparatus this person competes on, a non-empty subset of the contest's, default all of them; the items of `PUT /contests/{id}/entries` carry it. Taking a discipline from an entry deletes that grade; the web asks first. Why: a missing Barren grade must differ from Barren never planned.
2. **Progress** («25 von 44 Noten») counts the entries' disciplines, not entries × contest disciplines. A grade for a discipline the entry does not have is 400 `validation`.
3. **Separate lists by count.** By category, entries with a different number of disciplines are ranked in separate lists («K3, 4 Geräte», «K3, 5 Geräte»), in the contest ranking and in the Jahresrangliste (best total of the season). The gymnast view keys its total bests the same way.
4. **Whole club by average.** One list by each person's best contest average of the season; average = total / the entry's count, rounded half up to hundredths in integer arithmetic, the same on all three clients. Ranked on the rounded value; equal values share a rank (1, 1, 3). The category of that contest stands beside the name.
5. **Missing grades.** A missing grade counts 0 in total and average; once the contest is closed that is final. The close dialog lists every missing grade by person and apparatus. While a contest is `live`, each ranking row shows «2 von 4 Geräten». An entry without any grade has not started (§3).
6. **One club metric.** The average is the only club metric. `Wertung-Spaeter.dc.html` and a metric option are not built.
7. **Sealed only, now.** Built on the sealed-field code already on `main`, not after M6. `contest.name`, `contest_entry.category` and `contest_score.value` are stored sealed only, never in plaintext, not even in an expand phase: no released client reads these tables, so nothing needs a plaintext copy. A club whose keys are not set up cannot store them (409 `key_epoch_stale` or `key_setup_required`); the Wettkämpfe page checks `GET /club/keys` and says so instead of showing the raw 409.

Settled with them:

- **Sealed-only fields in the registry and the reseal.** A `FieldSpec` in `apps/api/src/sealed.ts` gets an optional `plain`; leaving it out marks the field sealed only. The three specs go into `CORE` there (core tables, not the packet's `packets/getu/sealed.ts`): `{ field: "contest.name", from: "contest t", ct: "name_ct" }`, likewise `contest_entry.category` (`category_ct`) and `contest_score.value` (`value_ct`). In `crypto.ts` the reseal's `need` keeps only the old-epoch branch for such a field, `GET /club/reseal` gives `plain: null` (it comes only for rotation, which the client already handles: open with the old epoch, seal with the current one), and `PUT /club/reseal` skips the «ciphertext without its plaintext» 400 for it, since `need` already proves a stored ciphertext. `checkCt`, the token check and `pruneOldEpochs` stay as they are. Contest routes call `checkCt` for each required `Ct` themselves; `sealedBody` (a `Ct` beside its plaintext) is not for them. This is the shape every field takes at ADR 0020's R3, which then only deletes `plain` from the other specs. `ID_CONSTRAINTS` gains the three tables' primary keys for `id_taken`.
- **Value rules** (crypto spec §5): `contest|name` text; `contest_entry|category` a code of the preset's `categories`, checked before sealing, an unknown opened code shown as is; `contest_score|value` the grade as decimal digits of the integer in hundredths, `0` to `score.max`, no sign or leading zero, checked before sealing and after opening (a value that breaks it opens as an error). The map's value kind stays `text`, so the generic field code of the three clients is unchanged.
- **Ids.** Every create carries a client-chosen id (`id_taken` on a clash); a write that may replace a stored entry or grade sends the stored id, another id is 409 `list_stale` (core «Sealed fields»).
- **No audit area.** Contest writes are not in the audit log: grades change many times a contest, and the audit log records administration.

Rejected:

- A plaintext expand phase for the three columns: no reader needs it, and it would put a child's grades in plaintext for nothing.
- A separate registry for sealed-only fields: two lists for one rotation loop; an optional `plain` is one branch.
- A value kind `grade` in `fields-map.json`: every client's generic field code would need it; the contest code checks the rule where it parses the grade.
- A grade always replaced under a fresh id: simpler for the client, but it breaks the rule that an existing row keeps the id read.
