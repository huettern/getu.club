# ADR 0001: Object model (schema)

Status: proposed · Date: 2026-12-03, revised 2026-12-04 · Deciders: the maintainers (approve migrations) · Reviewed by: architect, privacy

## Context

getu's schema (29 migrations, `001` to `030`, no `011`) grew around one GeTu club and was then made multi-club in `014`/`017`. What we found:

**Worth keeping**

- Every club table has `club_id`, a default from `current_setting('app.club_id')`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, and one `club_isolation` policy (`014`, `020`, `023`, `025`). The request path connects as `getu_app` (`NOBYPASSRLS`, no ownership), and `server.ts` refuses to start in prod when that role bypasses RLS.
- Composite foreign keys `(club_id, x)` everywhere (`017`): a row cannot point at another club's row, even through a bug that forgets the scope.
- Global `account` (login) separate from per-club `person` (membership, roles): the right split for multi-club and for the key design.
- Archive flags instead of deletes on things with history (`training`, `training_group`, `hall`, `js_course`, gymnasts); attendance tables have no cascade deletes.
- `club.features` with dependencies enforced in a CHECK and mirrored in `features.ts`.
- The environment marker table (`app_environment`).

**GeTu in the core**

- `discipline` is global (no `club_id`, no RLS) and holds the six apparatus codes; `hall.resources` is a JSON map of those codes; `training_group.rotation` and `per_session` are GeTu plan settings; `group_session.disciplines` is GeTu.
- `person.roles` contains `gymnast`, `person.gymnast_group_id`, `person.gymnast_archived`; `person.section` is `Tu`/`Ti` (male/female gymnastics section).
- `element*` (STV catalogue ids as primary keys, `apparatus` CHECKs, `category` K1 to K7 and DH).
- `training.color` limited to `petrol`, `slate`, `plum` (brand colours in the schema).
- `attendance_day.duration_min` holds the BASPO duration list in a CHECK; `attendance_day.kind` is one of Training, Wettkampf, Trainingstag, Lagertag, per **club day**, not per activity or group.

**Missing for the product**

- No sport, packet, offer (Angebot), age band or season entity. J+S courses (`js_course`) have no sport and no age band.
- No coach recognition (J+S Anerkennung with expiry).
- No per-account record of the accepted privacy agreement version.
- No encryption columns, key tables or support grants.

**Personal data in plaintext with free text** (see `privacy/data-inventory.md`): `person.name`, `account.email`, `person.js_number`, attendance rows, `audit_log.text` and `actor`, `attendance_log.text`, `mail_outbox` bodies, `feedback.text` and `screenshot`, `element_hint.body`, `element_list_item.note`, `calendar_entry.label`, `club.logo`.

## Decision

The core is sport-neutral; everything GeTu moves into the GeTu packet ([ADR 0013](0013-sport-packets.md)). The move keeps every table that is already neutral under its current name: a rename costs a change to every query and buys nothing when the word is not a sport word. How the existing club gets there, release by release, is [ADR 0014](0014-core-packet-move.md).

1. **Migrations.** The move is a short run of numbered migrations on the existing chain (`031` to `035`), applied in one transaction, deployed on staging after each merge and proven on the fictional seed and by a drill on the production host (ADR 0014). This replaces the single move script: one script cannot be merged in parts, and staging must work after every merge. A fresh baseline (`v2/0001_baseline.sql`, a schema-only squash) is cut **once, after the encryption migrations of phase 4**, for new installations only; a database that has the last chain migration is marked as at the baseline. A CI test compares the schema of chain and baseline.
2. **Core and packet tables** (final names; data class per column as in decision 4):

