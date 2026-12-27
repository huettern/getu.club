# ADR 0022: Acting with a lower role

Status: accepted; extended by [ADR 0025](0025-acting-person.md), which replaces decision 5 (clients) and adds `js_coach` and acting as a person · Date: 2026-12-22 · Deciders: the maintainers · Accepted under Noah's standing approval of ADRs (2026-12-22); the permissions change still needs `security` and Noah's explicit approval before the API push (decision 6)

## Context

- Production feedback: club admins who also coach want to work as a coach day to day. They also want to see what a coach sees, without the admin rows and without the risk of an admin action by mistake.
- Today every permission check reads `req.user.roles`, which `auth()` (`apps/api/src/auth.ts`) loads from `person.roles` on each request.
    - `RANK` orders `coach` < `head_coach` < `club_admin`, and a higher role includes the lower ones.
    - Route code checks `roles.includes(...)` (`board.ts`, `season.ts`, `elementLists.ts`, `system.ts`) and shapes answers by role. For example, `GET /people` gives an admin more fields than a coach.
    - Row-level security isolates clubs only. It does not look at roles.
- Web, Android and iOS pick screens from `Me.roles` (for example `manager` in `App.tsx`, `Layout.kt` and `ShellView.swift`).
- v1 is frozen (ADR 0014 decisions 4 and 11). v2 is not yet in production, so a v2 field costs no expand and contract on the wire.

## Decision

1. **The server enforces the lowered role for the session.** A client-only switch would hide the admin screens, but the server would still answer with admin data (`GET /people`) and still accept admin writes. Such a switch could not honestly be called a preview of the coach's view, and it would not prevent mistakes.
2. **Storage: `login_session.acting_role`**, `text` and nullable, with `CHECK (acting_role IN ('coach', 'head_coach'))`, migration `<n>_acting_role.sql`.
    - The value belongs to one session (one device or browser), so other sessions of the same account keep the held roles.
    - It lasts until the session ends or is cleared. A new login starts with null. `PUT /me/club` sets it back to null.
3. **`auth()` lowers `roles`, and the lowered role can never be higher than a held role.** On each request, `auth()` sets `roles = [acting_role]` and `actingRole = acting_role` only while `RANK[acting_role]` is below the highest `RANK` among the roles the person holds now.
    - Otherwise it ignores the value and treats it as null. This covers an admin who was demoted while acting, so the acting role can never raise the person's rights.
    - All later checks are unchanged, because they read `req.user.roles`.
    - `js_coach` and `participant` are dropped while acting, so the session shows a plain coach's or head coach's view.
    - `platformAdmin` stays: it is an account flag for the platform area and does not belong to the club's roles.
4. **Contract (v2 only, `api/v2/auth.yaml`):**
    - `PUT /me/acting-role {role}`, where `role` is `coach` or `head_coach`. It is checked against the held roles, not the session's current roles, so a session can move from the head coach view to the coach view without first switching back.
    - A `role` that is not ranked below the highest held role answers 403 `forbidden`. Any other value answers 400 `validation`.
    - `DELETE /me/acting-role` clears the value. It is idempotent.
    - Both answer `Me`.
    - `Me.actingRole` is `[string, 'null']`, optional, because the generator subset bans a required field that can be null. `Me.roles` is `[actingRole]` while acting.
    - `GET /me/clubs` keeps the held roles, so clients can offer the way back.
    - v1 gets no path and no field. The route is registered for v2 only, and the v1 `Me` stays as released.
5. **Clients:**
    - In «Mehr», below the role line, one row per lower role: «Als Hauptleitung ansehen» and «Als Leitung ansehen» (the labels of `roleLabels`). The rows are offered when the highest role in `Me.roles` ranks above that role and `actingRole` is null.
    - While `actingRole` is set, a bar sits at the top of every screen: «Du siehst GeTu als Leitung.» with a «Zurück» button that calls `DELETE`.
    - Every screen then follows from `Me.roles`, as it does today.
6. **Security points:**
    - The acting role never raises a right: the `PUT` checks it against the held roles, and every request checks it again (decision 3).
    - It does not draw a security boundary against the person: they can go back at any time. It guards against mistakes and gives a true preview.
    - Push notifications and reminders still follow the held roles (`reminders.ts` reads `person.roles`). For example, an admin acting as a coach still gets the head coach's attendance reminder.
    - In phase 4 (ADR 0020), key wraps follow `person.roles`, and an acting role changes no wraps. Keys stay on the device, and the server simply stops serving what the acting role does not see.
    - No audit line: a switch grants nothing, and actions taken while acting are audited with the same actor as before.
