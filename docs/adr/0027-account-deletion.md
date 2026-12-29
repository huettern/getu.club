# ADR 0027: Deleting one's own account

Status: accepted (2026-12-28, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2026-12-28 · Deciders: the maintainers · Builds on: [ADR 0020](0020-encryption-schema.md) (decisions for Noah 4 and 5: roster, acceptance), [ADR 0021](0021-departing-admin.md) (rotation), [ADR 0024](0024-support-grants.md) (export) · Reviews needed: security, privacy, reliability (in the final v1 review)

## Context

- App Store rule 5.1.1(v): an app with accounts must let people start the deletion in the app. `docs/legal/01` §6 and §8 promise it too.
- Today only a club admin or a platform admin removes a person (`removePerson`); the account goes when no club is left.
- `removePerson` refuses the last admin (`last_admin`) and anybody who still leads something (`person_in_use`).
- A club can only be deleted on the command line (`deleteClub`).

## Decision

### 1. One request, at once

`POST /account/deletion {currentAuthKey, deleteClubs?}` answers 204, clears the cookie and logs out every device. There is no grace period for the account: the password is asked again, the screen says what happens, and a new invite brings somebody back into a club. A mail «Dein Konto ist gelöscht» goes to the address, so a deletion by somebody else is noticed.

- `currentAuthKey` goes through `checkAuthKey`: wrong keys count for the lockout. An account with an old password hash gets 409 `password_upgrade_required`, as for the key set-up.
- The route is added to `PRIVACY_OPEN`, so somebody who declines a new agreement can still delete the account. `OWN_ACCOUNT` and the support gate already refuse it while acting as a person and in a support session.

### 2. What goes and what stays

In one transaction, club by club in id order, then the account:

| Goes | Stays with the club |
|---|---|
| Account, e-mail address, verifier, sessions, open links, `login_attempt` | The person row with its (sealed) name, without account; only the role `participant` remains, if held |
| `account_key`, `account_unlock`, `club_key_wrap` in every club; `rotate` is set as for a removed member | Attendance, past sessions, hints, lists, contest results, absences |
| `push_device`, `person_pref`, `push_sent` | The log rows of the person |
| Future coach slots become open, `regular_coach` rows are deleted | The signed roster, until the club is deleted; the next admin client signs `member_removed` |
| | `privacy_acceptance`, stamped by the trigger of `048`, for 3 years |

This is a third mode `leave` of `removePerson`: it always keeps the row, and opens the future slots with the statement `board.ts` uses for absences instead of answering `person_in_use`. The club logs `person.delete`, whose sentence already covers a row that stays. The club can then remove the name itself.

The platform log names accounts by address. A trigger replaces the address when an account is deleted, on any path (decision 5).

### 3. The last admin

Without `deleteClubs` the answer is 409 `last_admin` with `clubs: [{id, name}]`, and nothing changes. The client then offers, per club:

- **Übergeben:** make another member admin in the web (Admin › Personen), then delete the account. The apps link there.
- **Verein mitlöschen:** the client sends the request again with the ids in `deleteClubs`.

A club in `deleteClubs` is suspended at once (`status`, with the reason «Vom letzten Admin gelöscht») and gets `delete_after` = now + 60 days, the period of `docs/legal/02` §11.2. All clients already show a suspended club as «Gesperrt». An hourly owner job runs `deleteClub` for clubs that are suspended and past `delete_after`. Until then a platform admin can cancel it: setting the status to `active` clears `delete_after`, and a member can be made admin there.

`deleteClub` also deletes accounts that belong to no club any more and are not platform admins, as `removePerson` does. Otherwise they could neither log in nor register again. This changes the command line too.

An id in `deleteClubs` of which the caller is not the only admin is 400 `validation`: nobody deletes a club that has another admin.

### 4. Platform admins

The same route and rules. The only platform admin gets 409 `last_platform_admin`. `platform_audit.account_id` becomes null by its foreign key.

### 5. Storage

Migration `055_account_deletion.sql`:

```sql
ALTER TABLE club ADD COLUMN delete_after timestamptz;
COMMENT ON COLUMN club.delete_after IS 'class: meta';

-- BEFORE, because the foreign key sets account_id to null. The owner runs it: getu_app cannot UPDATE platform_audit.
CREATE FUNCTION platform_audit_forget() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE platform_audit SET actor = CASE WHEN account_id = OLD.id THEN 'Gelöschtes Konto' ELSE actor END,
    text = CASE WHEN OLD.email IS NULL THEN text ELSE replace(text, ' ' || OLD.email || ' ', ' Gelöschtes Konto ') END
  WHERE account_id = OLD.id OR strpos(text, ' ' || OLD.email || ' ') > 0;
  RETURN OLD;
END $$;
ALTER FUNCTION platform_audit_forget() SET search_path FROM CURRENT;
REVOKE ALL ON FUNCTION platform_audit_forget() FROM PUBLIC;
CREATE TRIGGER account_forget BEFORE DELETE ON account FOR EACH ROW EXECUTE FUNCTION platform_audit_forget();
```

The confirmation mail is a `mail_outbox` row without a club (`054`, [ADR 0026](0026-registration.md)), queued in the same transaction.

### 6. Clients

«Konto löschen» is the last entry of «Optionen» (web: tab «Konto»; apps: «Mehr» › «Optionen»), and also on the club selection and the agreement screen, where people without an open club end up. One screen: what goes, what stays with the club, password, red button. While acting as a person or in a support session it is hidden. After 204 the client clears its keys and local data as on logout and shows «Dein Konto ist gelöscht».

### 7. Club export

**The export ZIP of crypto spec §9 is not in v1.** The app stores do not ask for it, and it would be a second reader for every table on top of the screens. Until it exists, a club in its 60 days asks the platform, which activates the club again so that an admin can take the data from the web. `docs/legal/02` §11.2 and `03` §7 promise more («selbst exportieren») and must be reworded before registration opens, because new clubs accept them then.

## Contract (v2 only)

- `POST /account/deletion` (`deleteAccount`). POST, because generators and proxies handle a DELETE with a body badly.
- `Problem.clubs`, optional, only with this `last_admin`.
- `PlatformClub.deleteAfter`, optional and nullable.

`/api/v1` is unchanged.

## Data classes

| Field | Class | Kept |
|---|---|---|
| `club.delete_after`, `PlatformClub.deleteAfter` | meta | until the club is deleted or activated |
| Request: `currentAuthKey`, `deleteClubs`; `Problem.clubs` | meta | not stored |

## Migrations

| Step | Ships in | What | Released apps see |
|---|---|---|---|
| Expand | the server release of the `api:` change, with or after `054` | `055`: one nullable column, one trigger | a deleted account: logged out (401); a club being deleted: «Gesperrt» |
| Clients | web, then Android and iOS builds; the iOS build must have it before the store review | – | – |
| Contract | none | | |
| Rollback | the previous server on the new schema | clubs stay suspended, nothing deletes them | nothing |

## For Noah

1. **A club deleted by its last admin is suspended for 60 days, then gone.** The other answer keeps it open for its members during that time, but then nobody notices that the data will go.
2. **No export ZIP in v1**, and the reworded sentences in `docs/legal/02` and `03` (for the lawyer review).

## Not in this record

- A button to delete a club while keeping the account.
- A copy of one's own data (`docs/legal/01` §6): on request, as today.
- Closing accounts after 24 months without login.

## Residual risks

- Backups hold the deleted account until they are overwritten (at most 12 months, `docs/legal/01` §5). After a restore, deletions since the backup must be repeated by hand.
- `keepAnAdmin` does not check that the remaining admin has keys. If that person never opened the club, only the club recovery sheet opens the sealed data.
- When a platform admin removes a member and the account goes with it, the platform log line written afterwards still has the address.
- Somebody who knows the password of an only admin can suspend the club. The mail and the 60 days are the safeguard.

## Rejected

- A grace period for the account: a second state «closing» in login, invites and three clients, for something an invite repairs.
- Deleting the person row: breaks the club's attendance and J+S records.
- `person_in_use` for one's own deletion: the club could then keep somebody from leaving.
- Refusing the last admin without a way out: somebody alone in a test club could never delete the account.
- Deleting the club at once: one password would destroy everybody's data for good.
- A preview route for the clubs concerned: the 409 already names them.