| Today | After the move | Columns that change | Class |
|---|---|---|---|
| `club` | `club` | add `packets text[] NOT NULL DEFAULT '{getu}'`: packet ids switched on for the club, `CHECK (packets <@ '{getu}')` while v1 is served; `elements` and `lists` in `features` need `getu` in `packets` (CHECK) | `packets`: meta |
| `person` | `person` (kept: already neutral) | role value `gymnast` becomes `participant`; `gymnast_archived` becomes `participant_archived`; `gymnast_group_id` dropped (data to `participation`); `section` stays only while v1 is served, then dropped (decision 7) | `participant_archived`: structure; `section`: personal until dropped |
| `person.gymnast_group_id` | `participation (club_id, person_id, group_id)` | new table, primary key all three, composite keys to `person` and `training_group` with `ON DELETE CASCADE`, RLS and grants; one row per group a participant trains in, so a participant can be in a GeTu and a Unihockey group; the API allows one group per participant while v1 is served | `person_id`, `group_id`: structure, plaintext also after phase 4 (decision 4) |
| `training` | `training` | add `packet text NOT NULL DEFAULT 'getu'` (packet id; the default goes with v1); it decides the packet of the training's groups and sessions. `color` unchanged in this move | `packet`: structure |
| `training_group` | `training_group` (kept: `group` is an SQL keyword) | drop `rotation`, `per_session` and their CHECK (data to `packet_getu_group`) | none new |
| `training_time` | `training_time` | `hall_id` becomes `facility_id` | `facility_id`: structure |
| `hall` | `facility` | table and its indexes and constraints renamed; `resources jsonb` keyed by resource type codes of the club's packets, column default the GeTu manifest default (upper case) until the v1 contract step, then `'{}'` | `name`: club_words; `resources`, `archived`: structure |
| `session` | `session` (kept) | `hall_id` becomes `facility_id` | `facility_id`: structure |
| `group_session` | `group_session` (kept) | `disciplines` becomes `resources text[]`: ordered resource type codes the group uses; their meaning is the packet's plan logic | `resources`: structure |
| `calendar_entry` | `calendar_entry` | `hall_id` becomes `facility_id`; `kind` value `hall_closed` stays while v1 is served | `facility_id`: structure |
| `discipline` (global) | *(dropped)* | codes, order and names come from the packet manifest (`packets/getu/manifest.json`) | none |
| *(none)* | `packet_getu_group (club_id, group_id, rotation text[], per_session int)` | new; primary key `(club_id, group_id)`, composite key to `training_group` with `ON DELETE CASCADE`, RLS and grants, `CHECK (per_session BETWEEN 0 AND cardinality(rotation))`; one row per group; codes upper case (decision 9) | all structure |
| `element`, `element_pictogram`, `element_import`, `element_abbreviation`, `element_hint`, `element_list`, `element_list_item`, `element_list_assignee` | `packet_getu_element`, `packet_getu_element_pictogram`, `packet_getu_element_import`, `packet_getu_element_abbreviation`, `packet_getu_element_hint`, `packet_getu_element_list`, `packet_getu_element_list_item`, `packet_getu_element_list_assignee` | tables (and their indexes) renamed, columns unchanged; `apparatus` values and their CHECKs upper case (decision 9) | unchanged, as in `privacy/data-inventory.md` |
| `coach_slot`, `regular_coach`, `absence`, `attendance*`, `js_course*`, `audit_log`, `setting`, push and auth tables | unchanged | none in this move | — |

Every table that is new or renamed keeps the club pattern: `club_id` with the request-scope default, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `club_isolation` policy, composite keys and explicit grants to `getu_app`.