7. **Data class:** `login_session.acting_role` and `Me.actingRole` are `meta` (login state, like `login_session.*`) and are deleted with the session. The inventory row `login_session.*` gains «acting role». No new processing purpose.

## Migration

The change is expand only. There is no migrate step, because the new column starts null, and no contract step.

| Step | Release | Migration | Old app versions see |
|---|---|---|---|
| Expand | the first server release with this API pull request (with or after the v2 production release) | `<n>_acting_role.sql` adds the nullable column with its `CHECK` | v1 apps: nothing (no path, no field). v2 builds from before: an optional field they never see set, because the column is per session and only a new client sets it |
| Rollback | redeploying the previous server | the column stays; older code does not read it | acting sessions get their held roles back (the admin rows reappear); nothing breaks |

## Pull requests

`api` comes first. The three clients follow it in parallel.

1. **`api:` acting role** (coder-api, Sonnet).
    - Owns `apps/api/migrations/<n>_acting_role.sql`, `apps/api/src/auth.ts` (`User.actingRole`, the `auth()` lowering, `me()` gains `actingRole` on v2 only, `PUT`/`DELETE /me/acting-role` on v2 only, `PUT /me/club` clears the value), `apps/api/test/` (a new `acting-role.test.ts`, a row in `migration.test.ts`).
    - Tests:
        - An admin acting as a coach gets the coach shape from `GET /people` and 403 from `PATCH /people/{id}`.
        - `Me` answers `roles: [coach]` and `actingRole: coach`.
        - `PUT` of `head_coach` by a head coach, and of `coach` by a coach, answer 403. `club_admin` answers 400.
        - An admin demoted to coach while acting as a head coach gets `roles: [coach]` and `actingRole: null`.
        - `PUT /me/club` clears the value. Another session of the same account keeps the held roles.
        - An admin who also holds `js_coach` gets 403 on a `js_coach` route while acting.
        - `DELETE` restores the held roles.
        - The v1 golden answers stay unchanged.
    - Check: `pnpm stack:test-db && pnpm test`, `pnpm build`.
    - Review: `security`, `privacy` (inventory row), `reliability` (migration), and Noah's approval before the push.
2. **`web:` act as a lower role** (coder-web, Sonnet).
    - Owns `apps/web/src/club.ts` (a `lowerRoles(roles)` helper returning the offered roles, highest first), `club.test.ts` (cases `[coach, club_admin]` → `[head_coach, coach]`, `[head_coach]` → `[coach]`, `[coach, js_coach]` → `[]`), `App.tsx` («Mehr» rows and the bar; the `Me` query is refreshed from the answer).
    - Check: `pnpm test`, `pnpm build`. Review: `swiss` for the texts.
3. **`android:` act as a lower role** (coder-android, Sonnet).
    - Owns `logic/Codes.kt` or a new `logic/ActingRole.kt` (`lowerRoles`), its JVM test with the same cases, `Layout.kt` («Mehr» rows and the bar), and a screen test of «Mehr» while acting.
    - Check: `pnpm android:test`. Afterwards `pnpm android:staging "Mehr: als Leitung ansehen und zurück"`.
4. **`ios:` act as a lower role** (coder-ios, Sonnet).
    - Owns `GeTu/App/ShellView.swift` («Mehr» rows and the bar, `lowerRoles` next to `showsAdmin`), `GeTuTests/Logic/AdminLinkTests.swift` (the same cases), and a snapshot of «Mehr» while acting.
    - Check: `pnpm ios:test`.

## Alternatives

- **A client-only view switch:** the server still serves admin data and accepts admin writes, so it gives no true preview and prevents no mistake. Rejected.
- **An `X-Act-As` header on each request:** it needs no migration, but every operation's contract would have to name the header, and links that the browser opens (exports) would run with full rights. Rejected.
- **Acting as any role, or keeping `js_coach` while acting:** that gives more cases for no stated need. Rejected; see question 1.
- **One audit line per switch:** a switch grants nothing. Skipped.
- **A `heldRoles` field in `Me`:** `GET /me/clubs` already has the held roles, and the client only needs `actingRole` to show «Zurück». Skipped.

## Open questions for Noah

1. Drop `js_coach` while acting (as decided here) or keep it? Keeping it would let an admin who is also the J+S coach work as a coach and still see J+S.
2. Should head coaches get the switch too? They do under the rule as written, with no extra code.

The two open questions were settled on 2026-12-22 under the standing approval: `js_coach` is dropped while acting (a true preview of the lower role), and head coaches get the switch too.
