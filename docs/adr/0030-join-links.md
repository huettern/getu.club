# ADR 0030: Join links for coaches

Status: accepted (2026-12-31, amended the same day: mail to the admins, decision 4; stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-31 · Deciders: the maintainers · Builds on: [ADR 0026](0026-registration.md) (link first, then the form), [ADR 0020](0020-encryption-schema.md) (people without a name) · Reviews needed: security, privacy (in the final v1 review)

## Context

- A club admin adds every coach by hand: name, address, role, invite. They want to post one link in the coaches' chat.
- Whoever holds such a link is a stranger to the server. `addMember` acts on an address without asking its owner: it puts an existing account into the club, and for an unconfirmed account it clears the password and ends the sessions. A link holder must not reach that code with somebody else's address.

## Decision

### 1. The link

A club admin creates it with:

- a role, `coach` or `head_coach`. Never `club_admin` or `js_coach`: a forwarded link must not hand out the club.
- a validity of 1 to 30 days (the web offers 7 first).
- single use, yes or no.
- approval, yes or no. The web starts with yes and warns on no: «Wer den Link hat, sieht danach die Daten des Vereins.»

The token is stored as a hash and the URL shown once, as for an invite. A link cannot be changed, only deleted.

### 2. The mailbox first, then the name

1. `/beitreten/<token>` shows the club's name, the role and whether an admin has to approve. The person enters **only the e-mail address**. The answer is always 202, «Wir haben dir eine E-Mail geschickt.» The server looks up no account, and every address gets the same mail, so neither answer nor time tells anything.
2. The mail has the link `/beitreten/<token>/<code>`, for 24 hours and no longer than the join link itself.
3. That page asks for first and last name. «Beitreten» sends `code` and names. Opening the page changes nothing, because mail scanners open links.
4. Only this request creates something, in one transaction:
   - **Without approval:** `addMember`. A new address gets its invite: the answer has the URL, so the page goes straight on to `/einladung/<token>` for the password, and the same link is mailed in case the tab is closed. An account with a password is a member at once and gets the notice mail.
   - **With approval:** the names go into the waiting request, and the page says that a mail follows.

So everything `addMember` does to an account is done for the person who reads its mailbox, who has the same power through «Passwort vergessen». The name comes from them too, not from whoever typed the address. This is the order of ADR 0026 decision 1, for the same reasons, and before the click the server holds an address and nothing else.

`already_member` (409) is said only behind the code, to the owner of the address.

### 3. What uses a link up

- Confirming the address uses a single-use link up, not entering it: a typo costs nothing.
- The confirming transaction locks the link row and deletes it. A second person who confirms at the same moment waits for the lock, finds no link and gets 404. Any refusal rolls back, so the link stays.
- A refused request does not bring a single-use link back; the admin creates a new one.
- Expiry or deletion stops the link and every unconfirmed mail at once. **Requests that wait for approval stay**: the request holds its own role and needs the link no more.

### 4. Approval

«Personen» shows the open requests with name, address and role above the list, and the links with their state below.

- **Mail to the admins** when a request starts to wait, so in the confirming transaction, never when the address is typed. Every `club_admin` of the club who can log in (password set, address verified, login not locked) gets one mail of kind `join`: the club's name and a link to `/admin/personen`, never the applicant's name or address, which the admin reads after the login. Confirming again while a request of the same address waits replaces that request and sends nothing.
- **Approve** runs `addMember`, so the approval mail is one that exists: the invite, or «neuer Verein» for an account with a password. The account is looked up at that moment, not at the request.
- **Refuse** deletes the request and sends **no mail**. A rejection by a machine helps nobody, and the page has said: «Hörst du 30 Tage nichts, frag im Verein nach.»

### 5. Limits

- Per client IP: 30 requests in 10 minutes, counted apart from login as `prelogin` is, because a coaches' meeting shares one address.
- Per address and club: one mail per 60 seconds and five per hour, silent.
- Per club: 60 requests per hour, then 429.

The last two count rows of `join_request` under an advisory lock, as for the registration.

The mails to the admins need no limit of their own: each one stands for another confirmed mailbox whose request waits, and the 60 requests per hour bound those. Codes live for 24 hours, so a link holder with many mailboxes can save them up and confirm them together; deleting the link stops all that are not confirmed.

- **Mail off:** no link works (404), because nothing can prove a mailbox. The admin sees «Beitrittslinks brauchen den E-Mail-Versand, und der ist auf diesem Server ausgeschaltet.» in place of the button.
- **Suspended club:** 404. The admin's routes answer 409 `club_suspended` as always.
- **Privacy agreement:** nothing new. The gate of `privacyVersion` stops every route after the first login until it is accepted, as for invited people (ADR 0026 decision 7).

### 6. Encryption

The person has no club key, so the names reach the server in clear.

- **Today** the same is true for members a platform admin adds and for the first admin of a new club: the name is in clear in `person` until an admin client seals it («Schlüssel», `GET /club/reseal`). A join without approval works the same.
- **With approval** the admin's client has the keys: right after approving it sends the name once more through `PATCH /people/{id}`, which seals it as every edit does. If that request fails, the reseal picks the name up.
- **After the plaintext drop** (R3 of ADR 0020) `person` holds no name in clear. Then a join without approval no longer asks for a name; the person appears with their e-mail address until an admin adds the name (ADR 0020, «People without a name»). With approval the name stays in clear in `join_request` until the answer, at most 30 days, and the admin's client seals it.

### 7. Storage

Migration `059_join_links.sql`:

```sql
-- Join links and the requests made through them (ADR 0030). Additive: the server before it keeps working.
CREATE TABLE join_link (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('coach', 'head_coach')),
  single_use boolean NOT NULL,
  approval boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX join_link_club ON join_link (club_id);

-- One row per confirmation mail; with names it waits for approval. No foreign key to the link: a waiting request outlives it.
CREATE TABLE join_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  link_id uuid NOT NULL,
  code_hash text NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('coach', 'head_coach')),
  first_name text,
  last_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CONSTRAINT join_request_confirmed CHECK (num_nonnulls(first_name, last_name, confirmed_at) IN (0, 3))
);
CREATE INDEX join_request_club ON join_request (club_id, email);

ALTER TABLE join_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_link FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON join_link USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
-- The public page knows only the token: its hash shows that one row, read only.
CREATE POLICY by_token ON join_link FOR SELECT USING (token_hash = nullif(current_setting('app.token_hash', true), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON join_link TO getu_app;
ALTER TABLE join_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_request FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON join_request USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON join_request TO getu_app;

COMMENT ON COLUMN join_link.id IS 'class: meta';
COMMENT ON COLUMN join_link.club_id IS 'class: meta';
COMMENT ON COLUMN join_link.token_hash IS 'class: meta';
COMMENT ON COLUMN join_link.role IS 'class: meta';
COMMENT ON COLUMN join_link.single_use IS 'class: meta';
COMMENT ON COLUMN join_link.approval IS 'class: meta';
COMMENT ON COLUMN join_link.created_at IS 'class: meta';
COMMENT ON COLUMN join_link.expires_at IS 'class: meta';
COMMENT ON COLUMN join_request.id IS 'class: meta';
COMMENT ON COLUMN join_request.club_id IS 'class: meta';
COMMENT ON COLUMN join_request.link_id IS 'class: meta';
COMMENT ON COLUMN join_request.code_hash IS 'class: meta';
COMMENT ON COLUMN join_request.email IS 'class: meta';
COMMENT ON COLUMN join_request.role IS 'class: meta';
COMMENT ON COLUMN join_request.first_name IS 'class: personal';
COMMENT ON COLUMN join_request.last_name IS 'class: personal';
COMMENT ON COLUMN join_request.created_at IS 'class: meta';
COMMENT ON COLUMN join_request.confirmed_at IS 'class: meta';
```

**Lookup without a club.** `invite` and `login_session` are global tables without row-level security. These two hold names, so they stay under it. `Scope` in `db.ts` gets `tokenHash`, which `setScope` writes to `app.token_hash`, next to `app.account_id` and its policy on `person`. A transaction with only that scope sees one link and its club; everything after it runs in `withClub`. The code needs no policy, because the join link's token comes with it.

**The confirming transaction,** in this order: `lockNames`, the link `FOR UPDATE`, the request by code and link, `already_member`, then `addMember` or the names, then the other requests of that address in the club go (with approval, the admins' mails are queued if none of them was confirmed), last a single-use link.

**Purge,** hourly on the owner connection, club by club as `purgeParticipantAbsences`: expired links, unconfirmed requests after 24 hours, waiting ones after 30 days.

### 8. Log

`join_link.create`, `join_link.delete`, `person.join` (the new person is the actor), `join_request.approve` and `join_request.refuse`, area `people`, with ids, role and settings, never a name or address. `addMember` and `invitePerson` accept `system` as the actor next to `platform`: nobody in the club has seen the mailed link, so it proves the mailbox (`by_club` false), and the log does not claim that the platform acted.

### 9. Contract (v2 only)

| Operation | Role | Answers |
|---|---|---|
| `GET /auth/join-links/{token}` | public | club name, role, approval, expiry; 404 `invite_invalid` |
| `POST /auth/join-links/{token} {email}` | public | 202; 404, 429 |
| `POST /auth/join-links/{token}/confirm {code, firstName, lastName}` | public | `joined` (with `inviteUrl`) or `requested`; 404, 409 `already_member`, 429 |
| `GET`, `POST /join-links`, `DELETE /join-links/{id}` | club_admin | the links; the URL once |
| `GET /join-requests`, `POST /join-requests/{id}/approve`, `DELETE /join-requests/{id}` | club_admin | the waiting people; `personId`; 409 `already_member` |

No new problem code. The code travels in the body, so the API path has one secret; the log filter for paths needs `join-links`. Web only: Android and iOS have no page that administers people.

## Data classes

| Field | Class | Kept |
|---|---|---|
| `join_link.*` | meta | until it expires, is used up or deleted; at most one hour longer |
| `join_request` without names (address, hash, role, times) | meta | 24 hours, at most one hour longer |
| `join_request.first_name`, `last_name` | personal, in clear | until the answer, at most 30 days |
| `join_request` with names, other columns | meta | as the names |
| Mail of kind `join`, to the person or to the admins: the recipient's address, club name | meta | 7 days after the last attempt, as every mail |
| Log detail: ids, role, settings | meta | with the log |

## Migrations

| Step | Ships in | What | Released apps see |
|---|---|---|---|
| Expand | the server release of the `api:` change | `059`: two tables, one more policy | nothing |
| Contract | none | | |
| Rollback | the previous server on the new schema | links answer 404, their rows wait | nothing |

## Not in this record

- Joining as a coach who is already on the list without a login: that makes a second person. The help says to use «Einladen» for them, and the admin sees the double in the request.
- A link for participants or parents: they have no login.

## Residual risks

- A link without approval lets in everybody who gets hold of it, until somebody deletes it. Each join is in the log.
- A link holder can make the server send up to 60 mails an hour with the club's name to addresses of their choice. The mail has no text of theirs. With mailboxes of their own they can also cause one mail per waiting request to every admin.
- Somebody who deletes their account keeps a request that waits in another club, for at most 30 days.

## Rejected

- Name and address together on the first page: the server would store names for unconfirmed addresses, and the owner of an address would confirm a name somebody else typed.
- Creating the person at once and proving the address later: this is the hazard above.
- A password field on the join page: a second password form next to `/einladung`.
- Global tables without row-level security, as `invite`: a forgotten `WHERE` would show names across clubs.
- The club in the URL to find the row: an unproven caller would then choose the club scope.
- Marking a single-use link as used: nothing reads the mark.
