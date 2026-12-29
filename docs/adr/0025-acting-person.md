# ADR 0025: Acting as a role or as another person

Status: accepted (2026-12-27: Noah's decisions, and his standing approval in the stealth phase) · Date: 2026-12-27 · Deciders: the maintainers · Extends: [ADR 0022](0022-acting-role.md) (its server part stays, its client part is replaced) · Touches: [ADR 0012](0012-server-written-text.md) (log), [ADR 0020](0020-encryption-schema.md) (keys), [ADR 0024](0024-support-grants.md) (support sessions) · Reviews needed: security, privacy, reliability (in the final v1 review)

## Context

- ADR 0022 lets a session act with a lower role. Only «Als … ansehen» rows offer it, a switch from role to role goes through «Zurück» although the server allows the direct one, and the bar scrolls away.
- Club admins want to see and do what one of their coaches can, for example to enter an absence somebody reported by phone.
- `auth()` (`apps/api/src/auth.ts`) sets `req.user` on every request. Club routes read `req.user.id` and `roles`; key and own-account routes read `accountId`.

### Decided by Noah, 27 December 2026

1. As another person the admin can **act fully**. Everything is logged as «Nora Keller als Lea Brunner».
2. **Club admins, in their own club**, may act as a person. Other club admins cannot be chosen. Clubs one is not a member of stay behind the support grant (ADR 0024).

## Decision

### 1. Behaviour

- **Entry:** one row «Ansicht wechseln» in «Optionen», group «Mein Konto» (on phones «Optionen» is under «Mehr»). It opens one popover or sheet with roles, search and persons. Admin › Personen has «Handeln als» in the row. The row shows when the held roles of the current club in `GET /me/clubs` contain `club_admin` or `head_coach`.
- **Roles:** Leitung (`coach`), Hauptleitung (`head_coach`), J+S-Coach (`coach` and `js_coach`). A club admin gets all three, a head coach only Leitung, others nothing. «Turner:in» is not offered: it has no login.
- **Persons:** for club admins only: everyone in the club with an account and a coach role, except club admins and oneself, invited and locked logins included.
- **List:** «Zuletzt gewählt» (up to 3) until one types; the search covers name and group, not the role.
- **Bar:** the same for role and person, full width above everything, always visible, with «Wechseln» (role or person, no exit in between) and «Beenden». `petrol` fill, never `amber`.
- **After a switch** the web stays on the page, or goes to Start when the page is under `/admin`; the apps go to Start. **After «Beenden»** the web returns to the page where acting began. Toast «Du bist wieder Nora Keller.»
- **Hidden while acting as a person:** e-mail banner and step, key set-up prompts, Plattform. Benachrichtigungen is read-only: «Nur Lea kann das ändern».
- Acting as a person ends after 12 hours. The person is not notified.

### 2. Storage

Migration `052_acting_person.sql` (`051` is feedback, `053` is reserved for ADR 0012):

```sql
ALTER TABLE login_session ADD COLUMN acting_person_id uuid, ADD COLUMN acting_until timestamptz;
ALTER TABLE login_session DROP CONSTRAINT login_session_acting_role_check;
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_role_check CHECK (acting_role IN ('coach', 'head_coach', 'js_coach'));
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_one CHECK (acting_role IS NULL OR acting_person_id IS NULL);
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_until CHECK ((acting_person_id IS NULL) = (acting_until IS NULL));
COMMENT ON COLUMN login_session.acting_person_id IS 'class: meta';
COMMENT ON COLUMN login_session.acting_until IS 'class: meta';
```

No foreign key, as for `support_grant_id`: the table is global and `person` belongs to a club. Each PUT clears the other value; `PUT /me/club` and `POST /support/session` clear all three; a new login starts without them.

### 3. Contract (v2 only, `api/v2/auth.yaml`)

| Operation | Rule |
|---|---|
| `GET /me/acting-options` | `{roles, people}` from the **held** roles, so also while acting. No e-mail, no login state. 403 for a support session. |
| `PUT /me/acting-role {role}` | As in ADR 0022, checked against the held roles, plus `js_coach` for a held `club_admin`. |
| `PUT /me/acting-person {personId}` | Held `club_admin`. 404 unknown or other club. 403 for a club admin, oneself, no account or no coach role. |
| `DELETE /me/acting-person` | Clears role and person, idempotent. `DELETE /me/acting-role` does the same and stays for released builds. |
| `Me.actingBy` | `{id, name}` of the real person, optional and nullable (ADR 0022 decision 4). `Me.id`, `name`, `roles` are then the target's; `accountId`, `email`, `emailVerified` stay. |

New problem code 409 `acting_ended`. `/api/v1` is unchanged.

### 4. `auth()`

«Real person» is the person of `account_id`, «target» the person of `acting_person_id`, both in the session's club. In this order, after the support gate:

1. **Own routes** `/me/acting-*`, `/me/club` and `DELETE /me/devices/:token` ignore `acting_role` and `acting_person_id`: `req.user` is the real person with the held roles. So the acting routes use plain role checks (the `held` query goes away), a direct switch works, and leaving works in every state.
2. With `acting_person_id` set, on any other route:
    - 403 `forbidden` on `/api/v1`: its `Me` cannot say who acts, as with support sessions.
    - `platformAdmin` is false, before the early return for `club: false` routes. That closes every platform route, whatever its path.
    - 403 for a non-GET on `/account/*`, `/me/email`, `/me/preferences` and `/me/devices` (one pattern, like `PRIVACY_OPEN`).
3. `club: false` routes return here as today: they know only the account.
4. Club routes load both persons in one query. **409 `acting_ended`** when `acting_until` has passed (database clock, like `expires_at`), the real person no longer holds `club_admin`, or the target is gone, has no account, has no coach role or is a `club_admin`. The server never falls back to the real person here: the screen still shows Lea, and the next click would act as Nora.
5. Otherwise `req.user` has the target's `id`, `name`, `roles`, `section`, `actingRole: null` and `actor: {id, name}` of the real person. **`accountId`, `email` and `emailVerified` stay the account's.**

With `acting_role = 'js_coach'` and a held `club_admin`, `roles` is `[coach, js_coach]`; without `club_admin` the value is ignored, as every other role value that no longer ranks below the held ones.

### 5. Keys

- `Me.accountId` and all key routes keep the admin's account, so her own keys open what Lea may read and no wrap changes. `GET /club/keys` answers her own wraps of the scopes the **target's** roles entitle to. An admin holds every scope, so none is missing.
- Every route that signs or stores for the club (`PUT /club/keys`, `/club/reseal`, `POST /club/roster`, `/club/escrow`, `/club/grants`) requires `club_admin`. A target is never one, so they answer 403 while acting, and `GET /club/roster` sends no `todo`. Nothing is ever signed as the target; clients heal keys again after «Beenden».
- Clients do not call `resetKeys()` on a switch.

### 6. Log

The rule is by ids, so it holds before and after ADR 0012 decision 1: **a log row's `person_id` is the actor, and `detail.actingPersonId` is the person acted for.** While the text columns exist, `actor` (and the name in `attendance_log.text`) reads «Nora Keller als Lea Brunner»; afterwards clients render both names from the ids.

- `audit()` does this for every caller: with `who.actor` it writes the actor and adds `actingPersonId`, and sets `who.actor.logged = true`. The flag sits on the user object, so an `audit()` for somebody else does not count.
- `board.ts` logs one's own claim, release and end time when `actor` is set, with the existing actions `slot.assign`, `slot.unassign` and `slot.until`, in the change's transaction.
- `attendance.ts`: `attendance_group.recorded_by`, `attendance_day.saved_by` and `attendance_log.person_id` are the actor: she recorded it.
- Feedback: sender (`person_id`, mail) and rate limit are the actor.
- Everything else takes effect for the target: slots, absences, `author_id` of hints, `updated_by` of lists.
- An `onSend` hook next to `supportHooks` covers every other change: a non-GET 2xx with `actor` and no `logged` writes area `auth`, action `acting.write`, `detail {method, route, params, actingPersonId}`, and a short German text per route (absence, hint, list, contest, attendance; else method and route). Never the body. Routes ending in `/preview` change nothing and are skipped. A line that cannot be written answers 500, as for support sessions.
- `acting.start` and `acting.end` («Handelt als Lea Brunner», «Ansicht als Lea Brunner beendet») belong to the real person and commit with the session change. The end line comes from one helper, called by the four acting changes, `PUT /me/club` (after its checks, into the club that is left) and `DELETE /auth/session`. Role switches stay unlogged (ADR 0022).

### 7. Clients

- **All:** acting bar, sheet, `lowerRoles` and its tests removed (`GET /me/acting-options` decides). `acting_ended` is caught where the client handles `client_outdated` (`api.ts`, `Api.kt`, `ApiClient.swift`), once for parallel failures: call `DELETE /me/acting-person`, clear the caches, show the notice, with «Deine letzte Änderung wurde nicht gespeichert» only when the failed call was not a GET. Unsaved attendance edits ask before a switch or «Beenden», as before a navigation. «Changed by others since loading» in Anwesenheit compares with `actingBy.id`, else `id`.
- **Web:** the page remounts on a switch (key of the outlet: `Me.id` and `actingRole`), so no form state of Nora is saved as Lea. The `me` query refetches on window focus; when `Me.id` or `actingRole` differs, the cache is cleared, because two tabs share one session.
- **Apps:** state is reset when `me.id` or `actingRole` changes. No push registration while `actingBy` is set; the next `Me` after «Beenden» registers again. The bar colours the status bar area.

## Where the handover was wrong or incomplete

Checked against the code at `a0fc719`.

| Handover | Code | Settled as |
|---|---|---|
| Refuse `/platform/*` and `/support/*` by path | `/backups*` and `/admin/status` are platform routes too, checked in the early return | `platformAdmin: false` for the whole request |
| Refuse `PUT /me/privacy` | A new privacy version while acting would lock the session: every route answers `privacy_acceptance_required`, `DELETE /me/acting-person` included | stays open; it writes only the account's own acceptance |
| Refuse `/me/devices*` | Android logs out with `DELETE /me/devices/{token}` first; a 403 would leave the phone subscribed after the logout | only registering is refused; removing acts for the real person |
| Persons: everyone with `account_id` | A person whose coach role was taken keeps the account but cannot log in | a coach role is required too |
| `people[].groupIds` | `Person.groupIds` are a participant's groups, empty for coaches | groups of `regular_coach`, as the boards show |
| `recorded_by` and `attendance_log` | `attendance_day.saved_by` too; and the clients would show one's own save as «changed by others», because the log names Nora and `Me.id` is Lea | both fixed (decisions 6 and 7) |
| `acting_ended` in `main.tsx`; web only | `useAct` bypasses the query cache, and the apps need the same handling | caught in each client's request function |
| Own slot changes through the hook | The boards show group and date, which a slot id does not | `board.ts` logs them itself |
| Flag in `requestScope` | Works, but any `audit()` call would set it | flag on `actor` |
| – | Support sessions pass `auth()` as `club_admin` and may GET | `GET /me/acting-options` is 403 for them |
| – | `/api/v1` shares the cookie | 403 while acting as a person |
| Names «Nora Keller» | `person.name` is the display name (ADR 0016), unique in the club, often only «Nora» | the log and `actingBy.name` use it like the rest of the app |

## Data classes

| Field | Class | Kept |
|---|---|---|
| `login_session.acting_person_id`, `acting_until`; `Me.actingBy.id`, `Me.actingRole`, `ActingOptions.roles`, `ActingPerson.roles` | meta | with the session |
| `Me.actingBy.name`; `ActingPerson.name`, `firstName`, `lastName` and their `Ct` | personal | not stored; copies of `person` |
| `ActingPerson.id`, `groupIds`; `personId` of the PUT | structure | not stored |
| `audit_log.detail` and `attendance_log.detail`: `actingPersonId`, `method`, `route`, `params` | structure | with the log row |
| On the device: recently chosen person ids, `getu.recent.acting.<clubId>.<accountId>` | structure | until site or app data is cleared |

New purpose: an admin acts in a member's name. Members learn it from the privacy text (open point for `privacy`).

## Migration

| Step | Release | What | Old app versions see |
|---|---|---|---|
| Expand | the server release of the `api:` pull request | `052` adds nullable columns and widens a CHECK | v1 apps: nothing. Older v2 builds: nothing, because only a new client starts acting, per session |
| Migrate, contract | none | | |
| Rollback | the previous server on the new schema | First end every acting session: `DELETE FROM login_session WHERE acting_person_id IS NOT NULL` | Without that, the old server would ignore the column and take Lea's screen as Nora; `js_coach` is ignored by the old rank check |

`migrate()` refuses a pending file that sorts before an applied one: `051` must be released before or with `052`.

## Residual risks

- Acting lets an admin do things in someone's name. The log is the safeguard. For changes the hook covers, a crash or a failed insert after the commit loses the line (a failure answers 500); `acting.start` still marks the window.
- A session that is deleted or expires leaves no `acting.end`; `acting_until` bounds the window to 12 hours.
- J+S-Coach, or acting as a J+S coach, shows an admin without `js_coach` the J+S numbers. No new right: she can give herself the role, and admins hold the `js` keys. The role switch is not logged.
- The admin sees Lea's own views: absences, tasks and own pay.
- After «Beenden» in one tab, another tab shows Lea until it gets the focus. A write in between runs as Nora with her own rights and is logged as Nora.
- Filtering the log by Lea does not list what was done as Lea: `personId` is who acted.

## Tasks

`api` first, then the clients in parallel, then the help.

1. **`api:` act as a person** (coder-api).
    - Owns `apps/api/migrations/052_acting_person.sql`; `apps/api/src/` `auth.ts`, `audit.ts`, `app.ts` (hook, title), `attendance.ts`, `board.ts`, `feedback.ts`, `features.ts`, `support.ts` (the `POST /support/session` update only); `apps/api/test/acting-role.test.ts`, new `acting-person.test.ts`, `migration.test.ts`.
    - The contract is already bundled, so `features.test.ts` **fails until** `FEATURE_OF_V2` has `GET /me/acting-options`, `PUT /me/acting-person` and `DELETE /me/acting-person` as `core`.
    - `acting-role.test.ts`: `js_coach` is now 200 for a club admin and 403 for a coach or head coach (it expects 400 today).
    - Tests:
        - Admin as a coach: `Me` has the coach's `id` and `roles`, the admin's `accountId`, and `actingBy`. `PATCH /people/{id}`, `PUT /club/keys` and `POST /club/roster` are 403. `GET /account/key` and `GET /club/keys` answer the admin's own key and wraps.
        - A claimed slot belongs to the coach and the log row has the admin as `person_id` and the coach as `actingPersonId`. An absence, which nothing logs today, gets one `acting.write` line without the body. A route that logs itself gets no second line.
        - Attendance: `recorded_by`, `saved_by` and the log are the admin. Feedback: the sender is the admin.
        - `PUT /me/acting-person`: 403 for a head coach, a coach, and for the targets admin, self, no account and no coach role; 404 for another club.
        - While acting: each blocked own-account route, `GET /backups`, `GET /platform/clubs` (as a platform admin), `POST /support/session` and `GET /api/v1/me` are 403. `PUT /me/privacy` works. `POST /me/devices` leaves the admin's device unchanged, `DELETE /me/devices/{token}` removes it.
        - Admin demoted, target removed, promoted or without coach role, 12 hours over (set `acting_until` in the past): 409 `acting_ended`, the write did not happen, and each own route and `DELETE /auth/session` works.
        - Person to person to role without an exit; `PUT /me/club` clears; a second session is unaffected; start and end lines once each. A support session gets 403 from `GET /me/acting-options`. v1 golden answers unchanged.
    - Check: `pnpm stack:test-db && pnpm test`, `pnpm build`.
2. **`web:` switch the view** (coder-web).
    - Owns `apps/web/src/` new `ActingSwitch.tsx` and `ActingBar.tsx` with one screen test (the bar as a person), `App.tsx`, `shell.tsx`, `PeopleAdmin.tsx`, `main.tsx`, `api.ts`, `act.tsx`, `club.ts`, `club.test.ts`, `Select.tsx` (export the recents helpers), `Anwesenheit.tsx`, the notifications page, `app.css`.
    - The rail's height and sticky offset subtract the bar, also under the test bar (`.env + .shell .rail`).
    - Check: `pnpm test`, `pnpm build`.
3. **`android:` switch the view** (coder-android).
    - Owns `Layout.kt`, new `ActingSwitch.kt`, `Api.kt`, `AppViewModel.kt`, `Push.kt`, `AnwesendScreen.kt` (`save`), `NotificationsScreen.kt`, `Act.kt`, `logic/Clubs.kt`, `ClubsTest.kt`, `ActingRoleTest.kt` (role and person bar).
    - Check: `pnpm android:test`.
4. **`ios:` switch the view** (coder-ios).
    - Owns `App/ShellView.swift`, new `App/ActingSwitch.swift`, `App/AppModel.swift` (`setMe`, `pushToken`), `Api/ApiClient.swift`, `Logic/ErrorTexts.swift`, `Screens/AnwesendView.swift` (`save`), the notifications screen, `AdminLinkTests.swift`, one snapshot of the bar as a person.
    - Check: `pnpm ios:test`.
5. **`docs:`** help pages `start.md` (German and English) and the glossary («Ansicht wechseln», «handeln als»), after the clients (help-writer).

## Alternatives

- **Replace the account in the session (log in as Lea):** her keys are not available, and own-account routes would change her login. Rejected.
- **Fall back to the real person when acting ends:** the next click acts with the wrong identity. Rejected.
- **An `X-Act-As` header:** rejected in ADR 0022.
- **Resolve `actor` in each route instead of the hook:** a forgotten route is a silent gap. Rejected.
- **Write `acting.write` before the handler, or inside `tx()`:** no lost line, but lines for refused changes, or a log rule inside the database helper. Rejected.
- **Notify the person acted for:** Noah's default is no; the log has it. Skipped.
- **A `heldRoles` field in `Me`:** `GET /me/clubs` has them (ADR 0022). Skipped.
