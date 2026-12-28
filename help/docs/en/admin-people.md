---
hide:
  - navigation
---

# People, roles and logins

*[Deutsch](../admin-personen.md)*

Only admins see «Admin», «Personen und Logins» (people and logins). Here you manage everyone who needs a login. Gymnasts have no login; you add them under [Gymnasts and groups](admin-gymnasts.md).

## Inviting someone

1. Open «Admin», then «Personen und Logins».
2. Click «+ Person».
3. Enter the first name, last name and «E-Mail (Login)».
4. Choose the «Rolle» (role): Leitung (coach), Hauptleitung (head coach) or Admin.
5. Click «Speichern» (save).
6. In the list, click «Einladen» (invite) next to the person. The invitation goes to them by e-mail.

If the e-mail does not arrive, click «Link kopieren» (copy link) and pass the link on yourself. Only the newest link works.

Once the person has set a password, they may still need you to release the club keys. See [Waiting for release](keys.md#freigabe).

## Roles {#rollen}

The role («Rolle») decides what someone may see and change in the app. That way not every coach sees the pay, for example. Give each person only the role they need for their task.

You change it for a person under «Bearbeiten» (edit). The club should have [two admins](keys.md#zwei-admins).

| Task | Coach | Head coach | Admin |
| --- | --- | --- | --- |
| View the plan, record attendance, see own sessions | yes | yes | yes |
| Change trainings, halls, calendar and groups, generate the plan | no | yes | yes |
| Manage gymnasts and contests | no | yes | yes |
| People, logins, pay, club, keys | no | no | yes |

J+S-Coach is an additional role that you tick for a person under «Bearbeiten» (edit). J+S numbers and the NDS export are visible only in this role. Admins without it can switch to it with [«Ansicht wechseln»](start.md#ansicht-wechseln) (switch view).

The «Funktion» (function: Leitung, coach, or Hilfsleitung, assistant coach) is not a role. It counts for J+S and pay, starting with the next recorded day.

**With the wrong role** someone is missing pages or sees too much. After a change they may be listed under [«Wartet auf Freigabe»](keys.md#freigabe) (waiting for release).

## Acting for someone

In the list, click «Handeln als» (act as) next to the person. You then see the app as this person does and can change things for them. The log records that it was you. The button is missing for other admins. More: [Switching the view](start.md#ansicht-wechseln).

## Solving login problems

- **Forgotten password:** usually «Passwort vergessen?» on the login page is enough. Otherwise click «Passwort zurücksetzen» (reset password). The person gets a link by e-mail, and you can copy it too. It works once. The person is logged out everywhere and then needs their [recovery sheet](keys.md#wiederherstellungsblatt).
- **Access must stop:** click «Login sperren» (block login). «Login entsperren» (unblock) undoes it.
- **Someone leaves the club:** click «Person entfernen» (remove person). The club then needs [new keys](keys.md#neue-schluessel). This is refused while they are scheduled in the plan. Block the login instead.

A club always needs at least one active admin. You cannot block your own login.
