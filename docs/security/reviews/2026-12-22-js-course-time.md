# Review: J+S course by training time (ADR 0015, PR 2), 2026-12-22

Security agent, fresh session, against `docs/security/threat-model.md` (club isolation) and the club table rules (ENABLE and FORCE row level security, `club_isolation` policy, composite foreign keys with `club_id`, the four data grants to `getu_app` only). Scope: `apps/api/migrations/043_js_course_time.sql`, `apps/api/src/js.ts`, `nds.ts`, `rules.ts`, `attendance.ts`, `apps/api/test/clubIsolationRoutes.test.ts`, `migration.test.ts`.

## Verdict

Approve. No blocker, no major. Two minor findings.

## Findings

- `apps/api/src/rules.ts:165`: minor: PATCH /training-times moves course slots without the overlap check of `js.ts` `check`, so two active courses can end up covering one slot, and `attendance.ts:221` then takes either course's function (`LIMIT 1` with no `ORDER BY`). Fix: run the overlap check after the move (400 rolls it back), or at least `ORDER BY jc.id` so the choice is stable.
- `apps/api/test/clubIsolationRoutes.test.ts:265`: minor: no `crossFk` case for the new composite foreign keys (`js_course_time` with an A training, `js_course_function` with an A person). Fix: add the two lines next to the existing ones.

## Checked without finding

- Migration 043: both tables ENABLE and FORCE row security, `club_isolation` USING and WITH CHECK on `app.club_id`, `club_id` defaults from `app.club_id`, composite FKs `(club_id, course_id)`, `(club_id, training_id)`, `(club_id, person_id)`, grants SELECT, INSERT, UPDATE, DELETE to `getu_app` only. The «full migrate» test enforces this for every club table and passes. The backfill runs with `row_security off` as in 039 to 042; it joins on ids only, but writes `c.club_id` with the training id, so a cross-club pair would fail the composite FK. The migration test covers a second club.
- `covers` and `coveredBy` in `js.ts`: only aliases and placeholders are interpolated, every call site passes a literal (`"x"`, `"jc"`, `"jx"`, `"sx"`, `"$1"`, `"$3"`); values go as bind parameters. Every table in the fragment is under row security, so no cross-club join.
- PATCH /training-times: `head_coach` as before; the old time is read under row security, so another club's id gives no row and no move; the moved rows keep their `club_id` and pass WITH CHECK.
- J+S routes: auth unchanged; `groupIds` are checked against `training_group` under row security, so another club's group gives 400.
- `attendance.ts` function lookup: inside the club transaction, falls back to `coach_function` for a day row with no session.
- Club isolation: `clubIsolationRoutes.test.ts` seeds club B rows in both new tables; the snapshot over every club table and every route passes.

## Test run

`npx vitest run test/clubIsolationRoutes.test.ts test/jsCourses.test.ts test/migration.test.ts test/attendanceSkipped.test.ts test/isolation.test.ts` in `apps/api` against the test database: 5 files, 77 tests passed.
