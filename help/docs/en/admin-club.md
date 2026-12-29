---
hide:
  - navigation
---

# Club and keys

*[Deutsch](../admin-verein.md) · [All pages](index.md)*

Only admins see these pages.

## Name and logo

Under «Optionen» (options), «Verein» (club), you change the club name and upload the logo (PNG or SVG, 1 MB at most).

## Sessions {#sitzungen}

A session is a running login in a browser or an app. «Alle Sitzungen abmelden» (end all sessions) ends all of them except your own. This helps, for example, when someone has lost their phone or stayed logged in on someone else's computer.

Under «Optionen», «Verein», click «Alle Sitzungen abmelden» and confirm. Everyone must then log in again, also on your own other devices.

**Without this step** a lost device stays logged in for the time being.

### A device is lost {#geraet-verloren}

If it is only about one person, you do not have to log everyone out:

1. Open «Optionen», «Personen und Logins» (people and logins) and click «Bearbeiten» (edit) next to the person.
2. Click «Login sperren» (block login). This logs them out on all devices at once, including the lost one.
3. Click «Login entsperren» (unblock) so that they can log in again on another device.
4. Could someone know their password? Then also click «Passwort zurücksetzen» (reset password). They then need their [recovery sheet](keys.md#wiederherstellungsblatt).

Is it your own device? You cannot block your own login. Log in on another device and use «Alle Sitzungen abmelden».

## Log {#protokoll}

The log («Protokoll») shows who changed what and when. You need it when something is suddenly different and you want to know why.

1. Open «Optionen», «Verein» and narrow the list with «Bereich» (area), «Person», «Von» (from) and «Bis» (to).
2. «Als CSV herunterladen» (download as CSV) gives you the entries as a table, for example for Excel.

If an admin [acted as another person](start.md#handeln-als), both names are shown: the admin «als» (as) the person.

Nobody can change or delete entries in the app. You can only look changes up here, not undo them. What support reads is listed under [Support access](#supportzugriff).

## Setting up the club keys {#vereinsschluessel-einrichten}

Why the club needs keys is explained under [Club key](keys.md#vereinsschluessel). Without them, contests for example do not work.

1. Open «Optionen», «Schlüssel» (keys) and unlock your own key.
2. Click «Vereinsschlüssel einrichten» (set up club keys).
3. Print the [club recovery sheet](keys.md#vereinsblatt). It is shown only once. Check the printout before you go on.
4. Bring in a [second admin](keys.md#zwei-admins) and [release](keys.md#freigabe) them.
5. If something is still open under [«Daten verschlüsseln»](keys.md#daten-verschluesseln) (encrypt data), click «Jetzt verschlüsseln» (encrypt now).

Later you release new members on the same page under [«Wartet auf Freigabe»](keys.md#freigabe) (waiting for release).

## Support access {#supportzugriff}

With support access («Supportzugriff»), the GeTu.club support team may read encrypted data of your club for a limited time. You need it only if you want help and the team has to see your data for it. It cannot change anything.

You find it under «Optionen», «Supportzugriff». If this page is missing, the platform has not set up support access yet.

1. Unlock your [key](keys.md#entsperren).
2. Click «Supportzugriff erlauben» (allow support access).
3. Choose the data: «Vereinstexte und Pläne» (club texts and plans), «Personen und Kontaktangaben» (people and contact details) or «J+S-Angaben» (J+S details). Choose only what is needed.
4. Choose how long (1 hour to 7 days) and write a reason. Do not name anyone in it.
5. Click «Zugriff erlauben» (allow access).

On this page, all admins see every access and what the team has read. «Zugriff beenden» (end access) stops it early. After that, the club needs [new keys](keys.md#neue-schluessel). If «Schlüssel» then still shows «Neue Schlüssel erstellen» (create new keys), click it. What the team has already seen stays seen.

**Without support access** the team cannot open encrypted data and can help you less with questions about it. This does not affect what is still [unencrypted on the server](encryption.md).
