# ADR 0019: Contests and Jahresrangliste

Status: accepted (2026-12-21) · Date: 2026-12-20 · Deciders: the maintainers · Reviewed by: architect (privacy, security, reliability to follow on the contract and the migration)

## Context

- Noah's feature backlog has two option packets:
    - **Contest Mode**: a head coach creates a contest that can be live, adds gymnasts, and grades are entered during the contest; club members watch a live club-internal ranking. GeTu: one to six disciplines out of Ba, Re, Bo, SR, Sp, SSB per contest, grades 0 to 10, higher is better, the sum counts. A preset per sport makes it easy to set up.
    - **Jahresrangliste**: the archive of all contests, also for contests entered afterwards or long past; each gymnast sees when they scored what, personal best, season best, and the ranking of the club, whole or per category.
- Post-v1: «Road to v1» in the internal `docs/TODO.md` (M2 to M7) does not name it. It is built after M6 (encryption) unless Noah pulls it in; section «Built before M6» says what changes then.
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
| `live` | head coach | refresh every 15 s while the contest screen is open and in front | no |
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

- **Contest ranking**, per category or across all: total descending; equal totals share a rank (1, 1, 3); entries without any grade are listed after the ranked ones, without a rank.
- **Jahresrangliste** for a season (from `GET /settings/season`): the closed contests whose date lies in it. Per category, each gymnast's best total of the season ranks them (decision for Noah 3). Each row shows the gymnast, the best total, which contest, and how many contests.
- **Gymnast view**: every closed contest of one gymnast, newest first, with the grades per discipline and the total; per category, the personal best (all seasons) and the season best, both for the total and for each discipline.
- One pure function per view in each client, with shared cases in `packets/getu/golden/contest.json` (input rows and preset in, expected ranks and bests out) that the web, Android and iOS tests all load, as the parity rule asks for `routineCheck`.

### 4. Roles

| Action | Who |
|---|---|
| Read contests, rankings, Jahresrangliste | every member (`coach` and up) |
| Create, change, delete a contest; set its gymnasts and their categories | `head_coach` and up |
| Enter or clear a grade | `head_coach` and up; plain coaches only after decision for Noah 2 |
| Gymnasts enter or watch their own grades | not possible: participants have no login (ADR 0001 decision 8). Needs participant logins, which are not in v1. |

### 5. Data and data classes

Three core tables, not packet tables: the contest itself is the same for every sport; only the preset differs. Each has `club_id`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `club_isolation` policy, explicit `GRANT` to `getu_app`, composite foreign keys with `ON DELETE CASCADE`, and `COMMENT ON COLUMN … IS 'class: …'` on every column.

| Column | Class | After M6 |
|---|---|---|
| `contest.id`, `packet`, `date`, `disciplines` (text[]), `status`, `updated_at` | structure | plaintext |
| `contest.name` (e.g. «Kantonaler GeTu-Wettkampf») | club_words | sealed, scope `club` |
| `contest_entry.id`, `contest_id`, `person_id` | structure | plaintext |
| `contest_entry.category` | personal | sealed, scope `people` |
| `contest_score.id`, `entry_id`, `discipline`, `updated_at` | structure | plaintext |
| `contest_score.value` | personal | sealed, scope `people` |

- Unique: `(contest_id, person_id)` on entries, `(entry_id, discipline)` on scores. `person_id` must be a person with role `participant` (checked on write).
- Deleting a person deletes their entries and grades (cascade); archiving a participant keeps them.
- Every write to an entry or a grade sets `contest.updated_at` in the same transaction; it is the contest's `ETag`.
- **What the server sees** (adds to the metadata list in `docs/security/threat-model.md` §7): that a contest exists, its date, state and discipline codes; which participants started in it; which disciplines of each have a grade; when and by which account each write happened. **It cannot see**: the contest's name, the category, the grades, the totals and ranks.
- **What the server checks**: the state, discipline codes against the packet and the contest, the participant role, the roles of §4. After M6 it cannot check the grade's range or the category against the preset; clients check both before sealing. A member who stores a grade out of range spoils a club-internal ranking only; accepted (crypto spec §1: a member is trusted with what they can read).
- Sealed fields use the field envelope (crypto spec §5) with fixed names `contest|name`, `contest_entry|category`, `contest_score|value`, added to the §5 table with the first sealed column. How a client learns the row id for the envelope's `ad` on a create follows what M6.1 decides for every create with a sealed field (creating a person has the same problem); if that is client-chosen ids, the `PUT` bodies below carry an `id`.

### 6. Live without a push channel

