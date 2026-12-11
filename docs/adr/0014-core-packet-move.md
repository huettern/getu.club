# ADR 0014: Moving to the core and packet model

Status: accepted 2026-12-06 · Date: 2026-12-04 · Deciders: the maintainers (approve migrations) · Reviewed by: architect, reliability, security, privacy

## Context

- Decision 11: the existing club moves in place to the new model; app ids, domain and staging stay. The coordinator deploys staging by hand with `tools/staging.sh` (internal repository) after a merge; staging must work after each one.
- The API and its migrations ship as one image; migrations run at start; there is one instance (ADR 0003, R3). No older server ever reads a newer schema. Before this move the runner (`apps/api/src/db.ts`) ran each pending file in its own transaction; decision 5 changed it to one transaction for the chain.
- Released Android builds crash on an enum value they do not know (the SSB case). No client sends a version header yet, so the server cannot tell builds apart, only `/api/v1` from anything newer. iOS has no released build until TestFlight exists.
- ADR 0001 decision 1 planned a fresh baseline plus one move script; ADR 0002 planned `/api/v2`, split per module, with a lint rule for the generator subset. Neither said when.
- Phase 4 (encryption) turns names and free text into ciphertext. After that the server holds no plaintext to answer a v1 client with.

## Decision

1. **Two steps, never mixed.** First the schema moves behind an unchanged v1 wire (step 2). Then v2 and the client ports follow on the settled schema (step 3). The database and the wire never move in the same pull request.

2. **Schema: each pull request carries its migrations and the API code that reads them**, deployed as one unit, so no old server meets the new schema. Each migration creates the new shape, copies the data and drops the old shape, as `014` and `017` did. Expand and contract across releases is kept for the one reader that outlives a release, the released apps: v1 is frozen, and what only v1 needs stays until the v1 contract step (decision 3).

3. **Releases and what old apps see.**

    | Step | Ships in | Schema | Wire | Released Android builds |
    |---|---|---|---|---|
    | Move, pull requests 0 to 5 | staging after each merge; **one production server release after pull request 5**, not one per pull request; that release applies `031` to `037`: `036` (T20 revoke) and `037` (`training.packet` CHECK) are follow-ups, shipped with it, not part of the pull requests | `031` to `035`, plus `036` and `037` in the production release | v1 unchanged | see no change |
    | v2 expand | the next server release | none | `/api/v2` beside v1; v2 clients send `X-Client: <platform>/<version>`; a request without it is served as client `unknown`; requests are counted in `request_count_day` (migration `038`, below) | see no change |
    | v2 migrate | store releases of the v2 apps | none | none | update at their own pace; old builds keep v1 |
    | v1 contract | the server release after the maintainer's retirement decision | one migration: drop `person.section`; rename the `calendar_entry.kind` value `hall_closed` to `facility_closed`; drop the `training.packet` default and its CHECK; set the `facility.resources` default to `'{}'`; relax the `club.packets` CHECK | every `/api/v1` route answers 426 `client_outdated`; the v1 code lookup and the one-group-per-participant rule go | get 426 `client_outdated` |

    **Request counting** (`038`, core, ships in the v2 expand release): `request_count_day(day date, prefix text, route text, client text, count bigint)`, primary key `(day, prefix, route, client)`, one upsert per request on both prefixes. `prefix` is `/api/v1` or `/api/v2`; `route` is the matched route pattern with method (`GET /plan`), never a concrete path with ids; `client` is `<platform>/<version>` or `unknown`. Requests without a session are counted as `unknown`; the client is stored as platform and numeric version only. Every column has data class `meta`; no person, club, session or address is stored, so the table has no row-level security. Released Android builds send no header and count as `unknown` under `/api/v1`.

    While v1 and v2 run side by side the database keeps `hall_closed`, and v2 maps it to `facility_closed` at its edge; a participant has at most one group (API rule, because v1 shows one).

    **v1 retirement is the maintainer's decision.** Before it, the coordinator reports v1 requests per day over the last 30 days, from the counting that ships with the v2 expand release. Preconditions: the v2 Android build shows an in-app update notice, and a test proves that a released Android build survives the 426 `client_outdated` answer. iOS is out of scope until TestFlight exists. v1 must be retired before the contract step of phase 4, because after it the server cannot produce v1's plaintext fields.

