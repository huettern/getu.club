# Review: fields on the server, implementation (ADR 0020, PR 7), 2026-12-22

Security agent, fresh session, against crypto spec draft 0.2 §5, §5.1, §6.4, §7, the contract as fixed in [the contract review](2026-12-22-fields-contract.md) and its checklist, and `docs/security/threat-model.md`. Scope: the uncommitted change: migrations `046_sealed_columns.sql` and `packets/getu/migrations/047_getu_sealed.sql`, `apps/api/src/sealed.ts`, `packets/getu/sealed.ts`, the route changes in `crypto`, `auth`, `people`, `gymnasts`, `rules`, `schedule`, `js`, `pay`, `attendance`, `elementLists`, `audit`, `features`, the Dockerfile, and the tests.

## Verdict

Changes needed: one major (a contract field not served), eight minor. No blocker: no key reaches the server, every `Ct` passes suite, scope and current-epoch checks, the two-admin gate holds for `people` and `js`, the null rule runs in the database, no new table, no `SECURITY DEFINER` function, and RLS is unchanged. Threat model §9 gets one residual risk (reseal plaintext of `js` fields to non-J+S admins).

## Findings

- `apps/api/src/js.ts:41`: major: `JsCoursePerson.courseFunctionId` and `courseFunctionCt` (api/v2/js.yaml:412-413, «always sent by the server») are not served. `js_course_function.function_ct` can be written but never read, and a client cannot learn the row id the `ad` names, so a write for an existing entry is always 409 `list_stale` or must leave the `Ct` out. Fix: select `id` and `b64u(function_ct)` in the `fn` CTE and put both on each member (null without an entry, v2 only). Test: PUT a function with `id` and `functionCt`, GET the course people, and get both back.
- `apps/api/src/crypto.ts:330`: minor: the reseal write accepts any row at its token, including one whose ciphertext is already of the current epoch. With an `xmin` guessed, up to 500 guesses per request, a club_admin can replace any sealed value, such as another coach's hint (author-only on its own route), with no audit row. Fix: add the `todo` condition to the first-pass `WHERE` (`ct IS NULL`, or `sealed_epoch(ct) < current`). Test: a row with a current-epoch `Ct` at its true token is skipped.
- `apps/api/src/crypto.ts:271`: minor: spec §6.4 deletes an old epoch's wraps «when a write leaves no ciphertext» of it. The code deletes them only in `PUT /club/reseal`, which needs at least one item. When plaintext writes null the last old-epoch ciphertexts, `GET /club/reseal` shows `remaining: 0`, no reseal runs, and the recovery wrap stays. `PUT /club/keys` then still hands that epoch to new members. Fix: move the prune loop (crypto.ts:336-341) into a function and call it in the older-epoch branch of `PUT /club/keys` before the recovery-wrap check (it holds the same exclusive lock). Test: null the last epoch-1 `Ct` by a plaintext PATCH, then an older-epoch wrap is 409 `key_epoch_stale` and the epoch's wraps are gone.
- `apps/api/src/pay.ts:117`: minor: `valueCt: ctProp` refuses `null`, but `PayRates` is one schema for request and response, and «a `Ct` sent as null counts as absent» (contract review). A client that sends back what it read gets 400. Fix: `{ ...ctProp, type: ["string", "null"] }`. Test: PUT with `valueCt: null` stores the plaintext and nulls the ciphertext.
- `apps/api/src/js.ts:296`: minor: the response of `PUT /js/people/{id}/number` has no `jsNumberCt` (api/v2/js.yaml:312; responses always write a `Ct`). Fix: return `b64u(js_number_ct)` from the updated row.
- `apps/api/src/sealed.ts:89`: minor: `_pkey` also matches composite primary keys. Two concurrent first `PUT /pay/rates` (pay.ts:129, formerly an upsert) or a racing `attendance_leader` insert give 409 `id_taken` for a clash that is not about an id. Fix: match only the id constraints (`<table>_pkey` of a table whose key is `id`, and `<table>_id_key`), or check `e.constraint` against a list per call. No crypto impact.
- `apps/api/src/auth.ts:375`: minor: a `PATCH /people/{id}` that sends a `Ct` and also removes a scope takes the `club_keys` lock shared (`checkCt`) and then exclusive (`dropLostScopes`, people.ts:62). Two such requests at once deadlock, and PostgreSQL aborts one with a 500. Fix: when `b.roles` is present, take the exclusive lock before `sealedPerson`.
- `apps/api/src/crypto.ts:293`: minor: the contract's «403 for a support session» holds only because no support session exists yet and acting sessions lower `roles`. Nothing in the code will refuse a future support session. Fix: a `shortcut:` comment at the route naming the support-session check that must come with ADR 0020's support grants, and a test that an admin acting as head_coach gets 403.
- `api/v2/crypto.yaml:280`: minor (contract): 500 items of up to 87 382 characters each exceed Fastify's 1 MiB body limit. Hint bodies (about 5.4 KiB as `Ct`) reach it at about 190 items. Fix: document 413 and «the client splits a batch by size», or set `bodyLimit` on this route.

