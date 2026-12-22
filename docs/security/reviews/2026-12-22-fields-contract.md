# Review: contract of fields on the server (ADR 0020, PR 7), 2026-12-22

Security agent, fresh session, against crypto spec draft 0.2 §5, §5.1, §6.4, §7, §9, ADR 0020 decisions 4 to 6 and «Pull requests» item 7, and `docs/security/threat-model.md`. Scope: the uncommitted contract before coder-api implements it: `api/v2/core.yaml` («Sealed fields», every `Ct` property, `Problem`), `api/v2/js.yaml`, `api/v2/crypto.yaml` (`/club/reseal`, `NullableSealed`, `PUT /club/keys` older epochs), `api/v2/crypto-later.yaml`, `packets/getu/openapi.yaml`, ADR 0020 decision 1, «Data classes» and item 7.

## Verdict

Pass after the fixes below, which this review made in the contract and the spec. No blocker. Spec decisions: older-epoch wraps accepted with one amendment (§6.4); pay rates sealed as integer Rappen (§5); the plaintext fallback ends with the R3 client builds (§5). Three residual risks added to the threat model §9.

## Decisions

- §6.4 older epochs: accepted, amended. Wraps of an epoch below the current one go only to member accounts entitled now, with their roster key and under the §6.3 signer rule. They never go to the club recovery key, whose wrap is the server's signal that the epoch still holds ciphertext, or to the support key. When the reseal leaves no ciphertext of an epoch, the server deletes every wrap of it, the recovery key's included, in the same transaction. G3 is unchanged: an older epoch seals only values the reseal would give the same member under the current epoch.
- §5 pay rates: an object with exactly the keys `fahrt`, `hilfsleiter` and `leiter`, each a JSON integer in Rappen, from 0 to 10000000. This is RFC 8785 with integers only, so no float spelling differs between Kotlin, Swift and JS. Rejected: decimal strings (a second normalisation rule) and RFC 8785 doubles (shortest round-trip printing differs between the three platforms' standard libraries).
- §5 downgrade: until R3 a null envelope shows the plaintext, so the server can substitute values; client builds made for R3 show no plaintext property of a sealed field, even if a response carries one.

## Findings (all fixed in this review unless marked open)

- `api/v2/core.yaml:23`: major: the null rule covered only «a write» without its `Ct`. The plaintext also changes through the attendance move rule, imports, a deleted person leaving a list and other server computations, and those would leave a ciphertext that no longer matches its plaintext, which readers prefer. The J+S blind index was also not nulled. Fix: any change of a stored plaintext without its `Ct` in the same write nulls the ciphertext, and for the J+S number also `js_number_bidx`. Best enforced by one `BEFORE UPDATE` trigger per sealed column, plus one on `attendance` for `present_ct`.
- `api/v2/core.yaml:23`: minor: a `Ct` next to a null or empty plaintext (`ndsNumber`, `place`, `note`, `jsNumber`) was accepted, which stores a ciphertext for a cleared value. Fix: 400 `validation`; a `Ct` sent as null counts as absent (`PayRates` shares one schema for request and response).
- `api/v2/core.yaml:25`: minor: `id_taken` did not say what happens when a client id clashes with a row of another club; the ids are global primary keys. Fix: the same 409 for a clash in any club. The server never updates or moves a row it finds by a client id, so no upsert by id. Residual in threat model §9: a former member can test whether a row id they once read still exists.
- `packets/getu/openapi.yaml:636`: minor: in the replace-all list write, an item id could name an item of another list. Fix: 409 `id_taken`.
- `api/v2/core.yaml` and `api/v2/js.yaml`, 14 routes, and `packets/getu/openapi.yaml`, 3 routes: minor: routes that take a `Ct` answer 409 `key_epoch_stale`, `key_setup_required`, `id_taken` or `list_stale` but documented no 409, so generated clients would not reach the «reload keys and seal again» path. Fix: `'409': Conflict` added on every route whose request carries a `Ct`.
- `api/v2/crypto.yaml:354`: minor: `Sealed` and `NullableSealed` had no length bounds. Fix: `minLength: 104`, `maxLength: 87382` (78 bytes and 64 KiB in base64url).
- `api/v2/crypto.yaml:143`: minor: the older-epoch rule allowed the club recovery key as a recipient, and the uniqueness on `(club_id, scope, epoch, account_id)` would then refuse or replace the signal row. Fix: member accounts only.
- `api/v2/crypto.yaml:257`: minor: «never a support session» named no answer. A support session may make every `GET`, and this `GET` returns the plaintext of every scope, those outside the grant included. Fix: 403 `forbidden` stated.
- `api/v2/crypto.yaml:280`: minor: `bidx` was not required for `person.js_number` or refused elsewhere, and the wrap deletion did not say «every registered field» or «the recovery key's too». Fix: both stated.
- `api/v2/core.yaml:2179`: minor: `valueCt` named three values without a number form. Fix: integer Rappen with an example, as in spec §5.
- `docs/adr/0020-encryption-schema.md:715`: minor (open, for the architect before PR 8): the prefilled Leitung's source ciphertext must arrive with its field taken from the closed pair `js_course_function.function` and `person.coach_function` (both scope people) and its row id. The client builds the `ad` from its own map, opens, and seals again under `attendance_leader.function`. It never takes `table` or `column` from the response.

## Checked without finding

- Blind index: unique `(club_id, js_number_bidx)`, so no cross-club equality. Only `js_coach` writes it (the route rule of `jsNumber`). It is never in a response. Every holder of `bk_js` can open `jsNumberCt` anyway.
- `presentCount`: structure, already published in threat model §7. It is checked against the plaintext rows until R3.
- Copies without `Ct`: plaintext copies only, removed at R3; until then the server holds the plaintext anyway (threat model §9).
- Scope of every `Ct` matches spec §5 (`coachFunctionCt`, both `functionCt`, `presentCt`, `assigneesCt` people; `jsNumberCt`, course fields, `valueCt` js; the rest club). Every writer of a field holds its scope: club and people fields come from coach routes, js fields from js_coach and club_admin routes.
- Two-admin gate on every `personal` or `js` `Ct` and on reseal writes; the epoch is checked on every write, so the reseal cannot write an old epoch.
- Logs: reseal bodies are never logged. Audit and attendance log lines must not carry `Ct` or `jsNumberBidx` (checklist).

## Test run

Contract and docs only; no platform code changed. `pnpm api:bundle` (exit 0), `npx --yes @redocly/cli@1 lint api/v2/openapi.yaml` («valid», 22 warnings, all tag and info descriptions, none from this change), `node tools/contract-subset.mjs` («inside the generator subset»). Vector check, `pnpm test` in `crypto/`:

```
v1/primitives.json matches the generator
v1/keys.json matches the generator
v1/fields.json matches the generator
v1/fields-map.json matches the generator
```

`fields.json` has no pay-rates vector yet; PR 8 adds one (CHF 0.70, 41, 52.50).