4. **No v1 enum gains a value during the move.** The API maps the role `participant` to `gymnast` and back at the v1 edge; resource codes are stored upper case (ADR 0001 decision 9) and reach v1 in its frozen spelling (`Ba`, `Re`, `Bo`, `SSB`, `SR`, `Sp`) through one lookup at the v1 edge, in both directions; `club.packets` is limited to `{getu}` by a CHECK while v1 is served, and `training.packet` to `getu` the same way (`037`), so no other packet's codes or sessions can reach a v1 client. The contract change of the move is the one sentence that v1 is frozen; an implementation pull request adds a description only where clients need one, and only for what it makes true.

5. **One transaction for the chain.** Pull request 2 changes the runner to apply all pending files in one transaction, in lexical order of file name across `apps/api/migrations/` and every `packets/*/migrations/`. A release that fails leaves the `030` schema intact; its rollback is redeploying the previous tag. The runner expects `packets/<id>/migrations/` for every id in the registry `apps/api/src/packets.ts` and refuses to start when one is missing; a test checks that the API image contains them. `032` starts with a precondition: `RAISE EXCEPTION` when `packet_getu_group` is missing or its row count differs from `training_group` (the one place a core migration names a packet table: a guard, not a key). From `031` on, the database owner in `DATABASE_URL` must be a superuser or have `BYPASSRLS`; otherwise the start fails with the row-level-security error and no data is lost.

6. **Data rules of the migrations.**
    - `031` writes one `packet_getu_group` row per `training_group`.
    - `032` raises when the `discipline` rows (code, name, order) differ from the manifest (the expected rows are written into the migration; a test compares them with `manifest.json`), instead of dropping them silently.
    - Upper-casing raises, naming the row, when two keys of one `hall.resources` collide or a key is not a GeTu code; arrays convert element by element.
    - `034` copies every non-null `gymnast_group_id`, whatever the person's roles, archived gymnasts included.
    - New CHECK and NOT NULL constraints, each proven by the production drill (decision 8): `club.packets` NOT NULL and its two CHECKs; `training.packet` NOT NULL with `DEFAULT 'getu'` while v1 is served (tests and seed insert trainings directly); `packet_getu_group.rotation` and `per_session` NOT NULL and the `per_session` CHECK; the `participation` key columns; the upper-case `apparatus` CHECKs of `packet_getu_element` and `packet_getu_element_list`.
    - New tables (`packet_getu_group`, `participation`): composite keys with `ON DELETE CASCADE` as in `017`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `club_isolation` policy, explicit `GRANT` to `getu_app`.
    - `facility.resources` keeps the manifest's default (upper case) as its column default until the v1 contract step, so direct inserts in seed and tests keep their meaning.