«Live» is refresh: the open contest screen asks `GET /contests/{id}` with `If-None-Match` every 15 s while the contest is `live` and the screen is in front; an unchanged contest answers 304 with no body (the element catalogue's pattern). Pull to refresh everywhere. No push, no websocket: a club watches a few dozen gymnasts, and 15 s is soon enough for a ranking.

### 7. Contract sketch (v2, `api/v2/core.yaml`; not yet edited)

`Feature` gains `contests`. All routes need the feature on (403 `feature_off`) and go into `FEATURE_OF_V2`.

| Operation | Who | Body → result |
|---|---|---|
| `GET /contests?from=&to=` | coach | → `Contest[]` with entries and grades, date order; default the current season; at most 400 days |
| `GET /contests?personId=` | coach | → every contest that person started in, only their entry; for the gymnast view (all seasons). With `from`/`to` too: 400 `validation` |
| `GET /contests/{id}` | coach | → `Contest`; `ETag`, 304 on `If-None-Match` |
| `POST /contests` | head_coach | `{ name, date, disciplines, status? }` → 201 `Contest` (`status` default `planned`) |
| `PATCH /contests/{id}` | head_coach | any of `{ name, date, disciplines, status }` → `Contest`; removing a discipline deletes its grades (the web asks first) |
| `DELETE /contests/{id}` | head_coach | → 204 |
| `PUT /contests/{id}/entries` | head_coach | `[{ personId, category }]` replaces the list; kept persons keep their row and grades, removed ones lose them → `Contest` |
| `PUT /contests/{id}/entries/{personId}/scores/{discipline}` | head_coach | `{ value }` → `ContestScore`; 404 when the person has no entry, 400 `validation` when the discipline is not the contest's |
| `DELETE /contests/{id}/entries/{personId}/scores/{discipline}` | head_coach | → 204 |

```yaml
Contest:
  required: [id, packet, name, date, disciplines, status, entries, updatedAt]
  properties:
    id: { type: string, format: uuid, x-data-class: structure }
    packet: { type: string, x-data-class: structure }
    name: { $ref: '#/components/schemas/Sealed', x-data-class: club_words }   # plain string before M6
    date: { type: string, format: date, x-data-class: structure }
    disciplines: { type: array, items: { type: string }, x-data-class: structure }   # packet resource codes
    status: { type: string, x-extensible-enum: [planned, live, closed], x-data-class: structure }
    entries: { type: array, items: { $ref: '#/components/schemas/ContestEntry' } }
    updatedAt: { type: string, format: date-time, x-data-class: structure }
ContestEntry:
  required: [personId, category, scores]
  properties:
    personId: { type: string, format: uuid, x-data-class: structure }
    category: { $ref: '#/components/schemas/Sealed', x-data-class: personal }  # plain string before M6
    scores: { type: array, items: { $ref: '#/components/schemas/ContestScore' } }
ContestScore:
  required: [discipline, value, updatedAt]
  properties:
    discipline: { type: string, x-data-class: structure }
    value: { $ref: '#/components/schemas/Sealed', x-data-class: personal }     # integer before M6
    updatedAt: { type: string, format: date-time, x-data-class: structure }
```

- `Sealed` and `x-data-class` as in ADR 0002 decision 4; `Sealed` arrives with M6's `crypto` module.
- Names of gymnasts come from `GET /participants`, which the client already has and decrypts; a contest carries ids only.
- No `oneOf`, `not` or enum; nothing nullable. A cleared grade is a deleted row, not a null.
- Problem codes: none new (`forbidden`, `not_found`, `validation`, `feature_off`); `contest_not_live` (409) only if decision 2 lets coaches write while live.

### 8. Clients

- **Web**: a «Wettkämpfe» page (list by season, create, gymnasts and categories, grade grid per discipline, live ranking with a category filter), «Jahresrangliste» (season and category picker), and a contest tab on a gymnast's page. The grade grid is keyboard first: one row per gymnast, one column per discipline, Enter moves down.
- **Android and iOS**: the contest list, the live ranking and grade entry, because grades are entered at the venue on a phone (decision for Noah 4). Creating contests and setting gymnasts stay on the web (ADR 0014 decision 11: native apps carry daily tasks).

### 9. Migration and releases

Expand only: three new tables and the `club.features` CHECK widened by `contests`; no data moves, nothing to contract.

| Step | Ships in | What old apps see |
|---|---|---|
| Expand: migration `NNN_contests.sql` (next free number when built), API routes, contract | one server release | v2 apps without the screens ignore the new feature value (`Feature` is open, `x-extensible-enum`). v1 is retired by then (M5). Feature off for every club until a club admin turns it on. |
| Web, then Android and iOS | the next web deploy and store releases | apps without the screens show nothing |

**Built before M6** (if Noah pulls it in): the three personal or club_words columns start as plaintext (`name text`, `category text`, `value int`) with their class comments and join M6.1's list of `_ct` columns; until then the server also checks the grade range and the category against the preset. If v1 is still served, its edge drops `contests` from `Me.features`, because v1's `Feature` is a closed enum and released Android builds crash on an unknown value (ADR 0014 decision 4).

## Pull requests (after Noah's decisions; each with `privacy`, the migration with `security` and `reliability`, UI text with `swiss`)

1. **Contract and preset** (architect). Owns `api/v2/core.yaml`, `api/v2/openapi.yaml` (bundle), `packets/getu/manifest.json` (`contest` key) and its manifest test, `packets/getu/golden/contest.json`. Check: `npx --yes @redocly/cli@1 lint`, the subset lint, the bundle-stale check, `pnpm test`.
2. **API** (coder-api, Sonnet). Owns `apps/api/migrations/NNN_contests.sql`, new `apps/api/src/contests.ts`, `apps/api/src/features.ts` (`FEATURES`, `FEATURE_OF_V2`), the `club.features` CHECK, their tests (roles of §4, `feature_off`, 304 on an unchanged contest, cascade on entry removal, discipline and participant checks). `privacy` adds the rows to `docs/privacy/data-inventory.md` and the metadata line to `docs/security/threat-model.md` §7. Check: `pnpm stack:test-db && pnpm test`, `pnpm build`.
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
6. **Pull in before v1?** Recommended: no, build after M6, so the grades are sealed from the first row.
