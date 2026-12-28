# ADR 0026: Self-registration and club onboarding

Status: accepted (2026-12-28, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-28 · Deciders: the maintainers · Builds on: [ADR 0008](0008-auth.md) decision 4 (acceptance before the account), [ADR 0020](0020-encryption-schema.md) decision 2 (`auth_key`, prelogin) · Reviews needed: security, privacy (in the final v1 review)

## Context

- A platform admin creates clubs (`POST /platform/clubs`), and members come by invite. v1 needs clubs that register themselves.
- `startSession` refuses an account without a club, and ADR 0008 creates no account without an accepted privacy agreement. So an account that is registered but has no club yet fits nowhere today.
- `mail_outbox` belongs to a club; a registration has none.
- The server can already ask for an agreement version (`privacyVersion`, `PUT /me/privacy`), but no client shows the agreement yet.

## Decision

### 1. Link first, then one form

1. `/registrieren` (web): the person enters the e-mail address. `POST /auth/registrations` always answers 202.
2. The mail has a link `/registrieren/<token>`, single use, valid for 24 hours.
3. The link opens one form in three steps, sent as **one** request at the end: name and password; privacy agreement (`docs/legal/01`); club name, short name and the club's contracts (`docs/legal/02` and `03`). Both ticks start empty.
4. `POST /auth/registrations/{token}` creates account, acceptances, club and session in one transaction. Then the existing flow runs: account key, recovery sheet, club keys (ADR 0020).

This turns the order of the wireframe `Registrierung` around (there: name and password, agreement, then the link). Reasons:

- The link usually opens a new tab. The password is needed there again to set up the key, so password first means typing it twice for nothing.
- Nobody can set a password for somebody else's address and wait for the owner to click.
- Before the click the server holds an address and nothing else: no name, no verifier, no account to clean up.

The password never reaches the server. The client makes a salt, derives with the fixed parameters and sends a `PasswordVerifier`, as for an invite. `prelogin` is not needed, because there is no account yet.

### 2. Known addresses

The answer is sent before any lookup, as for the password reset. An address with an account gets a mail «Du hast schon ein Login» with links to login and password reset. The page says the same in both cases: «Wir haben dir eine E-Mail geschickt.» 409 `email_taken` exists only behind the link, for the owner of the address.

A second club for an existing account stays with the platform admin in v1 (`POST /platform/clubs` links existing accounts).

### 3. Limits

- Per client IP: the existing `ipLimit` (30 requests in 10 minutes, shared with login).
- Per address: one mail per 60 seconds and five per hour, silent, as for the password reset.
- For the platform: 60 registration requests per hour, then 429 `rate_limited` for everybody. This caps how many strangers a bot can mail through us.

All three count rows of `registration`, which is written the same way for known and unknown addresses. No captcha.

### 4. Open or closed

New platform settings, only in v2, in the group of `privacyVersion` (`settings.ts`):

- `registrationEnabled`, default **false**.
- `clubTermsVersion`, default null: the version of `docs/legal/02` and `03`, one for both.

Registration is open when `registrationEnabled` is on, `privacyVersion` and `clubTermsVersion` are set and mail works. One helper decides, for `/public/login-page` (`registrationEnabled`) and for all three routes (403 `registration_closed`). Closing also stops links already sent.

### 5. Storage

Migration `054_registration.sql`:

```sql
-- One row per registration mail, for known addresses too. Global, no club.
CREATE TABLE registration (
  token_hash text PRIMARY KEY,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The processing agreement and the club terms. No foreign key: the proof outlives the account.
ALTER TABLE club ADD COLUMN terms_version text, ADD COLUMN terms_accepted_at timestamptz, ADD COLUMN terms_accepted_by uuid;

-- Mails without a club: visible only while no club is set.
ALTER TABLE mail_outbox ALTER COLUMN club_id DROP NOT NULL;
CREATE POLICY no_club ON mail_outbox
  USING (club_id IS NULL AND nullif(current_setting('app.club_id', true), '') IS NULL)
  WITH CHECK (club_id IS NULL AND nullif(current_setting('app.club_id', true), '') IS NULL);
-- plus a class comment per new column
```

- A row counts for 24 hours. The hourly owner job next to `purgeMail` deletes older ones; a completed registration deletes every row of its address.
- An advisory lock around «count, then insert» keeps two parallel requests from both passing the limit.
- `processOutbox` and `purgeMail` get one more pass without a club. A final failure there is logged on the server, because `audit_log` needs a club.
- Completing deletes the `registration` row first and creates the rest in the same transaction. Any 409 rolls back, so the link stays usable.

### 6. What a new club gets

The same as `createClub` today: packet `getu`, all features except contests, the default abbreviations, no trainings, no people except the first admin (`coach`, `head_coach`, `club_admin`). `createClub` is split so that both callers run its body in their own transaction. `addMember` gets the new account with a password and `send: false`, so no invite and no mail go out. The log lines are `club.create`, and in the platform log with the actor «Registrierung», without an address.

**First steps:** while the club has no training, Start shows its admins a card with links: Halle und Training anlegen, Personen einladen, einen zweiten Admin bestimmen (`docs/legal/03` §4.2). It is derived from the data, nothing is stored.

**Clubs left empty** are not deleted automatically. The platform list shows members and last login, and a platform admin can suspend a club. An abandoned registration leaves no club at all.

### 7. Agreement screen in every client

`privacyVersion` is also the gate for accounts that exist already: once it is set, every route answers 403 `privacy_acceptance_required`. So before registration can open, web, Android and iOS need the screen that answers it: short text, link to the full text, tick, «Einverstanden», «Abmelden», «Konto löschen» ([ADR 0027](0027-account-deletion.md)). It calls `GET` and `PUT /me/privacy`. Invited people see the same screen after their first login.

The full texts come from `docs/legal/` (one source) and are served with the help under `/hilfe/rechtliches/datenschutzvereinbarung/`, `…/auftragsbearbeitung/` and `…/nutzungsbedingungen/`. The apps open them in the browser.

### 8. Apps

Registration is web only. When `registrationEnabled` is true, the login screen of the apps shows «Neuer Verein? Im Browser registrieren» and opens `/registrieren` of the chosen server. After that the person logs in to the app as usual.

### 9. Contract (v2 only)

| Operation | Answers |
|---|---|
| `POST /auth/registrations {email}` | 202; 403 `registration_closed`, 429 |
| `GET /auth/registrations/{token}` | address, expiry, password length, both versions; 404 `invite_invalid` |
| `POST /auth/registrations/{token}` | `Me` and the cookie; 409 `email_taken`, `slug_taken`, `privacy_version_stale` |
| `GET /public/login-page` | plus optional `registrationEnabled` |
| `GET`, `PATCH /platform/settings` | plus optional `registrationEnabled`, `clubTermsVersion` |

New problem code: `registration_closed`. `/api/v1` is unchanged, its login page too.

## Data classes

| Field | Class | Kept |
|---|---|---|
| `registration.token_hash`, `email`, `created_at` | meta | 24 hours, at most one hour longer |
| `club.terms_version`, `terms_accepted_at`, `terms_accepted_by` | meta | with the club |
| `platform_setting` `registrationEnabled`, `clubTermsVersion` | meta | until changed |
| `mail_outbox` rows without a club | meta | 7 days after the last attempt, as today |
| Request: `email`, verifier, `clubName`, `clubSlug`, versions | meta | as the existing columns |
| Request: `firstName`, `lastName` | personal | in clear in `person` until the first admin client seals them, as for every new club today |

## Migrations

| Step | Ships in | What | Released apps see |
|---|---|---|---|
| Expand | the server release of the `api:` change | `054`: new table, nullable columns, one more policy; settings default to closed | nothing |
| Clients | web, then the Android and iOS builds with the agreement screen | – | nothing |
| Switch on (platform admin, no deploy) | after those builds are in use: raise `minAndroidVersion` and `minIosVersion` to them, set `privacyVersion` and `clubTermsVersion`, then `registrationEnabled` | – | older builds: 426, then the update |
| Contract | none | | |
| Rollback | the previous server on the new schema | rows without a club stay unsent | nothing |

## For Noah

1. **The order link, then password** (decision 1) differs from the wireframe. Keeping the wireframe's order costs a stored verifier and name per unconfirmed address, and the password typed again after the link.
2. **When to open.** The placeholders in `docs/legal/01` to `03` (operator, versions, age) must be filled first.

## Not in this record

- Proof of the contracts for clubs that a platform admin created: their columns stay empty.
- Reminding and closing accounts after a time without login; `docs/legal/01` §5 promises none.
- Passkeys at registration (ADR 0008).

## Residual risks

- A bot can use up the 60 requests per hour and so block registration for others. It fails closed and touches nothing else.
- Somebody can register a club under a name that is not theirs. The platform admin sees new clubs in the platform log and can suspend them.
- The first admin's name is in clear until their keys exist, usually for seconds; it stays so if they never finish the key set-up.

## Rejected

- Account first, club later: needs a session without a club in the server and in three clients.
- A captcha by a third party: sends visitors' data to it.
- Telling known addresses on the page: shows who has an account.
- Sending registration mails around the outbox: loses retries on a mail server hiccup.
- A setting per legal document: three more versions to keep in step.
- Registration in the apps: three times the forms for something a club does once.