7. **Golden proof that v1 did not change.** Pull request 1 records v1 answers on the seeded fixture club as golden JSON; every later pull request of the move leaves them equal, and existing route tests keep their expected values (imports excepted).
    - The test never reads today's date: requests use fixed dates (`/plan` and `/calendar` with `from=2026-09-14&to=2026-10-31`, `/attendance?date=2026-09-14`; the test first asserts the fixture has sessions there).
    - Normalised in the test: ids (each UUID replaced by its first-seen index; the seed stays random), `createdAt`, `lastOpened`, `recordedAt`, `at` and `lastLoginAt` (server-clock timestamps) and `usernameLoginUntil` (the seed sets it to today plus 42 days). Excluded: the plan preview `token` (a hash over the stored codes).
    - Reads: `GET /me` and login per role, `/people`, `/gymnasts`, `/groups`, `/trainings`, `/halls`, `/disciplines`, `/plan`, `/coach-slots`, `/calendar`, `/attendance`, `/elements`, `/element-lists`, the J+S and NDS exports and the club export.
    - Writes: person create and patch with `gymnast`, attendance `PUT`, calendar create, group-session `PATCH` with disciplines, each followed by the reads it changes; v1-spelled codes round-trip, `SSB` included.
    - Fixture additions, made by the golden test itself (not in `seed.ts`): a gymnast without a group and a hall with an `SSB` resource.
    - The migration test lets the runner stop at `030` (a hook on the file list), loads deliberately ugly data, then runs `031` to `035` in one `migrate()` call. Raising runs, one per case: two resource keys that collide once upper-cased, an unknown resource key; each must leave the `030` schema intact. One passing run with the other ugly rows: a `gymnast_group_id` on a person without the `gymnast` role, archived gymnasts, a gymnast without a group. Each pull request of the move extends it for its migration.

8. **Production gate: the drill on the production host.** Before the production release, Noah runs `tools/migration-drill.sh` (internal repository) on the production host in a throwaway compose project: restore the latest dump, run the previous tag, snapshot the v1 answers above with fixed dates, run HEAD, snapshot again, diff. No raw dump leaves the host and no anonymiser is needed; only pass or fail and key-level diffs leave it. A failed drill blocks the release.

9. **Release rules.**
    - The window starts after the daily backup time; API and proxy are stopped; a `pg_dump` is taken from the database container, encrypted with age before it leaves the host, stored outside the `backupKeepDays` folder and kept 90 days (retention for Noah to confirm).
    - The previous git tag and image digest are recorded before the deploy.
    - Rollback by restoring the dump is allowed only until the next club write; after that the fix goes forward, and Noah decides.
    - Restore drill: the previous image against the restored dump in a throwaway `-p getu-restoretest` stack.
    - Until the production release, unrelated server migrations are frozen; hotfixes come from the production tag without migrations. A merged migration is never edited.
    - Before the release, staging is reset to a `030` state and HEAD is deployed, so the five migrations and the follow-ups `036` and `037` run in one start.

10. **Baseline (reconciles ADR 0001 decision 1).** The move is the chain `031` to `035`, not one script. The fresh baseline for new installations is cut once, after phase 4's encryption migrations, so it is cut once instead of twice.

11. **Contract: v2 after the move, split per module from its first commit.** v1 must stay identical for the released apps anyway, so the move does not need v2; writing v2 after it means writing it once, against the final names. The native ports to v2 carry only the daily tasks (plan, calendar, attendance, element catalogue), so the native admin screens are dropped rather than ported. Phase 4 then changes v2 by expand and contract under the minimum client version (ADR 0002 decision 5), not by a v3.
    - Sources: `api/v2/core.yaml`, `api/v2/js.yaml`, `api/v2/platform.yaml`, `api/v2/auth.yaml` and `packets/getu/openapi.yaml`, joined by `pnpm api:bundle` (`redocly join … --without-x-tag-groups`) into `api/v2/openapi.yaml`, which is committed so Gradle and Xcode read a file; CI fails when the bundle is stale. The rules for every operation (`X-Client`, null, open value sets, packets) are in the `info` description of `core.yaml`; `X-Client` is not an operation parameter, so generated calls do not take it. A `crypto` module joins in phase 4.
    - `api/openapi.yaml` stays the frozen v1 contract until v1 is retired, then it is deleted. Each client moves its generator to the v2 bundle in its own port.
    - The subset lint (CI, Redocly rules) applies to the v2 sources: no `oneOf`, `anyOf` or `not`; nullable only as `type: [x, 'null']` on properties that are not required; no `enum`, value sets are plain strings with `x-extensible-enum`, and clients treat an unknown value as unknown. v1 is not linted for the subset; its known exceptions go with it.
    - One Fastify app serves `/api/v1` and `/api/v2` on the same schema; v2 handlers reuse the service code. v2 gets its own route map next to `FEATURE_OF` in `features.ts`, and `features.test.ts` compares each map with its contract. v1 gets fixes only, no new route or field.

