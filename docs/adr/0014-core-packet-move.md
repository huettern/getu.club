# ADR 0014: Moving to the core and packet model

Status: proposed · Date: 2026-12-04 · Deciders: the maintainers (approve migrations) · Reviewed by: architect, reliability, security, privacy

## Context

- Decision 11: the existing club moves in place to the new model; app ids, domain and staging stay. Staging deploys every merge to `main`, and it must keep working after each one.
- The API and its migrations ship as one image; migrations run at start; there is one instance (ADR 0003, R3). No older server ever reads a newer schema.
- Released Android builds crash on an enum value they do not know (the SSB case). No client sends a version header yet, so the server cannot tell builds apart, only `/api/v1` from anything newer.
- ADR 0001 decision 1 planned a fresh baseline plus one move script; ADR 0002 planned `/api/v2`, split per module, with a lint rule for the generator subset. Neither said when.
- Phase 4 (encryption) turns names and free text into ciphertext. After that the server holds no plaintext to answer a v1 client with.

## Decision

1. **Two steps, never mixed.** First the schema moves behind an unchanged v1 wire (step 2). Then v2 and the client ports follow on the settled schema (step 3). The database and the wire never move in the same pull request.

2. **Schema: one migration per pull request, expand, migrate and contract inside it.** Each pull request carries one migration and the API code that reads it; they deploy as one unit, so no old server meets the new schema. Inside the migration's transaction it creates the new shape, copies the data and drops the old shape, as `014` and `017` did. Rollback is restoring the backup taken right before the deploy (runbook in the internal repository). Expand and contract across releases is kept for the one reader that outlives a release, the released apps: v1 is frozen, and the columns only v1 needs stay until v1 is retired (`person.section`, the `calendar_entry.kind` value `hall_closed`).

3. **Releases and what old apps see.**

    | Step | Ships in | Schema | Wire | Released Android and iOS builds |
    |---|---|---|---|---|
    | Move, pull requests 1 to 5 | staging at each merge; one production server release after pull request 5, not one per pull request | `031` to `035` | v1 unchanged | see no change |
    | v2 expand | the next server release | none | `/api/v2` served beside v1; v2 clients send `X-Client: <platform>/<version>` | see no change |
    | v2 migrate | store releases of the v2 apps | none | none | update at their own pace; old builds keep v1 |
    | v1 contract | the server release after the retirement gate below holds | one migration: drop `person.section`, rename `hall_closed` to `facility_closed` | every `/api/v1` route answers 426 `client_outdated` | get 426 `client_outdated` |

    **Retirement gate (maintainers, 4 Dec).** v1 is retired only once (a) an Android internal-testing release that uses v2 exists, and (b) the app shows the user an in-app notice to update. There is no date. The gate must hold before the contract step of phase 4, because after it the server cannot produce v1's plaintext fields.

4. **No v1 enum gains a value during the move.** The API maps the role `participant` to `gymnast` and back at the v1 edge; resource codes are stored upper case (ADR 0001 decision 9) and reach v1 in its frozen spelling (`Ba`, `Re`, `Bo`, `SSB`, `SR`, `Sp`) through one lookup at the v1 edge, in both directions; `club.packets` is limited to `{getu}` by a CHECK while v1 is served, so no other packet's codes or sessions can reach a v1 client.

