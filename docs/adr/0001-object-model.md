# ADR 0001: Object model (schema)

Status: proposed · Date: 2026-12-03 · Deciders: the maintainers (approve migrations) · Reviewed by: architect, privacy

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

1. **Fresh migration baseline** `v2/0001_baseline.sql` for the new platform. The existing club moves in place (decision 11) through a one-time, tested migration script from the getu schema at `030` to the baseline, not through 30 replayed migrations. Old migrations stay in the private getu archive.
2. **Core entities with sport-neutral names** (UI words come from the packet term catalogue):

| Today | New | Notes |
|---|---|---|
| `club` | `club` | plus `club_packet (club_id, packet_id, version, settings jsonb)`; a club may enable several packets |
| `account` | `account` | plus `privacy_acceptance (account_id, doc_version, accepted_at, channel)`; key material in `account_key` (crypto spec §4) |
| `person` | `member` | roles `club_admin`, `head_coach`, `coach`, `participant`; `js_coach` stays an extra capability flag, not a rank |
| `person` with role `gymnast` | `member` with role `participant` + `participation (member_id, group_id, from, to)` | history instead of one `gymnast_group_id`; archive by `to` |
| *(none)* | `offer` | sport (packet id), age band (`kids` 5–10, `youth` 10–20, `adult`), optional `js_course_id` |
| `training` | `training` | belongs to an offer; `color` becomes a free token key validated by the client theme |
| `training_group` | `group` | belongs to a training; `coaches_needed`, `level`; packet settings in `group_packet_settings jsonb` (today's rotation, per_session go there for GeTu) |
| `hall` | `facility` | `resources jsonb` keyed by the packet's resource types |
| `training_time` | `schedule_rule` | unchanged shape |
| `session`, `group_session` | `activity`, `group_activity` | add `activity_type` (training, competition, training_day, camp) **per activity**, replacing `attendance_day.kind` |
| `coach_slot`, `absence`, `regular_coach` | same | unchanged rules |
| `attendance*` | same, keyed by `group_activity` where possible | `attendance_day` keeps only per-day flags |
| `discipline` | packet data, not a table | GeTu packet ships its resource types; per-activity codes stay `text[]` |
| `element*` | `packet_getu.element*` | moved under a packet schema prefix; still per club (club-side import, decision 12) |
| `js_course` | `js_course` | add `sport` and `age_band` |
| *(none)* | `js_recognition (member_id, sport, level, valid_to)` | encrypted fields (crypto spec) |

3. **Packet tables live in a namespace per packet** (`packet_getu_*` tables or a Postgres schema per packet; choose in phase 3). The core never references packet tables; packets reference core ids.
4. **Data class per column.** Every column carries one class in a comment and in `docs/privacy/data-inventory.md`: `meta` (platform metadata, plaintext), `structure` (pseudonymous ids, dates, times, codes, plaintext), `club_words` (encrypted, scope `club`), `personal` (encrypted, scope `people`), `js` (encrypted, scope `js`). A CI check fails when a migration adds a column without a class comment.
5. **Encrypted columns** are `bytea` holding the envelope of the crypto spec §5, named `<field>_ct`. No plaintext twin survives the migration.
6. **Keep RLS as a second wall**, not the only one: keep `FORCE RLS`, composite keys and `NOBYPASSRLS`, and add the missing revokes (ADR 0003).
7. **`person.section` (`Tu`/`Ti`) is dropped** from the core. If a GeTu club needs the split, it becomes a group attribute in the GeTu packet settings, not a property of a person. (Gender is not needed for J+S export; the NDS file has no such column.)
8. **Participant logins stay out** (decision 5): `participant` members have no `account_id` in v1, and the schema rejects one until the feature exists.

## Consequences

- Phase 3 writes the baseline, the GeTu packet tables and the move script; golden-file tests run the move on an anonymised copy of production.
- Plan generation (`plan.ts`) keeps working on ids, codes and times. Its inputs change names, not shape.
- The NDS export needs per-activity types, which fixes the TODO that Wettkampf, Trainingstag and Lagertag are counted but not exported.
- Dropping `section` is a visible change for the existing club; check with the maintainers during the port whether the club uses it anywhere beyond the people list.

## Alternatives considered

- Keep the getu schema and add sport columns: cheaper now, but leaves GeTu concepts (`discipline`, `gymnast`) in every query and blocks a second packet. Rejected.
- One generic EAV table for packet data: flexible, unindexable and untyped. Rejected.