12. **v2 renames.** Participants instead of gymnasts, facilities instead of halls, the GeTu element catalogue and group plan settings under `/packets/getu/`, `/disciplines` removed (codes and names come from the packet manifest, ADR 0013), upper-case resource codes as plain strings, role `participant`, `section` removed, `hall_closed` becomes `facility_closed`. Everything else keeps its v1 path and name; problem codes stay (ADR 0002 decision 7). The full list is the difference table in `docs/api.md`.

## Pull requests for the move (step 2)

In this order. Every migration pull request also gets `security`, `reliability` and `privacy`, and the code owner's approval; `privacy` updates the named rows of `docs/privacy/data-inventory.md` in the same pull request. Every check includes `pnpm stack:test-db && pnpm test` with the v1 golden answers unchanged.

0. **Class-comment check** (`tools:` or `ci:`; Haiku). A test after `migrate()` fails for any column without a `COMMENT ON COLUMN … IS 'class: <class>'`, except the columns listed as they were at `030` (an allowlist written once). Renamed tables and columns are not on the list, so they must carry a class. Owns the test, the allowlist, `.github/workflows/ci.yml` if needed.
1. **Packet package and plan split** (`packet-getu:`, `api:`; coder-api, Sonnet). Owns `pnpm-workspace.yaml` (`packets/*`), `pnpm-lock.yaml`, `packets/getu/` (package, `manifest.json`, `plan.ts`, golden tests), `apps/api/src/plan.ts` (keeps `computeDiff`, `Rules` and `isoWeekday`, so `planning.ts`, `seed.ts`, `plan-api.test.ts` and `backup.test.ts` are untouched), `apps/api/vitest.config.ts` (alias `@getu/packet-getu` to the packet's TypeScript source, so tests need no build; `tsc`, `dev` and the image use the built `dist`, and the `dev` script builds the packet first), `apps/api/src/schedule.ts` and `apps/api/test/seed.test.ts` (they import `findClashes`), new `apps/api/src/packets.ts`, `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/Dockerfile` (build with `pnpm --filter @getu/api...` so the packet builds; copy `packets/*/package.json` into both stages and the packet's `dist` and `manifest.json` into the runtime stage), `compose.yaml` if the build context changes, `apps/api/test/plan.test.ts`, new `apps/api/test/v1-golden.test.ts` with `apps/api/test/golden/v1/` (decision 7). No schema change. Check also: `docker build -f apps/api/Dockerfile .`.
2. **Packets in the schema** (coder-api, Sonnet). Owns `packets/getu/migrations/031_getu_group.sql`, `apps/api/migrations/032_packets.sql` (with its precondition and the discipline check), `apps/api/Dockerfile` (`COPY packets/*/migrations` into the runtime stage), the runner in `apps/api/src/db.ts` (one transaction, all folders, duplicate-number test, missing-folder refusal, image test), new `apps/api/src/v1codes.ts`, `COMMENT ON COLUMN` with the class for every new or renamed column of `031` and `032`, the queries in `rules.ts`, `planning.ts`, `schedule.ts`, `seed.ts` (upper-cases seed codes on load; ignores the now dead `disciplines` key of `seed/leiterplanung.json`, which it removes), and `apps/api/test/migration.test.ts` (decision 7). Inventory rows: `club` (add `packets`), `training` (add `packet`), the schedule row (`disciplines` to `resources`), the plan settings row (to `packet_getu_group`).
3. **Hall to facility** (coder-api, Sonnet). Owns `apps/api/migrations/033_facility.sql` (table, `hall_id` columns, indexes and constraints renamed; resource keys and the default are already upper case from 032; `COMMENT ON COLUMN` with the class for every column of `facility` and each renamed `facility_id`), every API file and test that names `hall` in SQL, and `apps/api/test/migration.test.ts`. Inventory rows: `hall.name`, `hall.resources`.
4. **Participants** (coder-api, Sonnet; also `security` for the role change). Owns `apps/api/migrations/034_participation.sql` and the queries in `gymnasts.ts`, `people.ts`, `auth.ts`, `attendance.ts`, `js.ts`, `nds.ts`, `schedule.ts`, `elementLists.ts`, `rules.ts` (line 20), `platform.ts` (line 190), `seed.ts`, their tests and `apps/api/test/migration.test.ts`; `COMMENT ON COLUMN` with the class for every column of `participation` and for `participant_archived`. Also adds «group membership by member id» to the metadata list in `docs/security/threat-model.md` §7. Inventory rows: `person.section`, `person.gymnast_group_id, gymnast_archived`.
5. **GeTu elements into the packet** (coder-api, Sonnet; `security` and the code owner for `auth.ts`). Owns `packets/getu/migrations/035_getu_elements.sql` (the eight tables renamed; `apparatus` values and CHECKs upper case; `COMMENT ON COLUMN` with the class for every column of the eight `packet_getu_element*` tables), `apps/api/test/migration.test.ts`, `elements.ts`, `elementLists.ts`, `clubs.ts`, `seed.ts`, `features.ts` (`PACKET_OF`), `auth.ts` (lines 25 and 58 to 69: load `club.packets` like `features`), `platform.ts` (`PATCH` features answers 400 `feature_dependency` before the CHECK would fail) and their tests. Check also: an `elements` route answers 403 `feature_off` for a club without `getu`. Inventory rows: the `element*` rows.

