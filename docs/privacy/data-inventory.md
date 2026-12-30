# Data inventory: every stored field today, its class and its fate

Date: 2026-12-28 · Source: getu migrations `001`–`055` (`054` and `055`: ADR 0026 and 0027), plus the on-device storage of the phone key work (section «On the device») · Classes: `meta`, `structure`, `club_words`, `personal`, `js` (crypto spec §3). "Fate" is what the v2 baseline (ADR 0001) does with it. Personal data of minors is marked **(M)**.

## Platform (global, no club_id)

| Table.column | Content | Class | Fate |
|---|---|---|---|
| account.email | login e-mail | meta | keep |
| *(new)* `Me.accountId` (API v2, `GET /me`, `POST /auth/session`, `POST /auth/invites/{token}`) | the account's own id (`account.id`), in the response to that account's session only; no column of its own | meta | new API field, no new storage; v1 unchanged |
| *(new)* API-only ids and copies (v2 `core.yaml`, 2026-12-23) | `PlanPreview.skipped[].calendarEntryId`, `trainingId`, `Clash.groups[].trainingId`, `groupId`, `PlanItem.trainingId`, `groups[].groupId`, `CoachName.personId` (structure: ids beside the names they replace); `AttendanceDay.groups[].courseFunctions` (`personId`, `rowId` structure; `function`, `functionCt` personal): the J+S course functions of the course covering an attendance entry, now readable by its coaches, so a coach's client can copy a leader's function sealed (ADR 0020 decision for Noah 1 (b)) | as listed | new API fields, no new storage; the copied names are removed by the contract release |
| *(new, R1, not yet in force)* `LoginInput.authKey` (`api/v2/crypto.yaml`) | `auth_key` derived on the client from the password and the account's salt (crypto spec §4.2), sent with `login` in place of the password. A password-equivalent credential: it must never be stored (the server keeps only an Argon2id verifier, replacing `account.password_hash`) or logged | meta (credential; the contract marks it `meta`, see open questions) | new at R1 |
| account.username | legacy login | meta | drop (ADR 0008) |
| account.password_hash | scrypt | meta | replace by Argon2id verifier of `auth_key`. Password rule (ADR 0016): the server compares the password with the plaintext e-mail and names and refuses it if little remains. This name check is a pre-phase-4 shortcut: once names are sealed and the server no longer sees the password (ADR 0008 decision 2), the rule and its list move into the clients |
| *(new)* platform users read (`GET /platform/users`, v2) | per account: `email`, `platformAdmin`, login status (`login`), and per club `clubId`, `personId`, `clubName`, highest role. No name, no last login, no created-at (Noah, 2026-12-12). Platform admins only; every opening writes one `platform_audit` line `users.list` with actor and time, no content | meta | new; read of existing columns, no new storage |
| account.email_verified_at, last_login_at, login_locked, platform_admin, last_club_id, created_at | login state | meta | keep |
| login_session.* | hashed token, account, club, expiry, acting role (a role the session acts with, ADR 0022); `acting_person_id`, `acting_until` (`052`): the person of the club a club admin's session acts as, and until when, at most 12 hours (ADR 0025); `support_grant_id` (`049`): the support grant a platform admin's session is bound to (ADR 0024) | meta | keep; the binding is cleared when the grant ends, the acting values when acting ends, the club changes or the session is deleted |
| invite.* | hashed token, purpose, e-mail, expiry; `by_club` (`056`): the link was shown to a club admin; a mailed invite has a second row for the link only the mailbox gets | meta | keep; add invite MAC fields (crypto spec §6.3) |
| login_attempt.login | tried login string (may be any text); from R1 the e-mail only (`LoginInput.login`) | meta | keep 1 day, as today |
| club.slug, name, status, features, packets, created_at | club identity | meta | keep; `name` stays plaintext (needed for login and club list) — say so in the processing agreement |
| club.logo, logo_type | club logo | meta | keep (public-facing) |
| platform_setting.* | login rules, backup state, privacy URL; `minAndroidVersion`, `minIosVersion` (lowest app version the server answers, ADR 0002 decision 5) | meta | keep; the two version keys are new |
| platform_audit.text, actor | platform actions | meta | deleted after 3 years; e-mail addresses and club names, never a person's name (ADR 0012); the address of a deleted account becomes «Gelöschtes Konto» (trigger, `055`) |
| feedback_api_key.* | script keys | meta | keep |
| app_environment, schema_migration | technical | — | keep |
| *(new)* registration (`054`: `token_hash`, `email`, `created_at`) | one row per registration mail, for known addresses too (ADR 0026) | meta | new; counts 24 hours, then deleted hourly (at most one hour longer); all rows of an address go when its registration completes or its account is deleted |
| *(new)* club.terms_version, terms_accepted_at, terms_accepted_by (`054`) | version of the processing agreement and club terms, time, accepting account id (no foreign key); empty for clubs a platform admin created | meta | new; kept with the club |
| *(new)* platform_setting `registrationEnabled`, `clubTermsVersion` | whether registration is open; version of the club contracts | meta | new; until changed |
| *(new)* platform_setting `androidTestGroupUrl`, `androidTestUrl`, `iosTestUrl` | links to the test versions of the phone apps, also answered by `GET /app-links` to any logged-in user | meta | new; until changed |
| *(new)* club.delete_after (`055`), API `PlatformClub.deleteAfter` | when a club deleted by its last admin is removed (ADR 0027) | meta | new; until the club is deleted or set active |
| *(new)* registration requests (not stored as such) | `email`, `PasswordVerifier`, `clubName`, `clubSlug`, both versions; the answer of `GET /auth/registrations/{token}` (address, expiry, password length, versions); `LoginPage.registrationEnabled` | meta | as the columns they fill |
| *(new)* registration request `firstName`, `lastName` | first club admin's name | personal | in clear in `person` until the first admin client seals them (as for every new club) |
| *(new)* `POST /account/deletion` `currentAuthKey`, `deleteClubs`; `Problem.clubs` (id, name) | the deletion request and its `last_admin` answer | meta | not stored. The deletion removes account, key and unlock rows, wraps, sessions, `login_attempt`, `registration` rows, `push_device`, `person_pref`, `push_sent`, `regular_coach`, and opens future slots; the person row (role `participant` or none) and past records stay with the club |
| *(new)* API acting (ADR 0025): `Me.actingRole`, `actingBy.id`, `ActingOptions.roles`; `actingBy.name`, `ActingPerson` names and their `Ct`; `ActingPerson.id`, `groupIds`; `audit_log.detail` and `attendance_log.detail` `actingPersonId`, `method`, `route`, `params` | admin acts as a role or a member | meta (first group), personal (names, not stored: copies of `person`), structure (ids and log detail) | log detail kept with the log row; recently chosen person ids on the device (`getu.recent.acting.<clubId>.<accountId>`, structure) until site or app data is cleared |
| *(new)* server logs (request and error log, not a table) | IP address, method, route pattern, status, ids, error class; never names, bodies or link tokens (ADR 0012) | meta | 14 days |
| *(new)* request_count_day (`038`) | `day`, `prefix` (`/api/v1`, `/api/v2`), `route` (matched pattern such as `GET /plan`, never a concrete path), `client` (`<platform>/<version>` from `X-Client`, or `unknown`), `count`; no person, club, session or address, so no row-level security (ADR 0014 decision 3) | meta | new; operation and capacity planning and the v1 retirement decision |
| account.pw_salt, pw_ops, pw_mem (`045`) | random 16-byte salt and Argon2id cost of the account's password; public to anyone who asks `prelogin` (2b), not a secret | meta | new; kept while the account exists |
| *(new)* account_key (`045`) | per account: `suite`, `x_pk`, `s_pk`, `sig` (public keys and their self-signature), `seal_amk` (account master key sealed under a key the server never holds), `created_at` | meta | new; deleted with the account (cascade) |
| *(new)* account_unlock (`045`) | per unlock method (`password`, `passkey`, `recovery`; `device` never reaches the server): `method_id` (passkey credential id, public), `wrapped` (ciphertext of the account master key), `created_at` | meta | new; deleted with the account (cascade); one row per method, replaced on change |
| *(new)* privacy_acceptance (`045`) | `account_id`, agreement `version`, `accepted_at`, `channel` (`web`, `android`, `ios`, `unknown`). No foreign key: after the account row is deleted the row holds an id no e-mail leads to (pseudonymous). The API role cannot update or delete it | meta | new; kept 3 years after account closure (proof of acceptance): `048` adds `closed_at`, set by a trigger when the account row is deleted (rows of accounts closed before `048` count their 3 years from the migration; a row inserted after its account was deleted is stamped by the purge job); the API process deletes rows more than 3 years past it hourly on the owner connection (`purgeClosedAcceptances`) |

