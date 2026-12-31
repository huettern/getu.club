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

Once the person has set a password, they may still need you to release the club keys. See [Releasing people](keys.md#freigabe).

## A join link for several people {#beitrittslinks}

With a join link («Beitrittslink»), coaches add themselves. For example, you post one link in the coaches' chat. This works only on the website, not in the phone apps.

If someone is already in the list, use [«Einladen»](#inviting-someone) (invite) for them. Otherwise the join link creates a second person.

### Creating a link

1. Open «Optionen», «Personen und Logins» and go down to «Beitrittslinks» (join links).
2. Choose «Rolle für den Link» (role for the link): Leitung (coach) or Hauptleitung (head coach). You have to invite admins one by one.
3. In «Gültig (Tage, 1 bis 30)» (valid, days, 1 to 30), enter how long the link works.
4. Tick «Nur einmal verwendbar» (can be used only once) if the link is for one person only.
5. Leave «Ein Admin muss jede Person freigeben» (an admin must approve each person) ticked if you want to check each person first.
6. Click «Beitrittslink erstellen» (create join link), then «Link kopieren» (copy link). The link is shown only once.

!!! warning "Without approval, everyone with the link gets in"
    If you untick «Ein Admin muss jede Person freigeben», everyone who has the link gets into the club and then sees its data. This is also true if someone forwards the link.

What people do with the link is explained under [Joining with a join link](login.md#beitreten).

Does it say «Beitrittslinks brauchen den E-Mail-Versand, und der ist auf diesem Server ausgeschaltet.» (join links need e-mail delivery, which is switched off on this server)? Then you cannot create join links. Add people with «+ Person».

### Deleting a link

The list under «Beitrittslinks» shows all links that still work. You cannot change a link. Click «Löschen» (delete) and create a new one. The deleted link stops working at once, also for people who have not confirmed their e-mail yet. Open requests stay.

### Open requests {#offene-anfragen}

If the link needs approval, the people are listed above the list of people under «Offene Anfragen» (open requests). All admins with a confirmed e-mail address get an e-mail about it. You see the name only after you log in.

1. Check the name, e-mail and role. If the person is already in the list, refuse and use «Einladen».
2. Click «Annehmen» (accept) or «Ablehnen» (refuse).

- **Accept:** the person is in the club and gets an e-mail. If they have no password yet, they set it through the link in it.
- **Refuse:** the request is deleted. The person gets **no** e-mail. Tell them yourself. If the link could be used only once, it is used up.
- **Do nothing:** the request is deleted after 30 days.

«Annehmen» does not hand over any club keys yet. Once the person has set a password, you may still have to [release](keys.md#freigabe) them under «Schlüssel» (keys). This also applies to people who joined without approval. Their name is stored unencrypted at first, until you [encrypt the data](keys.md#daten-verschluesseln) there.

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

**With the wrong role** someone is missing pages or sees too much. After a change you may have to [release](keys.md#freigabe) them again under «Schlüssel» (keys).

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