No web, Android or iOS pull request belongs to the move.

Tasks outside the code repository: `reliability` writes the release runbook (decision 9) and `tools/migration-drill.sh` (decision 8) in the internal repository; `docs` fills `docs/packets.md` and adds ADR 0013 and 0014 to the `mkdocs.yml` nav. Follow-up for v2: `clubs.ts` inserts the element abbreviations when a club is created, so core code writes a packet table; the packet plugin takes that over.

## Pull requests for v2 (step 3, outline)

1. v2 contract sources and bundle (architect); Redocly bundle and subset lint in CI (Haiku).
2. API: `/api/v2` routes and their map in `features.ts`, `X-Client`, request counting per client and day, 426 `client_outdated`, packet plugin `packets/getu/server.ts` (coder-api).
3. Web: types generated from the v2 bundle, `routineCheck.ts` moved into the packet, terms from the manifest (coder-web).
4. Android: v2 daily tasks only, manifest bundled, `X-Client` sent, in-app update notice, admin screens removed, test that a released build survives 426 (coder-android). iOS follows when TestFlight exists (coder-ios).
5. v1 contract: v1 routes, the v1 code lookup and the v1 contract migration (decision 3), after the maintainer's decision (coder-api).

## Consequences

- The schema reaches its final names while every released app keeps working unchanged; the data moves are proven against golden v1 answers and the production drill before production sees them.
- Five server-only pull requests touch most SQL in `apps/api/src`; they merge in order, and other migrations wait for the production release.
- v1 lives until the maintainer retires it, and no longer than phase 4's contract step.

## Alternatives

- v2 together with the move: every client port waits for the schema, and a schema bug blocks the apps. Rejected.
- v2 only with phase 4: one client port under the weight of the crypto work. Rejected.
- Expand in one release and contract in the next for every column: doubles the pull requests for a single instance that never runs old code on the new schema; one transaction for the chain covers the failed release. Rejected.
- One move script applied once: cannot be merged in parts and leaves staging broken between merges. Rejected.
- `031` folded into `032`: a core migration would create a packet table. Rejected.
- Deterministic seed ids for the golden test: changes the seed for a test's sake. Rejected; the test normalises ids.
- An anonymised copy of production: the drill on the host needs no anonymiser and moves no dump. Rejected.
