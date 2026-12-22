# Data inventory: every stored field today, its class and its fate

Date: 2026-12-12 · Source: getu migrations `001`–`045` · Classes: `meta`, `structure`, `club_words`, `personal`, `js` (crypto spec §3). "Fate" is what the v2 baseline (ADR 0001) does with it. Personal data of minors is marked **(M)**.

## Platform (global, no club_id)

| Table.column | Content | Class | Fate |
|---|---|---|---|
| account.email | login e-mail | meta | keep |
| account.username | legacy login | meta | drop (ADR 0008) |
| account.password_hash | scrypt | meta | replace by Argon2id verifier of `auth_key`. Password rule (ADR 0016): the server compares the password with the plaintext e-mail and names and refuses it if little remains. This name check is a pre-phase-4 shortcut: once names are sealed and the server no longer sees the password (ADR 0008 decision 2), the rule and its list move into the clients |
| *(new)* platform users read (`GET /platform/users`, v2) | per account: `email`, `platformAdmin`, login status (`login`), and per club `clubId`, `personId`, `clubName`, highest role. No name, no last login, no created-at (Noah, 2026-12-12). Platform admins only; every opening writes one `platform_audit` line `users.list` with actor and time, no content | meta | new; read of existing columns, no new storage |
| account.email_verified_at, last_login_at, login_locked, platform_admin, last_club_id, created_at | login state | meta | keep |
| login_session.* | hashed token, account, club, expiry, acting role (a lower role the session acts with, ADR 0022) | meta | keep |
| invite.* | hashed token, purpose, e-mail, expiry | meta | keep; add invite MAC fields (crypto spec §6.3) |
| login_attempt.login | tried login string (may be any text) | meta | keep 1 day, as today |
| club.slug, name, status, features, packets, created_at | club identity | meta | keep; `name` stays plaintext (needed for login and club list) — say so in the processing agreement |
| club.logo, logo_type | club logo | meta | keep (public-facing) |
| platform_setting.* | login rules, backup state, privacy URL; `minAndroidVersion`, `minIosVersion` (lowest app version the server answers, ADR 0002 decision 5) | meta | keep; the two version keys are new |
| platform_audit.text, actor | platform actions | meta | keep; must not contain member names (ADR 0012) |
| feedback_api_key.* | script keys | meta | keep |
| app_environment, schema_migration | technical | — | keep |
| *(new)* request_count_day (`038`) | `day`, `prefix` (`/api/v1`, `/api/v2`), `route` (matched pattern such as `GET /plan`, never a concrete path), `client` (`<platform>/<version>` from `X-Client`, or `unknown`), `count`; no person, club, session or address, so no row-level security (ADR 0014 decision 3) | meta | new; operation and capacity planning and the v1 retirement decision |
| account.pw_salt, pw_ops, pw_mem (`045`) | random 16-byte salt and Argon2id cost of the account's password; public to anyone who asks `prelogin` (2b), not a secret | meta | new; kept while the account exists |
| *(new)* account_key (`045`) | per account: `suite`, `x_pk`, `s_pk`, `sig` (public keys and their self-signature), `seal_amk` (account master key sealed under a key the server never holds), `created_at` | meta | new; deleted with the account (cascade) |
| *(new)* account_unlock (`045`) | per unlock method (`password`, `passkey`, `recovery`; `device` never reaches the server): `method_id` (passkey credential id, public), `wrapped` (ciphertext of the account master key), `created_at` | meta | new; deleted with the account (cascade); one row per method, replaced on change |
| *(new)* privacy_acceptance (`045`) | `account_id`, agreement `version`, `accepted_at`, `channel` (`web`, `android`, `ios`, `unknown`). No foreign key: after the account row is deleted the row holds an id no e-mail leads to (pseudonymous). The API role cannot update or delete it | meta | new; kept 3 years after account closure (proof of acceptance), then deleted by the owner-role job (to be written, M6 open point) |

## Club tables (row-level security)