5. **Proof that v1 did not change.** Pull request 1 records the v1 responses of the seeded fixture club (fixed dates, no reading of today's date) as golden JSON: `GET /me`, `/people`, `/gymnasts`, `/groups`, `/trainings`, `/halls`, `/disciplines`, `/plan`, `/coach-slots`, `/calendar`, `/attendance`, `/elements`, `/element-lists`. Every later pull request of the move must leave them byte-for-byte equal, and the existing route tests keep their expected values (only tests that query tables by name change). Before the production release, the same requests run against an anonymised production dump before and after `031` to `035` (internal restore drill, reliability).

6. **Baseline (reconciles ADR 0001 decision 1).** The move is the chain `031` to `035`, not one script. The fresh baseline for new installations is cut once, after phase 4's encryption migrations, so it is cut once instead of twice.

7. **Contract: v2 after the move, split per module from its first commit.** v1 must stay byte-identical for the released apps anyway, so the move does not need v2; writing v2 after it means writing it once, against the final names. The native ports to v2 carry only the daily tasks (plan, calendar, attendance, element catalogue), so the native admin screens are dropped rather than ported. Phase 4 then changes v2 by expand and contract under the minimum client version (ADR 0002 decision 5), not by a v3.
    - Sources: `api/v2/core.yaml`, `api/v2/js.yaml`, `api/v2/platform.yaml`, `api/v2/auth.yaml` and `packets/getu/openapi.yaml`, bundled by Redocly CLI into `api/v2/openapi.yaml`, which is committed so Gradle and Xcode read a file; CI fails when the bundle is stale. A `crypto` module joins in phase 4.
    - `api/openapi.yaml` stays the frozen v1 contract until v1 is retired, then it is deleted. Each client moves its generator to the v2 bundle in its own port.
    - The subset lint (CI, Redocly rules) applies to the v2 sources: no `oneOf`, `anyOf` or `not`; nullable only as `type: [x, 'null']` on properties that are not required; every enum marked `x-extensible-enum` and decoded with an unknown case. v1 is not linted for the subset; its known exceptions go with it.
    - One Fastify app serves `/api/v1` and `/api/v2` on the same schema; v2 handlers reuse the service code. `features.ts` classifies both route sets, and `features.test.ts` compares each with its contract. v1 gets fixes only, no new route or field.

8. **v2 renames** (everything else keeps its v1 path and name; problem codes stay, ADR 0002 decision 7):

    | v1 | v2 |
    |---|---|
    | `/gymnasts`, `/gymnasts/{id}`, schema `Gymnast` with `groupId` | `/participants`, `/participants/{id}`, schema `Participant` with `groupIds` |
    | `/disciplines`, schema `Discipline` | removed; codes and names come from the packet manifest (ADR 0013) |
    | `/halls`, `/halls/{id}`, `hallId`, `HallRef`, `HallResources` (six fixed keys) | `/facilities`, `/facilities/{id}`, `facilityId`, `FacilityRef`, `resources` as a map of code to count |
    | `/elements*`, `/element-imports`, `/element-hints/{id}`, `/element-abbreviations`, `/element-lists*` | the same under `/packets/getu/` |
    | `Group.rotation`, `Group.perSession` | `GET` and `PUT /packets/getu/groups/{id}` with `{ rotation, perSession }` |
    | `GroupSession.disciplines`, `Clash.discipline`, the `disciplines` key of `PATCH /group-sessions/{id}` | `resources`, `resource` |
    | enums `DisciplineCode`, `Apparatus` | plain strings |
    | codes `Ba`, `Re`, `Bo`, `Sp` | `BA`, `RE`, `BO`, `SP` (as stored) |
    | `Role` value `gymnast` | `participant` |
    | `Me.section`, `Person.section`, `Section` | removed |
    | `Person.gymnastGroupId` | `groupIds` |
    | `CalendarKind` value `hall_closed` | `facility_closed` |

## Pull requests for the move (step 2)

In this order; each one leaves staging working. Every migration pull request also gets `security`, `reliability` and `privacy` (data inventory rows), and the code owner's approval.

1. **Packet package and plan split** (`packet-getu:`, `api:`; coder-api, Sonnet). Owns `pnpm-workspace.yaml`, `packets/getu/` (package, `manifest.json`, `plan.ts`, golden tests), `apps/api/src/plan.ts`, new `apps/api/src/packets.ts`, `apps/api/package.json`, `apps/api/Dockerfile`, `apps/api/test/plan.test.ts`, new `apps/api/test/v1-golden.test.ts` with `apps/api/test/golden/v1/`. No schema change. Check: `pnpm stack:test-db && pnpm test` green with no expected value changed in existing tests; `docker build -f apps/api/Dockerfile .`.
2. **Packets in the schema** (coder-api, Sonnet). Owns `packets/getu/migrations/031_getu_group.sql` (create `packet_getu_group`, copy `rotation` and `per_session`), `apps/api/migrations/032_packets.sql` (`club.packets` and its CHECKs, `training.packet`, drop `training_group.rotation` and `per_session`, `group_session.disciplines` to `resources`, drop `discipline`; both migrations upper-case the codes they copy), the v1 code lookup (new `apps/api/src/v1codes.ts`, used by every v1 input and output that carries a code), the runner in `apps/api/src/db.ts` (all migration folders, duplicate-number test), and the queries in `rules.ts`, `planning.ts`, `schedule.ts`, `seed.ts` (upper-cases the codes of the seed files on load), plus `apps/api/test/migration.test.ts` (a `030` fixture moved: same rotations and codes per group session, upper case, `GET /disciplines` equal). Check: `pnpm test`, v1 golden unchanged.
3. **Hall to facility** (coder-api, Sonnet). Owns `apps/api/migrations/033_facility.sql` (table, `hall_id` columns, indexes and constraints renamed; resource keys upper case; default `'{}'`, new facilities get the manifest defaults) and every API file and test that names `hall` in SQL. Check: `pnpm test`, v1 golden unchanged.
4. **Participants** (coder-api, Sonnet; also `security` for the role change). Owns `apps/api/migrations/034_participation.sql` (table `participation` with RLS and grants, copy from `gymnast_group_id`, role `gymnast` to `participant`, `gymnast_archived` to `participant_archived`, the login CHECK) and the queries in `gymnasts.ts`, `people.ts`, `auth.ts`, `attendance.ts`, `js.ts`, `nds.ts`, `schedule.ts`, `elementLists.ts`, `seed.ts` and their tests. Check: `pnpm test`, v1 golden unchanged, migration test (every gymnast keeps its group and role).
5. **GeTu elements into the packet** (coder-api, Sonnet). Owns `packets/getu/migrations/035_getu_elements.sql` (the eight `element*` tables renamed to `packet_getu_*`; `apparatus` values and CHECKs upper case; the v1 import and responses go through the code lookup), `elements.ts`, `elementLists.ts`, `clubs.ts`, `seed.ts`, `features.ts` (`PACKET_OF`) and their tests. Check: `pnpm test`, v1 golden unchanged, a route test that an `elements` route answers 403 `feature_off` for a club without `getu`.

No web, Android or iOS pull request belongs to the move. The contract change of the move is text only (descriptions in `api/openapi.yaml`). Follow-ups for `docs`: `docs/packets.md` and the `mkdocs.yml` nav entries for ADR 0013 and 0014.

## Pull requests for v2 (step 3, outline)

1. v2 contract sources and bundle (architect); Redocly bundle and subset lint in CI (Haiku).
2. API: `/api/v2` routes, `X-Client`, 426 `client_outdated`, packet plugin `packets/getu/server.ts` (coder-api).
3. Web: types generated from the v2 bundle, `routineCheck.ts` moved into the packet, terms from the manifest (coder-web).
4. Android and 5. iOS: v2 daily tasks only, manifest bundled, `X-Client` sent, admin screens removed (coder-android, coder-ios).
6. v1 contract: v1 routes removed, the v1 contract migration and the v1 code lookup deleted (coder-api), once the retirement gate holds.

## Consequences

- The schema reaches its final names while every released app keeps working unchanged; the risky parts (data moves) are proven against golden v1 responses and a production copy before production sees them.
- Four server-only pull requests touch most SQL in `apps/api/src`; they must merge in order.
- v1 lives until the retirement gate holds, and no longer than phase 4's contract step.

## Alternatives

- v2 together with the move: every client port waits for the schema, and a schema bug blocks the apps. Rejected.
- v2 only with phase 4: one client port under the weight of the crypto work. Rejected.
- Expand in one release and contract in the next for every column: doubles the pull requests for a single instance that never runs old code on the new schema; a pre-deploy backup covers the rollback. Rejected.
- One move script applied once: cannot be merged in parts and leaves staging broken between merges. Rejected.
- v1 and v2 paths in one contract file: base paths differ and the released generators read that file. Rejected.