## On the device (never sent to the server)

Written by the app on the person's own phone (and, for the epoch floor, by the web app in the browser). The platform does not read or store these; they are listed so the inventory shows every copy of a personal field. Neither the Android backup (`allowBackup="false"`) nor the Keychain items (`ThisDeviceOnly`) leave the device.

| Store and key | Content | Class | Fate |
|---|---|---|---|
| Android app prefs `getu`, `deviceAmk.<accountId>` | `amk` (account master key) wrapped under the AndroidKeyStore AES key (`KeystoreDeviceKey`, non-exportable); the account id in the key name is `meta` | personal (ciphertext) | new; removed by `lock(forget = true)` and when app data is cleared |
| iOS Keychain, service `device-unlock`, account `key` | random 32-byte wrap key, access control `userPresence`, `WhenPasscodeSetThisDeviceOnly` (key material) | personal (key material) | new; removed by `DeviceKey.clear()` (a failed save, or the forget path if it calls it; not checked). The Keychain survives an app deletion, so a reinstall finds it (see open questions) |
| iOS Keychain, service `device-unlock`, account `wrapped` | 16-byte account id, then `amk` wrapped under the wrap key (ciphertext; the id prefix is `meta`), `WhenUnlockedThisDeviceOnly` | personal (ciphertext) | new; as the `key` item |
| Android prefs `preloginSeen`; iOS UserDefaults `getu.preloginSeen` | one flag: this device has seen `prelogin` answer (no personal data) | meta | new; kept until app data is cleared |
| Android prefs `rosterHead.<clubId>`; iOS UserDefaults `getu.rosterHead.<clubId>` | `seq:hash` of the last club roster entry this device checked (a copy of the head of `club_roster`, `meta`) | meta | new; never removed by logout, so fork detection survives a new session; kept until app data is cleared |
| Android prefs `epochFloor.<clubId>.<scope>`; iOS UserDefaults `getu.epochFloor.<clubId>.<scope>`; web `localStorage` `getu.epochFloor.<clubId>` (JSON per scope) | the highest key epoch per scope 1 to 3 this device opened from a current admin (ADR 0023; copies of `club_scope.epoch`) | meta | new; never removed by logout; kept until app or site data is cleared |
| *(new)* web `localStorage` `getu.logHead.<clubId>.grant`, `getu.logHead.<clubId>.access` | `seq:hash` of the last grant log and access log entry this browser checked (ADR 0024; copies of the log heads) | meta | new; club admins only; kept until site data is cleared |

