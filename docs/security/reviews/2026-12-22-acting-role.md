# Review: acting with a lower role (ADR 0022, PR 1), 2026-12-22

Security agent, fresh session, against ADR 0022 decisions 2 to 4 and 6, and `docs/security/threat-model.md` T8 (server-side role checks). Scope: `apps/api/migrations/044_acting_role.sql`, `apps/api/src/auth.ts`, `features.ts`, `api/v2/auth.yaml`, `api/v2/core.yaml`, `apps/api/test/acting-role.test.ts`.

## Verdict

Approve. No blocker, no major. Two minor findings, to fix without re-review.

## Findings

- `apps/api/src/auth.ts:204`: minor: `held()` reads `.rows[0].roles` unguarded, so a person removed between `auth()` and this query gives a 500 instead of a refusal. Fix: `rows[0]?.roles ?? []` (then `PUT` answers 403, `DELETE` an empty role list).
- `apps/api/src/auth.ts:68`: minor: the club-less branch spreads the raw `s.actingRole` into `req.user`, so `GET /me` would echo an unchecked value. Unreachable today (`PUT /me/acting-role` needs a club, `PUT /me/club` clears it, a deleted club cascades its sessions), but the lowering rule should not depend on that. Fix: add `actingRole: null` to that object.

## Checked without finding

- Never raises: `auth()` takes the value only while `RANK[acting] < top(person.roles)`, read fresh from `person` on every request; a demoted person's value is ignored (tested). The `CHECK` limits the column to `coach` and `head_coach`; an unknown value would give `undefined < n`, false, so ignored. `PUT` checks against the held roles from `person`, not the lowered `req.user.roles`; a race between check and `UPDATE` cannot raise because every request re-checks.
- Role ranking and `js_coach`: `roles` becomes `[acting]`, so `js_coach` and `participant` drop; `isJs`, `isAdmin`, `board.ts` `head`, `season.ts`, `elementLists.ts`, `system.ts` and the `auth(db, role)` gate all read `req.user.roles`. `GET /people` loses the admin shape and `jsNumber` while acting.
- Direct reads of `person.roles` that bypass the lowering: `people.ts` `keepAnAdmin` and the edit guards (integrity of the target, not the caller's right), `board.ts:134` (lists head coaches), `reminders.ts` (notifications, ADR decision 6), `platform.ts` and `clubs.ts` (platform scope, gated by `platformAdmin`), `GET /me/clubs` (held roles by design). None grants a caller right from the held roles.
- `platformAdmin` stays (decision 3); `system.ts:49` and the platform routes still pass for a platform admin acting as coach, as specified.
- Session scope: stored per `token_hash` of the request's own cookie; a new login inserts without the column (null); `PUT /me/club` clears it in the same statement as the club; other sessions of the account are untouched (tested). No path sets the value on another session, so no fixation; a forged request could only lower rights.
- v1: the routes are registered for v2 only (404 on v1, tested) and the v1 `Me` has no field. The lowering in `auth()` also applies to v1 requests on the same session; it only lowers.
- Refusal codes: same or higher rank 403 `forbidden`, any other value 400 `validation` from the body schema, no club 409 `club_required`, suspended club 409 `club_suspended`; all in the contract.
- Nothing new reaches logs; no secret comparison; `login_session` is a global table, so no new club-table RLS.

## Test run

`npx vitest run test/acting-role.test.ts test/auth.test.ts` in `apps/api` against the test database (not reset): 2 files, 22 tests passed (acting-role 6, auth 16).
