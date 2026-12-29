---
hide:
  - navigation
---

# People, roles and logins

*[Deutsch](../admin-personen.md) · [All pages](index.md)*

Only admins see «Optionen» (options), «Personen und Logins» (people and logins). Here you manage everyone who needs a login. Gymnasts do not need a login; you add them under [Gymnasts and groups](admin-gymnasts.md).

A person can be both: choose a group for them under «Turner:in in Gruppe» (gymnast in group). You can also make a person without a login a [regular coach](admin-training-plan.md#stammleitung).

## Inviting someone

1. Open «Optionen», then «Personen und Logins».
2. Click «+ Person».
3. Enter the first name, last name and «E-Mail (Login)».
4. Choose the «Rolle» (role): Leitung (coach), Hauptleitung (head coach) or Admin.
5. Click «Speichern» (save).
6. In the list, click «Einladen» (invite) next to the person. The invitation goes to them by e-mail.

If the e-mail does not arrive, click «Link kopieren» (copy link) and pass the link on yourself. Only the newest link works. If the person opens the copied link, their address is not confirmed yet. They then get an e-mail and set a new password again when they [confirm](login.md#email-bestaetigen) it. They need their recovery sheet for this.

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
- **Access must stop:** click «Login sperren» (block login). The person is logged out everywhere at once. «Login entsperren» (unblock) lifts the block.
- **Lost phone:** how to do it: [A device is lost](admin-club.md#geraet-verloren).

A club always needs at least one active admin. You cannot block your own login.

## Someone leaves the club {#austritt}

1. In the [training plan setup](admin-training-plan.md#stammleitung), take the person out of the regular coaches.
2. For their upcoming trainings, choose another coach or «Offen» (open).
3. Open «Optionen», «Personen und Logins» and click «Bearbeiten» (edit) next to the person, then «Person entfernen» (remove person).
4. Create [new keys](keys.md#neue-schluessel).

Past trainings, recorded attendance and the pay statement are kept. You cannot undo the removal.

Does the app say that the person is scheduled in the plan? Then they are still a regular coach or entered in an upcoming training. Repeat steps 1 and 2. Only blocking the login is not enough: it does not change the club keys.