The club keys the person holds (`clubKeys`, Android; `KeyModel`, iOS) stay in memory only and are not written to disk.

## Club tables (row-level security)

| Table.column | Content | Class | Fate |
|---|---|---|---|
| person.first_name, person.last_name (`039`) | first and last name **(M)** for participants | personal | sealed in `first_name_ct`, `last_name_ct` (`046`, scope people); the plaintext columns stay until the contract release (R3), then are dropped |
| person.name | derived display name (e.g. «Lea Z.»), set by a database trigger from the two columns above; not editable **(M)** | personal | no `_ct` of its own: dropped at R3; clients derive the display name from the opened list (ADR 0020 decision 4); every screen still reads `name` until then |
| person.roles | roles | meta | keep (needed for authorisation) |
| person.section | Tu/Ti (gender section) **(M)** | personal | no `_ct`: kept only while v1 is served (v2 responses omit it), then dropped before R3 (ADR 0001 decision 7) |
| person.account_id | link to login | meta | keep |
| participation (person_id, group_id), person.participant_archived | group membership by member id; archive flag | structure | keep; plaintext after phase 4 (ADR 0001 decision 4), listed in the threat model §7. The role `gymnast` is stored as `participant` |
| person.js_number | J+S person number **(M)** | js | sealed in `js_number_ct` with blind index `js_number_bidx` (`046`); plaintext stays until R3 |
| person.coach_function | Leiter/Hilfsleiter | js | sealed in `coach_function_ct` (`046`), reclassified personal (ADR 0020 decision for Noah 1); plaintext stays until R3 |
| training.name, group.name, group.level, facility.name (v2 `Facility.name`; `groupIds` is structure), calendar_entry.label | club words | club_words | sealed in `training.name_ct`, `training_group.name_ct`, `level_ct`, `facility.name_ct`, `calendar_entry.label_ct` (`046`); plaintext stays until R3 |
| training.pos, archived, packet | display, packet of the training | structure | keep |
| training.color | retired display key (`TrainingColor`: petrol, slate, plum); no client shows it, removed from the v2 contract (ADR 0017), still served in v1 | structure | drop with the v1 retirement migration |
| training_group.color (`041`) | colour of a group: a key (violet, olive, stone, wood) or `#rrggbb`, chosen by a head coach or admin; shown as a dot before the group name (ADR 0017). Not a club word: a fixed key or a hex value, no free text | structure | keep |
| training_time, session, group_session (times, dates, weekdays, status, edited, resources) | schedule | structure | keep |
| facility.resources | apparatus counts | structure | keep |
| packet_getu_group.rotation, per_session; group.coaches_needed | plan settings | structure | keep (GeTu packet settings) |
| regular_coach (with `every_weeks`, `starts_on`, `ends_on`, `058`), coach_slot (person_id, origin, until_time) | who coaches when | structure | keep (linkable to coach e-mail, see threat model §7) |
| absence (person_id, date, kind) | coach availability | structure | keep (same caveat) |
| participant_absence (person_id, date, kind) (`058`) | a participant announced as absent or maybe absent on a date, by member id, no reason; a hint, never attendance (ADR 0029) **(M)** | structure | keep 90 days after the date; listed in the threat model §7 |
| calendar_entry_group (entry_id, group_id) (`058`) | groups a calendar entry is limited to | structure | keep |
| attendance_day.kind, duration_min, saved_by/at | day type | structure | kind moves to activity; keep |
| attendance_group (date, group, session_id, recorded_by/at, empty) | recorded or not; `empty` = no training / nobody there | structure | keep (server needs it for reminders) |
| attendance_group.skipped (`040`) | «nicht erfasst»: training took place, who was present not recorded; set only while the group has no attendance rows, cleared by `empty` | structure | keep (flag on date and group, like `empty`) |
| attendance (date, person_id, group_id, session_id) | **who was present (M)** | personal | sealed in `attendance_group.present_ct` (one list of member ids per group activity, `046`); the table stays until the contract release, then is dropped |
| attendance_leader (date, group, session_id, person, function) | who led | personal / js | `function` sealed in `attendance_leader.function_ct` (`046`, personal); `person` by member id stays plaintext, now structure (like the coach slot, ADR 0020 decision for Noah 1) |
| attendance_driver (date, person) | who drove | structure | by member id stays plaintext, reclassified personal → structure (ADR 0020 decision for Noah 1; `046`) |
| attendance_log.detail | attendance history: count, ids of leaders and drivers | structure | no names; `attendance_log.text` is always empty from `053` on (structure), dropped by the contract release (ADR 0012) |
| *(new)* API `AttendanceDay.log[].present`, `leaderIds`, `driverIds`, `actingPersonId`; `AuditEntry.detail` (v2) | as `attendance_group.present_count`, `attendance_leader.person_id`, `attendance_driver.person_id`, `audit_log.detail` | structure | new (ADR 0012) |
| audit_log.detail | change log: ids, codes, counts, dates, field names, acting role codes | structure | no names or amounts; `audit_log.actor` and `text` are always empty from `053` on (structure), dropped by the contract release (ADR 0012) |
| setting.* (club) | season start, pay rates, texts | js (pay rates) / structure | pay rates sealed in `value_ct` (`046`; only key `payRates` may carry it); the rest stays; plaintext `value` of pay rates stays until R3 |
| js_course.name, nds_number, place | J+S course, its place (free text) | js | sealed in `name_ct`, `nds_number_ct`, `place_ct` (`046`); plaintext stays until R3 |
| js_course.date_from, date_to, archived; js_course_time | period, covered training times (training, weekday, start) | structure | keep |
| js_course_function.person_id, function | who leads in which course, and as what | js | `function` sealed in `function_ct` (`046`, personal); `person_id` stays plaintext, reclassified js → structure (ADR 0020 decision for Noah 1) |
| packet_getu_element* (title, criteria, pictogram png) | STV catalogue copy | structure (licensed content; was club_words, reclassified in `047`) | keep per club in plaintext (see note) |
| packet_getu_element_hint.body | coach hints | club_words | sealed in `body_ct` (`047`); plaintext stays until R3 |
| packet_getu_element_list.name, packet_getu_element_list_item.note | lists, notes | club_words | sealed in `packet_getu_element_list.name_ct` and `packet_getu_element_list_item.note_ct` (`047`); plaintext stays until R3 |
| packet_getu_element_list_assignee.person_id/group_id | who practises a list **(M)** | personal | sealed in `packet_getu_element_list.assignees_ct` (`047`); the table stays until the contract release, then is dropped |
| packet_getu_element_import.summary, file_sha256 | import record | structure | keep |
| packet_getu_element_abbreviation | search abbreviations | structure (generic terms; was club_words, reclassified in `047`) | keep plaintext |
| mail_outbox.* | outgoing mail | meta | no names; a sent or failed row is deleted 7 days after its last attempt (ADR 0012); rows without a club (`054`: registration link, «already have a login», account deleted) hold the recipient address and follow the same rule |
| feedback.text, page_title, client, screenshot | user feedback | personal | deleted after 12 months; `text` and `screenshot` sealed to the platform feedback key in `text_sealed`, `screenshot_sealed` (`051`, ADR 0024 decision 5); opt-in screenshot; club admins no longer read them; plaintext columns dropped by the feedback contract migration |
| *(new)* feedback.text_sealed, screenshot_sealed (`051`) | the message and the opted-in screenshot as sealed boxes to the platform feedback key (ADR 0024); only the maintainers' feedback key opens them | personal | new; kept as long as the feedback row |
| *(new)* club_grant_log (`049`, the «grant log») | per club: hash-chained, append-only entries `grant` (signed grant: scopes, end time, the reason written for the platform team, the support public key; the granting admin's account id) and `end` (who ended it, or expiry); `seq`, `at`, `entry`, `hash`. No foreign key to `account`; the API role has no update or delete | meta | new; each entry kept 2 years from `at`, then deleted by the owner-role job (anchor kept); no export in v1; deleted with the club |
| *(new)* club_grant_wrap (`049`) | per grant and scope: the scope key of the current epoch sealed to the support key (`wrapped`), the admin's signature | meta | new; deleted when the grant ends or expires (at most 7 days) |
| *(new)* club_support_access_log (`049`) | one row per request under a support session: `grant_id`, the support person's `account_id` and name, time, method, route pattern, path ids, query parameter names, status, row count, `hash`; never bodies, content, query values or headers | structure (ids, times), meta (account and entry) | new; each entry kept 2 years from `at`, then deleted by the owner-role job (anchor kept); no export in v1; deleted with the club |
| *(new)* club_log_anchor (`049`) | per club and log (`grant`, `access`): `seq` and `hash` of the last pruned entry | meta | new; deleted with the club |
| club_scope (`045`) | per club and key scope (1, 2, 3, 131): current `epoch`, `rotate` flag. No content | meta | new; deleted with the club |
| club_key_wrap (`045`) | per club, scope and epoch: `account_id` of the recipient (null: the club recovery key), `wrapped` (sealed box to the recipient's public key), `signer_account_id` (the club admin who signed; no foreign key, so the wrap stays verifiable), `sig`, `created_at` | meta | new; rows of a deleted recipient go with the account (cascade on `account_id`); deleted with the club. `signer_account_id` stays in other recipients' rows as a bare id |
| club_roster (`045`, the «roster log») | signed, hash-chained, append-only log of the club's membership: `seq`, `account_id`, `kind` (member added, role changed, member removed, key changed, recovery key), `roles`, `x_pk`, the signed `entry`, `sig`, `signer_account_id`. No foreign key to `account`; the API role has no update or delete. It names members by account id and role, never by name or e-mail | meta | a `recovery_key` entry also carries `s_pk` (public signing key of the club recovery sheet, ADR 0028; its secret is never stored or sent), and an admin's `key_changed` entry may be signed with it (audit action `roster.sheet_release`, no detail); **kept while the club exists, deleted with the club** (60 days after contract end, contract 11.2): the chain needs every entry. After an account is deleted its `account_id` in the log links to no e-mail or name any more |
| club_escrow (`045`) | only if the club opts in: `sealed_crk` (the club recovery key sealed to the platform escrow key), `signer_account_id`, `sig`, `created_at` | meta | new; deleted when the club switches escrow off (`DELETE /club/escrow`) and with the club. While it exists the platform can open the club's data with the escrow key; where the escrow private key is kept is an open point (not on the API host) |
| *(new)* `_ct` columns, core (`046`) | sealed envelopes (crypto spec §5) of the plaintext columns above. club_words: `training.name_ct`, `training_group.name_ct`, `training_group.level_ct`, `facility.name_ct`, `calendar_entry.label_ct`. personal: `person.first_name_ct`, `last_name_ct`, `coach_function_ct`, `attendance_group.present_ct`, `attendance_leader.function_ct`, `js_course_function.function_ct`. js: `person.js_number_ct`, `js_course.name_ct`, `nds_number_ct`, `place_ct`, `setting.value_ct`. A CHECK holds the envelope scope (1 club, 2 people, 3 js); a trigger nulls a ciphertext when its plaintext changes alone | as listed | new; the server cannot read them. Plaintext columns dropped at R3 |
| *(new)* `_ct` columns, GeTu packet (`047`) | club_words: `packet_getu_element_hint.body_ct`, `packet_getu_element_list.name_ct`, `packet_getu_element_list_item.note_ct`. personal **(M)**: `packet_getu_element_list.assignees_ct` (sorted person and group ids a list is assigned to) | as listed | new; same scope CHECK and null-on-change trigger; assignee rows still read until the contract release |
| *(new)* person.js_number_bidx (`046`) | keyed hash (32 bytes, crypto spec §5.1) of the J+S number: lets the server keep the number unique per club without reading it; never decrypts; exists with `js_number_ct` only | structure | new; the platform sees equality of two numbers within one club, nothing else |
| *(new)* attendance_group.present_count (`046`) | number of people present per group activity (kept in step with the `attendance` rows by trigger until the contract release) | structure | new; keeps recorded, gap and `empty`/`skipped` rules on the server (threat model §7) |
| *(new)* row ids (`046`, `047`) | `attendance_group.id`, `attendance_leader.id`, `js_course_function.id`, `setting.id`, `packet_getu_element_list_item.id`: random uuid, unique across clubs, bound into the envelope (`ad`) so a ciphertext cannot be moved to another row | structure | new; clients choose them on create (409 `id_taken` when any club uses it) |
| *(new)* contest (`050`) | `id`, `club_id`, `packet`, `date`, `disciplines` (text[], codes of the packet's preset), `status` (`planned`, `live`, `closed`), `updated_at` (set by every write to the contest or its grades; the contest's ETag) | structure | new; deleted by a head coach (`DELETE /contests/{id}`, cascades to entries and grades) and with the club |
| *(new)* contest.name_ct (`050`) | contest name, sealed to the club key (club scope); **sealed only**: no plaintext column, now or later (ADR 0019 amendment 7) | club_words | new; as the contest row |
| *(new)* contest_entry (`050`) | `id`, `club_id`, `contest_id`, `person_id` (which participant is entered), `disciplines` (text[], the apparatus this person competes on; a non-empty subset of the contest's) | structure | new; deleted with the person (cascade), with the contest (cascade) or with the club; removing an entry deletes its grades |
| *(new)* contest_entry.category_ct (`050`) | the person's category code (the preset's `categories`), sealed to the people key; **sealed only** | personal | new; as the entry |
| *(new)* contest_score (`050`) | `id`, `club_id`, `entry_id`, `discipline`, `updated_at` (when the grade was last written) | structure | new; a cleared grade is a deleted row; deleted with its entry (cascade), with the person, the contest or the club |
| *(new)* contest_score.value_ct (`050`) | the grade as an integer in hundredths (0 to the preset's `max`, GeTu 1000), sealed to the people key; **sealed only** | personal | new; as the grade |
| push_device.token, platform, session_hash | device push token; `session_hash` (`057`): the hashed token of the login that registered it, the row goes with that login | meta | keep; add device public key |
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

## Not stored, by rule

AHV numbers, health data, photos of participants, payment card data, location tracking, analytics identifiers.