3. **Packet namespace: table prefix `packet_<id>_`** in the one application schema. Tests isolate each file in its own Postgres schema through `search_path` (`apps/api/test/helpers.ts`), and the runner, RLS loops and grants all work on `current_schema()`; a Postgres schema per packet would break both. Rule: no core table, key or migration refers to a packet table (one exception: the precondition guard at the start of `032`, ADR 0014); packet tables refer to core ids.
4. **Data class per column.** Every column carries one class in a comment and in `docs/privacy/data-inventory.md`: `meta` (platform metadata, plaintext), `structure` (pseudonymous ids, dates, times, codes, plaintext), `club_words` (encrypted, scope `club`), `personal` (encrypted, scope `people`), `js` (encrypted, scope `js`). The class is a `COMMENT ON COLUMN … IS 'class: <class>'`; a test after `migrate()` fails for any column without one, except an allowlist of the columns as they were at `030`, so new and renamed tables and columns must carry one (ADR 0014, pull request 0). Every column the move adds is `meta` or `structure`; renamed columns keep their class (`facility.name` is `club_words`; the `packet_getu_element*` tables hold `club_words` and `personal`); phase 4 adds `_ct` columns on the final names. `participation` stays plaintext `structure` after phase 4, on the condition that all J+S data is encrypted: without J+S numbers and courses next to it, group membership by member id reveals only pseudonymous structure; the threat model lists it as metadata. Every column the move adds or renames is `meta` or `structure`, so phase 4 only replaces `club_words`, `personal` and `js` columns by their `_ct` twins and moves nothing else.
5. **Encrypted columns** are `bytea` holding the envelope of the crypto spec §5, named `<field>_ct`. No plaintext twin survives the migration.
6. **Keep RLS as a second wall**, not the only one: keep `FORCE RLS`, composite keys and `NOBYPASSRLS`, and add the missing revokes (ADR 0003).
7. **`person.section` (`Tu`/`Ti`) is dropped** when v1 is retired (v1 still returns it; no client shows it). It is personal data of minors, kept only for v1 compatibility, and must be dropped before phase 4 seals `person.name`: there is no `section_ct`. No Tu/Ti split replaces it, neither on a person nor on a group (maintainers, 4 Dec). (Gender is not needed for J+S export; the NDS file has no such column.)
8. **Participant logins: v1 behaviour unchanged.** v1 creates a login for a person whose only role is `gymnast` today (`POST /people` with roles `[gymnast]` and an e-mail, `apps/api/src/auth.ts`; `PATCH` likewise), so the move adds no CHECK against it. Decision 5 (no participant logins) is enforced with v2.
9. **GeTu resource codes are upper case**: `BA`, `RE`, `BO`, `SSB`, `SR`, `SP`. The move stores them upper case: each migration that touches a column holding codes converts it (`packet_getu_group.rotation`, `group_session.resources`, the keys of `facility.resources`, `apparatus` in `packet_getu_element` and `packet_getu_element_list`). v1 keeps its frozen spelling (`Ba`, `Re`, `Bo`, `SSB`, `SR`, `Sp`) through one lookup at the v1 edge, which goes with v1. Converting only at v2 was rejected: storage and the manifest would differ in case until then, so the server would map internally as well as at the edge.

Not in this move, each with the work that needs it: activity type per session (`session.kind`, replacing `attendance_day.kind`, before a club runs two packets on one day), `js_course.age_band` and `js_recognition` (J+S module), `privacy_acceptance` and `account_key` (ADR 0008, phase 4), `training.color` as an open token (v2 contract).

## Consequences

- Plan generation keeps working on ids, codes and times. The rotation and the clash rule move into the packet's pure plan function; the core diff calls it (ADR 0013).
- The v1 wire stays byte-for-byte the same for the GeTu club: `/disciplines` reads the manifest, `/gymnasts` reads `participation`, `rotation` and `perSession` come from `packet_getu_group`.
- Dropping `section` is a visible change only in data; no client shows it.

## Alternatives considered

- Keep the getu schema and add sport columns: leaves `discipline` and `gymnast` in every query and blocks a second packet. Rejected.
- One generic EAV table for packet data: flexible, unindexable and untyped. Rejected.
- `training_group.packet_settings jsonb` instead of `packet_getu_group`: loses the CHECK and the types for one join saved. Rejected.
- A Postgres schema per packet: breaks the per-test-file schema isolation and every `current_schema()` loop. Rejected.
- `club_packet (club_id, packet_id, version, settings)`: no packet has per-club settings, and packet migrations are global, so a version per club means nothing; `club.packets` mirrors `club.features`. Rejected until a packet needs club settings.
- An `offer` entity (sport, age band, J+S course): `training.packet` and the J+S course with its groups already say it. Rejected until an offer needs data of its own.
- Renaming `person` to `member`, `session`/`group_session` to `activity`/`group_activity`, `training_time` to `schedule_rule`: neutral already, every query would change for no behaviour. Rejected.
- `participation` with `from`/`to` dates: attendance rows already record the group of each date. Rejected.
