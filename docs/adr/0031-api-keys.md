# ADR 0031: API keys

Status: accepted (2026-12-31, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-31 · Deciders: the maintainers · Builds on: [ADR 0008](0008-auth.md) (sessions), [ADR 0020](0020-encryption-schema.md) (sealed fields), [ADR 0025](0025-acting-person.md) (log of acting) · Reviews needed: security, privacy (in the final v1 review)

## Context

- People want to use the API from scripts, with a key that can do less than they can.
- The server knows one login: a row of `login_session`, found by the hash of its token. Every place that must end a login deletes these rows: password reset and change, login lock, a changed address, removal from the club, the loss of the last coach role, «Alle Sitzungen abmelden».
- `features.ts` already names every route and the feature it belongs to.

## Decision

### 1. A key is a login session with scopes

`login_session` gets five nullable columns. A row with `key_id` is an API key of that account in that club. `auth` finds it by the Bearer token instead of the cookie, checks the scopes, and goes on as for a session. So a key:

- acts as its owner, with the roles held now, in the one club it was made in. The owner's change of club does not move it.
- ends with everything that ends a login, without a line of new code; what ends the logins of an account, such as a password reset, reaches its keys in every club. It also goes with the account and the club (cascade). «Alle Sitzungen abmelden» of a club ends the keys of the club, and the platform's revocation ends all. That is right for an emergency switch, and the texts say so.
- stops while the club is suspended (409) or the privacy agreement is not accepted (403).

**Why not a table of its own under `club_isolation`:** a password reset runs in one club and could not see the owner's keys in another, so a stolen key would survive the reset. A global table would need its own delete wherever sessions are deleted, and the next place would be forgotten.

**A key is never a cookie.** Its row stores `api:` and the hash. A cookie is looked up by the bare hash, which never starts like that. So a key put into the cookie finds nothing, in this server and in an older one after a rollback, and cannot turn into a login without limits.

### 2. The token

`gtk_` and 32 random bytes in base64url, shown once. The expiry is required, 1 to 365 days (the web offers 30, 90 and 365): `expires_at` exists already, and a forgotten key ends by itself. The list shows name, scopes, expiry and last use; an expired key stays listed until it is deleted.

### 3. How a request is read

- A header that starts with `Bearer ` makes it a key request, and the cookie is ignored. An unknown, malformed or expired key is 401, never a fallback to the cookie. Other schemes, such as a proxy's `Basic`, change nothing.
- `/api/v1` takes no key (403).
- No limit for wrong keys: 256 random bits cannot be guessed, and a wrong key costs one lookup by index, as a wrong cookie does.
- `GET /feedback-export` keeps its own keys and its own check.

### 4. Scopes

`<area>:read` allows GET. `<area>:write` allows every method, reading too: whoever changes something has to see it. In the web each area has «Kein», «Lesen», «Lesen und Schreiben».

| Area | In the web | Routes |
|---|---|---|
| `people` | Personen und Turner:innen | `/people`, `PATCH /people/{id}`, `/head-coaches`, `/participants`, `/participants/{id}` |
| `structure` | Trainings, Hallen und Gruppen | `/trainings*`, `/training-times*`, `/groups*`, `/facilities*`, `/packets/getu/groups*` |
| `trainingsplan` | Trainingsplan | the feature |
| `attendance` | Anwesenheit | the feature, without the next two |
| `pay` | Entschädigung | `/pay*` |
| `js` | J+S | `/js/*`, `/people/js-numbers/import`, `/attendance/period`, `/attendance/export*` |
| `elements`, `lists` | Elemente; Übungen und Listen | the features |

`keyArea(route)` in `features.ts` gives the area or null, and null is 403:

1. A path under `/me` is closed, whatever its feature.
2. `pay` and `js` by path.
3. A route of a feature has its feature as the area, `contests` excepted.
4. A core route is open only when it is in the short list of `people` and `structure`.

**Default deny.** Login, own account, keys, invites, join links, logo, settings, log, backups, feedback, support and platform are in no list. A test holds the full list of open routes, so a new route is open only when somebody changes the test.

- **Rights stay with people.** A key cannot give, take or lock a login: `POST /people` only with the roles `coach` and `participant`, `PATCH /people/{id}` not with `roles`, `email` or `loginLocked`, no `DELETE /people/{id}`, no invites. It can create a person with an address; the invite is sent by an admin.
- **J+S numbers** also appear in people's answers. Without the `js` scope for the method the request runs without the role `js_coach`, and the existing rules answer null or 403.
- Scopes are not checked against the owner's role when the key is made, because roles change; the role is checked on each request.

### 5. Encryption

A key cannot fetch the club's keys. It is a client without keys, for ever.

| | Before the plaintext drop (today) | After it (R3 of ADR 0020) |
|---|---|---|
| Read | everything, in clear next to `…Ct` | ids, dates, times, roles, plan and slots; names, labels, attendance lists and pay rates are empty or ciphertext |
| Write | everything; a changed value is stored in clear and its old ciphertext goes, until an admin seals it again under «Schlüssel» | what has no sealed value: generating the plan, sessions, slots, times, planned absences. A create or change that needs a `…Ct`, such as a training, a group or attendance, is 400 |

`contests` are sealed only, already now: a key would read ciphertext and could create nothing. So there is no scope for them.

The page says: «Ein Schlüssel kann verschlüsselte Daten nicht lesen. Was ein Skript ändert, ist unverschlüsselt gespeichert, bis ein Admin es unter ‹Schlüssel› verschlüsselt.»

### 6. Who, and the log

- Everybody with a login may create keys for themselves, under «Optionen». A key never has an acting role, an acting person or a support grant. Creating and deleting is 403 while the session acts as a role or person; a support session is read only anyway.
- **Every change by a key has a line in the log.** `audit` adds `apiKeyId` to the detail, and the hook that writes `acting.write` writes `api_key.write` (method, route, ids) for a change that has no line of its own. The person column says «Lea (API-Schlüssel)».
- `api_key.create` and `api_key.delete`, area `auth`, with id and scopes. The key's name is not logged.
- The token is never logged: the request log has no headers, and Caddy blanks `Authorization` in its own.

### 7. Storage

Migration `060_api_keys.sql`:

```sql
-- API keys are login sessions with scopes (ADR 0031). Additive: the server before it never finds a key row, because it looks up bare hashes.
ALTER TABLE login_session
  ADD COLUMN key_id uuid UNIQUE,
  ADD COLUMN key_name text CHECK (char_length(key_name) BETWEEN 1 AND 60),
  ADD COLUMN key_scopes text[],
  ADD COLUMN key_created_at timestamptz,
  ADD COLUMN key_last_used_at timestamptz,
  -- A key has all its columns, a club and the prefix, and never acts for anybody; a login has none of them.
  ADD CONSTRAINT login_session_key CHECK (CASE WHEN starts_with(token_hash, 'api:')
    THEN num_nulls(club_id, key_id, key_name, key_scopes, key_created_at) = 0 AND num_nonnulls(acting_role, acting_person_id, support_grant_id) = 0
    ELSE num_nonnulls(key_id, key_name, key_scopes, key_created_at, key_last_used_at) = 0 END);
COMMENT ON COLUMN login_session.key_id IS 'class: meta';
COMMENT ON COLUMN login_session.key_name IS 'class: meta';
COMMENT ON COLUMN login_session.key_scopes IS 'class: meta';
COMMENT ON COLUMN login_session.key_created_at IS 'class: meta';
COMMENT ON COLUMN login_session.key_last_used_at IS 'class: meta';
```

`login_session` stays a global table without row-level security, as since `014`, so nothing is granted. The three routes name account **and** club in every statement.

### 8. Contract (v2 only)

`GET` and `POST /me/api-keys`, `DELETE /me/api-keys/{id}`; the rules and the areas with their paths are in core «API keys». No new problem code.

## Data classes

| Field | Class | Kept |
|---|---|---|
| `login_session.key_*` | meta | until the key is deleted or a login of the account would end |
| `audit_log.detail` `apiKeyId`, `scopes`, `method`, `route`, `params` | meta, ids | with the log |

## Migrations

| Step | Ships in | What | Released apps see |
|---|---|---|---|
| Expand | the server release of the `api:` change | `060`: nullable columns and a check | nothing |
| Contract | none | | |
| Rollback | the previous server on the new schema | keys answer 401 until the next deploy | nothing |

## Not in this record

- A list of all keys of a club for its admin. The log shows who made one; locking the login or «Alle Sitzungen abmelden» ends it.
- Keys that belong to the club and not to a person; webhooks; a limit per key.

## Residual risks

- A key works for whoever has it until it expires or is deleted. Its last use is in the list, but not from where.
- Somebody at an unlocked computer can make a key that works longer than the session. It is in the log and in the list, and the next password change ends it.
- A script that writes names takes them out of the encryption until the next «Verschlüsseln».

## Rejected

- One switch for reading and writing everything: the route table gives the areas for nearly nothing.
- A key without expiry: nobody would remember it.
- OAuth: it is for apps of third parties, which nobody has asked for.