## Checklist of the contract review, against the code

- Null rule on any plaintext change, J+S blind index included: done in the database (`seal_null_on_change` BEFORE UPDATE on every sealed table, AFTER triggers on `attendance` and the assignee table). The author asked whether re-sending the stored `Ct` unchanged with a changed plaintext keeps the old ciphertext. It does not: the trigger nulls when the plaintext changes and the sealed column does not, identical bytes included. Checked against the test database: `UPDATE p SET name = 'B', name_ct = <stored bytes>` leaves `name_ct` null. Only a write of different bytes keeps a ciphertext, and a writer holding the key could seal any value anyway (rollback is already in §9). The person trigger must run after `person_split_name` (name order); no test covers a v1 rename through `name` (see tests).
- `Ct` next to null or empty plaintext: 400 via `sealedBody`, with the trimmed and `clean`ed values (people, participants, courses). A `Ct` sent as null counts as absent, except `valueCt` (finding above) and `presentCt`, `functionCt` and `noteCt`, whose `Sealed` request schema does not allow null.
- `id_taken` for any club: global unique on every new id column, plain INSERTs, the same 409 in both cases (tested for facilities). RLS hides the detail, so matching on the constraint name is right; it also matches too much (finding above).
- Replace-all list items: deleted first, so an id of another list clashes (tested). Kept items lose `noteCt` unless sent again. That is the safe direction.
- 409 on every route with a `Ct`: `key_epoch_stale`, `key_setup_required`, `id_taken`, `list_stale` all reachable.
- Envelope bounds: 78 bytes to 64 KiB, canonical base64url, plus a database CHECK per column on suite and scope. The scopes in 046/047 match `fields-map.json` for all 20 fields (checked by script).
- Older-epoch wraps: member accounts entitled now, roster key equal to account key, never the recovery key, only while its wrap is stored, signer rule. The recovery-wrap signal can outlive the ciphertext (finding above).
- Reseal GET: club_admin with key; acting sessions get 403. No side effects, bodies not logged (`logReq` logs no bodies).
- `bidx`: required for `person.js_number` and refused elsewhere (reseal and person writes), unique per club and mapped to `js_number_taken`, never in a response (tested). Wraps of an emptied epoch deleted with the recovery key's (tested).
- `valueCt` integer Rappen: `fmt` in the registry gives `{"fahrt","hilfsleiter","leiter"}` integers. The client checks the rule.
- Two-admin gate: in `checkCt`, under the shared `club_keys` lock, for scopes 2 and 3, reseal included.
- Logs: `audit.fields()` drops `*Ct` and `*Bidx` keys. No audit or attendance-log detail carries bytes (tested for audit_log and attendance_log). A 500's logged pg error has no key detail under RLS.
- Registry: refuses to start unless `SPECS` and `fields-map.json` match one to one. The Dockerfile copies the map.
- RLS: no new table, the new columns inherit `FORCE ROW LEVEL SECURITY`, the trigger functions run as the caller, no `BYPASSRLS`.

## Tests that must be added