| Table.column | Content | Class | Fate |
|---|---|---|---|
| person.first_name, person.last_name (`039`) | first and last name **(M)** for participants | personal | seal with `name` in phase 4 |
| person.name | derived display name (e.g. «Lea Z.»), set by a database trigger from the two columns above; not editable **(M)** | personal | seal; every screen still reads `name` |
| person.roles | roles | meta | keep (needed for authorisation) |
| person.section | Tu/Ti (gender section) **(M)** | personal | keep only while v1 is served (v2 responses omit it), then drop before phase 4 seals `person.name` (ADR 0001 decision 7) |
| person.account_id | link to login | meta | keep |
| participation (person_id, group_id), person.participant_archived | group membership by member id; archive flag | structure | keep; plaintext after phase 4 (ADR 0001 decision 4), listed in the threat model §7. The role `gymnast` is stored as `participant` |
| person.js_number | J+S person number **(M)** | js | seal + blind index |
| person.coach_function | Leiter/Hilfsleiter | js | seal (pay-relevant) |
| training.name, group.name, group.level, facility.name (v2 `Facility.name`; `groupIds` is structure), calendar_entry.label | club words | club_words | seal |
| training.pos, archived, packet | display, packet of the training | structure | keep |
| training.color | retired display key (`TrainingColor`: petrol, slate, plum); no client shows it, removed from the v2 contract (ADR 0017), still served in v1 | structure | drop with the v1 retirement migration |
| training_group.color (`041`) | colour of a group: a key (violet, olive, stone, wood) or `#rrggbb`, chosen by a head coach or admin; shown as a dot before the group name (ADR 0017). Not a club word: a fixed key or a hex value, no free text | structure | keep |
| training_time, session, group_session (times, dates, weekdays, status, edited, resources) | schedule | structure | keep |
| facility.resources | apparatus counts | structure | keep |
| packet_getu_group.rotation, per_session; group.coaches_needed | plan settings | structure | keep (GeTu packet settings) |
| regular_coach, coach_slot (person_id, origin, until_time) | who coaches when | structure | keep (linkable to coach e-mail, see threat model §7) |
| absence (person_id, date, kind) | coach availability | structure | keep (same caveat) |
| attendance_day.kind, duration_min, saved_by/at | day type | structure | kind moves to activity; keep |
| attendance_group (date, group, session_id, recorded_by/at, empty) | recorded or not; `empty` = no training / nobody there | structure | keep (server needs it for reminders) |
| attendance_group.skipped (`040`) | «nicht erfasst»: training took place, who was present not recorded; set only while the group has no attendance rows, cleared by `empty` | structure | keep (flag on date and group, like `empty`) |
| attendance (date, person_id, group_id, session_id) | **who was present (M)** | personal | replace by one sealed list of member ids per group activity |
| attendance_leader (date, group, session_id, person, function) | who led | personal / js | seal per group activity (pay and NDS need it client-side) |
| attendance_driver (date, person) | who drove | personal | seal |
| attendance_log.text, detail | change log with names | personal | structured ids only (ADR 0012) |
| audit_log.actor, text, detail | change log with names | personal | structured ids only (ADR 0012) |
| setting.* (club) | season start, pay rates, texts | js (pay rates) / structure | seal pay rates; keep the rest |
| js_course.name, nds_number, place | J+S course, its place (free text) | js | seal |
| js_course.date_from, date_to, archived; js_course_time | period, covered training times (training, weekday, start) | structure | keep |
| js_course_function.person_id, function | who leads in which course, and as what | js | seal per course |
| packet_getu_element* (title, criteria, pictogram png) | STV catalogue copy | club_words (licensed content) | keep per club in plaintext (see note) |
| packet_getu_element_hint.body | coach hints | club_words | seal |
| packet_getu_element_list.name, packet_getu_element_list_item.note | lists, notes | club_words | seal |
| packet_getu_element_list_assignee.person_id/group_id | who practises a list **(M)** | personal | seal |
| packet_getu_element_import.summary, file_sha256 | import record | structure | keep |
| packet_getu_element_abbreviation | search abbreviations | club_words | keep plaintext (generic terms) |
| mail_outbox.to_addr, subject, bodies | outgoing mail | meta / personal | bodies minimised and deleted after 7 days (ADR 0012) |
| feedback.text, page_title, client, screenshot | user feedback | personal | sealed to support key, opt-in screenshot (ADR 0012) |
| club_scope (`045`) | per club and key scope (1, 2, 3, 131): current `epoch`, `rotate` flag. No content | meta | new; deleted with the club |
| club_key_wrap (`045`) | per club, scope and epoch: `account_id` of the recipient (null: the club recovery key), `wrapped` (sealed box to the recipient's public key), `signer_account_id` (the club admin who signed; no foreign key, so the wrap stays verifiable), `sig`, `created_at` | meta | new; rows of a deleted recipient go with the account (cascade on `account_id`); deleted with the club. `signer_account_id` stays in other recipients' rows as a bare id |
| club_roster (`045`, the «roster log») | signed, hash-chained, append-only log of the club's membership: `seq`, `account_id`, `kind` (member added, role changed, member removed, key changed, recovery key), `roles`, `x_pk`, the signed `entry`, `sig`, `signer_account_id`. No foreign key to `account`; the API role has no update or delete. It names members by account id and role, never by name or e-mail | meta | new; **kept while the club exists, deleted with the club** (60 days after contract end, contract 11.2): the chain needs every entry. After an account is deleted its `account_id` in the log links to no e-mail or name any more |
| club_escrow (`045`) | only if the club opts in: `sealed_crk` (the club recovery key sealed to the platform escrow key), `signer_account_id`, `sig`, `created_at` | meta | new; deleted when the club switches escrow off (`DELETE /club/escrow`) and with the club. While it exists the platform can open the club's data with the escrow key; where the escrow private key is kept is an open point (not on the API host) |
| push_device.token, platform | device push token | meta | keep; add device public key |
| person_pref.* | notification settings | structure | keep |
| push_sent.* | send log | structure | keep 90 days |

**Note on the catalogue.** The STV element titles and pictograms are copyrighted by the STV and are not personal data. Keeping them in plaintext lets the server serve pictograms with caching. They stay per club, imported by the club (decision 12).

## New data the product adds (v2)

| Field | Class |
|---|---|
| member birth year or date **(M)** (for age band and J+S) | personal |
| member contact (e-mail, phone, parent contact) **(M)** | personal |
| js_recognition (sport, level, valid_to) | js |
| offer (sport, age band) and its name | structure / club_words |
| grant log | meta (signed, hash-chained); kept 2 years per entry (the roster log is in the club tables, `045`) |
| club_support_access_log (per request under a support grant: account id, time, grant, method, route pattern, object ids, query parameter names, status, row count; never content, headers or query values) | structure (hash-chained, append-only, club admins read it); kept 2 years per entry, then deleted by the owner-role job; part of the club export |
| club_log_anchor (club, log, seq, hash of last pruned entry) | meta |

## Not stored, by rule

AHV numbers, health data, photos of participants, payment card data, location tracking, analytics identifiers.