- Course fields: `POST`/`PATCH /js/courses` with `nameCt`, `ndsNumberCt`, `placeCt` (400 next to an empty `ndsNumber` or `place`, 400 without `id` on create, nulled by a plaintext PATCH); `PUT /js/courses/{id}/functions/{personId}` with `id` and `functionCt` (stored, `list_stale` for another id, 400 when the function equals the person's own), and the GET that serves them back.
- `leaderFunctions`: a kept leader with another `rowId` is `list_stale`, a new leader gets the client's `rowId` and its `functionCt`, a leader whose function is null is 400, `leaderFunctions` without `leaders` or with a person not in `leaders` or twice is 400, and a wrong scope is 400.
- Null rule through other paths: a v1 `PATCH /people` rename via `name` nulls `first_name_ct` and `last_name_ct` (trigger order); `PUT /js/people/{id}/number` without a `Ct` nulls `js_number_ct` and `js_number_bidx`; moving an attendance row to another group nulls `present_ct` on both; deleting a person nulls `present_ct` and `assignees_ct` of the lists they were in.
- Reseal: two fields of one row in one batch (`person.first_name` and `person.last_name`) are both written (the reason for the two passes); `person.js_number` without `bidx` is 400; a `people` item below two keyed admins is 409 `key_setup_required`; a current-epoch row at its true token is skipped (after the fix); an admin acting as head_coach gets 403 on both methods.
- Older epochs: after the recovery wrap of the epoch is gone, 409 `key_epoch_stale`; to an account not entitled now, or removed in the roster, 400.
- `PUT /pay/rates` with `valueCt: null` (after the fix).

## Test run

`pnpm stack:test-db && pnpm --filter @getu/api test`:

```
 ✓ test/sealed.test.ts (12 tests) 32510ms
 Test Files  44 passed (44)
      Tests  521 passed | 1 skipped (522)
exit 0
```

The skipped test is in `v1-golden.test.ts`, unrelated. Vector check, `pnpm test` in `crypto/` (the server now loads `fields-map.json`):

```
v1/primitives.json matches the generator
v1/keys.json matches the generator
v1/fields.json matches the generator
v1/fields-map.json matches the generator
```

No client platform changed; Android, iOS and web vectors were not run.

## Fix round, 2026-12-22

Verdict: pass. Every finding above is fixed; two new minors (below) may be fixed without another security round.

- `js.ts` course function: `courseFunctionId` and `courseFunctionCt` served from the `fn` CTE on every member (null without an entry, stripped in v1); a `Ct` names the stored row or a client id for a new one (409 `list_stale`, 400 without `id`). Tested. Fixed.
- `PUT /js/people/{id}/number` returns `jsNumberCt` (null for a caller without `js_coach`), never the `bidx`. Tested. Fixed.
- Reseal first pass: the `WHERE` carries `need(f)` with the epoch of the submitted `Ct` (current, by `checkCt`), so a current-epoch row is skipped even at its true token. Tested. Fixed.
- `pruneOldEpochs` runs in `PUT /club/keys` in its own transaction under the exclusive `club_keys` lock, before the main one. Ordering judged sound: no write can add a ciphertext of an epoch below the current one (`checkCt` and reseal accept the current epoch only), so «no ciphertext left of epoch e» is monotonic and cannot turn false between the two transactions, and a 409 of the main transaction no longer undoes the prune. The one gap: a rotation committed between the two leaves the just-retired epoch unpruned for this request; the next `PUT /club/keys` or reseal removes it, and such a key opens nothing. Accepted. Tested (older-epoch 204, recovery 400, stray 400, pruned to 409 with no wraps left). Fixed.
- `idTaken`: `ID_CONSTRAINTS` lists `<table>_pkey` for tables keyed by `id` and `<table>_id_key` for the added columns, checked against the database (`setting_pkey`, `attendance_group_pkey`, `attendance_leader_pkey`, `js_course_function_pkey`, `packet_getu_element_list_item_pkey` are composite and excluded; `ADD COLUMN ... UNIQUE` names `<table>_id_key`). Pay rates are an upsert on `(club_id, key)` again; the loser of two first writes drops its `Ct` (CASE on `id`). Fixed.
- `PATCH /people` with `roles` takes the exclusive `club_keys` lock before `sealedPerson`. Fixed as asked, but see the first new finding.
- `shortcut:` comment at both reseal routes; admin acting as head_coach gets 403 on GET and PUT (tested). Fixed.
- `PayRates.valueCt` nullable in the request schema and the contract (`NullableSealed`); `valueCt: null` stores the plaintext and no ciphertext (tested). Fixed.
- Reseal body: Fastify's 1 MiB limit, 413 `validation` only where the route sets `config.tooLarge` (other routes keep 400); contract documents 413 and splitting by size. Tested with a 1.2 MB body. Fixed.
- New, checked: `attendance_group_count` BEFORE INSERT sets `present_count` (structure) from the RLS-visible rows; `club_id` comes from the column default, which applies before BEFORE triggers. No crypto effect. Reseal maps a `person_club_js_number_bidx` clash to 409 `js_number_taken` and rolls the batch back (tested).

New findings:

- `apps/api/src/auth.ts:379`: minor: the exclusive `club_keys` lock is now taken before the `person_names` lock (`updatePerson`, people.ts:34), while `removePerson` (people.ts:85, 89; `DELETE /people/{id}`, platform unlink) takes `person_names` then `club_keys` exclusive. A role change and a removal of a keyed member at once deadlock with no `Ct` involved (reproduced with the two advisory locks: `deadlock detected`), and the 40P01 is a 500. The same inversion with the shared lock already exists in `POST /people` (auth.ts:353) and the participant create (gymnasts.ts:75): `checkCt` before the `INSERT`, whose statement trigger takes `person_names`. Fix: one order, `person_names` before `club_keys`: `await lockNames(c)` first in the transactions of `POST /people`, `PATCH /people/{id}` and `POST /participants` (it is re-entrant in `updatePerson`). Test: a `PATCH /people` with `roles` and a `DELETE /people` of a keyed member in parallel both finish without a 500.
- `api/v2/crypto.yaml:280`: minor (contract): `PUT /club/reseal` answers 409 `js_number_taken` for a `bidx` held by another person (crypto.ts:354), not named on the operation. Fix: one sentence: «a `bidx` another person of the club holds is 409 `js_number_taken`; nothing of the batch is written».

Test run, `pnpm stack:test-db && pnpm --filter @getu/api test`:

```
 ✓ test/sealed.test.ts (12 tests) 6877ms
 Test Files  45 passed (45)
      Tests  535 passed | 1 skipped (536)
exit 0
```

Vectors, `pnpm test` in `crypto/`: primitives, keys, fields, fields-map match the generator. No client platform changed.
