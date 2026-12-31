---
hide:
  - navigation
---

# Keys and unlocking

*[Deutsch](../schluessel.md) · [All pages](index.md)*

This page explains what the keys are for and what you need to do. The first part is for everyone, the second for admins. How the technology works is explained under [Encryption](encryption.md).

## My key {#eigener-schluessel}

Your key opens your club's encrypted data and encrypts what you enter. It belongs only to you. You need it so that only members with permission can read this data.

You do not have to type or save anything: your login password opens the key. There is no setting for changing it.

!!! note "As of today"
    The server (the computer GeTu.club runs on) still also holds most data in plain text, readable to us, until the changeover is finished. More under [Encryption](encryption.md).

## Changing your password {#passwort-aendern}

This works in the browser and in the phone apps.

1. Open «Optionen» (options; on the phone under «Mehr», more). In the browser on a phone, then tap «Mein Konto» (my account).
2. In the browser, tap «Ändern» (change) next to «Passwort». In the app, tap «Passwort ändern» (change password).
3. Enter your old password, and the new one twice.
4. Tap «Passwort ändern».

Your key and your data stay the same; from now on the new password opens the key. Your [recovery sheet](#wiederherstellungsblatt) stays valid too. You are logged out on your other devices. On Android this switches off [«Mit diesem Gerät entsperren»](#geraet-entsperren) (unlock with this device). You can switch it on again.

If you forgot your old password, use «Passwort vergessen?» (forgotten password, see [Login and password](login.md)). For that you need your recovery sheet.

## Unlocking {#entsperren}

Unlocking means opening your key with your password. It is needed because the web app keeps the open key only in the current tab. After a reload or in a new tab it is locked again. This is normal.

1. In the line «Dein Schlüssel ist gesperrt. …» (your key is locked) at the top, tap «Entsperren» (unlock).
2. Enter your login password and tap «Entsperren».

«✕» hides the line in this tab. Logging in again works too. Under «Wettkämpfe» (contests) and on the page «Schlüssel» (keys) you enter the password directly on the page.

**Without unlocking:** you can still read many things, but no contests.

### When you save {#beim-speichern}

Does your club have club keys, and is your key locked? Then the app asks you to unlock when you save, as soon as something has to be encrypted. This applies to names, tips and attendance, for example.

1. In the browser you see «Entsperren und speichern» (unlock and save). In the phone apps you see «Entsperre deinen Schlüssel, dann wird gespeichert. Deine Eingaben bleiben erhalten.» (unlock your key, then it is saved; what you entered is kept).
2. Enter your password and tap «Entsperren und speichern» in the browser, or «Entsperren» in the app. It is then saved by itself.

If you close the window, nothing is saved. What you entered is still there.

If no admin has [released](#freigabe) you yet, you cannot save anything that has to be encrypted. Attendance is an exception: it is then stored **without encryption** until an admin [encrypts it later](#daten-verschluesseln).

### In the phone apps {#telefon-apps}

After a restart the app may first show only the screen «Entsperren» (unlock). You get further only once your key is open.

- **Password:** enter your login password.
- **«Mit diesem Gerät entsperren»** (unlock with this device): you open the key with your fingerprint, your face or the device's passcode. See [below](#geraet-entsperren).
- **«Mit Wiederherstellungsblatt entsperren»** (unlock with the recovery sheet): you need this if you have set a new password.

Have you set a new password and no longer have the sheet? Open GeTu.club in the browser and choose [«Ich habe das Blatt nicht mehr»](#wiederherstellungsblatt) (I no longer have the sheet) there.

### Unlocking with this device {#geraet-entsperren}

Your phone needs a screen lock for this.

- **Android (version 11 or newer):** after you unlock with the password, the app asks «Mit diesem Gerät entsperren?» (unlock with this device?). Tap «Einschalten» (switch on). Under «Mehr» (more), «Optionen» (options) you can switch «Mit diesem Gerät entsperren» on or off later.
- **iPhone and iPad:** the app sets it up by itself when you open your key with the password.

If you log out in the app, it is gone again. Anyone who knows your phone's passcode can also open your key with it.

## Old password {#altes-passwort}

Your password is from the time before encryption. It cannot be used to set up a key. If the server can send e-mail, the app sends you one with a link for setting a new password. Otherwise it tells you to get the link from an admin.

1. Open the link in the e-mail. Check your spam folder too.
2. Set a new password and tap «Passwort setzen und anmelden» (set password and log in). The app now sets up your key.
3. Print your [recovery sheet](#wiederherstellungsblatt). It is shown only once.
4. Wait until an admin [releases](#freigabe) you.

No e-mail? Ask an admin to give you a link under «Personen und Logins» (people and logins) with «Passwort zurücksetzen» (reset password).

**Without a new password** you have no key. You cannot open contests. If your club has club keys, you also cannot save anything that has to be encrypted, except attendance.

## My recovery sheet {#wiederherstellungsblatt}

The sheet is your spare key. You need it if you forget your password: a new password gets you back into the app, but it does not open your old key.

The app shows the sheet once, when your key is set up. Print it and keep it safe. No printer? Save it as a PDF or copy the characters by hand. Whoever has it can open your key.

Tap «Ich habe das Blatt gesichert» (I have saved the sheet) only when you really have it. If you close the app or the tab before that, this sheet will soon stop working: the next time you unlock on the same device, you get a new one. Then throw the old one away.

**Forgotten your password?**

1. Set a new password through [«Passwort vergessen?»](login.md) (forgotten password).
2. Tap «Mit dem Blatt entsperren» (unlock with the sheet).
3. Type all the characters. Upper and lower case, spaces and dashes do not matter. If you have reloaded the page in the meantime, enter your new password too.

**Lost the sheet?** As long as you know your password, everything keeps working. If you have also reset the password, choose «Ich habe das Blatt nicht mehr» (I no longer have the sheet). You get a new key and a new sheet. An admin must then [release](#freigabe) you again. If you are an admin yourself, the [club sheet](#vereinsblatt-benutzen) works too.

You create a new sheet of your own in the browser under «Optionen» (options), «Mein Konto» (my account). Next to «Wiederherstellungsblatt» (recovery sheet), tap «Neues Blatt erstellen» (create new sheet). If it says «Zum Anzeigen entsperren» (unlock to show), unlock your key first. The old sheet is then worthless.

## Club key {#vereinsschluessel}

The club key («Vereinsschlüssel») is the shared key to your club's data. You need it so that everyone with permission can read the same data without the server having to be able to read it.

There is one key each for the club's texts, for people and for J+S. Each member gets only the keys that belong to their role.

The server cannot hand out the keys itself, because it does not know them. That is why an admin [releases](#freigabe) each member once.

**Without club keys** the club cannot encrypt anything, and contests do not work. How to set them up: [Club and keys](admin-club.md#vereinsschluessel-einrichten).

---

From here on, this is about the page «Optionen», «Schlüssel» (keys). It is only for admins. Your own key must be open.

At the top you see what there is to do, for example «2 Dinge zu tun» (2 things to do). The most important one comes first. The same number is shown next to «Schlüssel» in the menu while your key is open. If it says «Alles in Ordnung» (everything is fine), you do not have to do anything.

## Releasing people {#freigabe}

By releasing someone, you give them the club keys that belong to their role. A person does this and not the server, so that nobody can slip in a foreign key unnoticed.

The things to do include people with a new key, with a changed role, or who are no longer in the club.

1. Check the name and role.
2. For admins and J+S coaches, compare the checksum in person. It is a short string of characters that must be the same for both of you. You see «Prüfsumme des Schlüssels» (checksum of the key). They open GeTu.club in the browser and find the row «Prüfsumme» (checksum) under «Optionen», «Mein Konto» (my account). Their key must be open for this. The phone apps do not show the checksum yet.
3. Among admins, also compare the checksum of the member list, shown under «Wer hat einen Schlüssel?» (who has a key?).
4. If everything matches, click «Freigeben» (release). For a person marked «Ist kein Mitglied mehr» (is no longer a member), click «Entfernen» (remove).

If a checksum does not match, do not release the person, and tell the platform through [«Feedback»](feedback.md).

**Without release** the person cannot read encrypted data. They see «(nicht lesbar)» (not readable) instead of names, and no contests. The attendance they save is stored without encryption. For other things that have to be encrypted they see «Ein Admin muss dich noch freigeben. Bis dahin kannst du das nicht speichern.» (an admin still has to release you; until then you cannot save this). Nothing is lost: after the release they see everything.

**What else the page shows:**

- «Wer hat einen Schlüssel?» (who has a key?): for each person you see the role, checksum and state. «Freigegeben» (released) means they have their keys. «Wartet» (waiting) means you still have to release them. With «Noch kein Schlüssel» (no key yet) and «Noch nie angemeldet» (never logged in) there is nothing to release yet.
- «Mitgliederliste geprüft» (member list checked): the app has checked the list that says who may have which keys.
- Your own name with «Rollen haben sich geändert» (roles have changed): if the roles are right, you may release yourself.

## Two admins with a key {#zwei-admins}

A club needs at least two admins with a key. If one loses their key, the other can release them again. This is the best backup: you then do not need the [club sheet](#vereinsblatt). With only one admin, everything would depend on one person.

1. Give a second person the [role Admin](admin-people.md#rollen).
2. They log in and save their recovery sheet.
3. [Release them](#freigabe).

**With only one admin** the app encrypts no personal data and no J+S details. Contests do not work either.

## Creating new keys {#neue-schluessel}

Someone who leaves the club still knows the old club key. New keys make sure they cannot use it to read what you encrypt afterwards. The same applies when someone loses a role or a [support access](admin-club.md#supportzugriff) ends.

1. First [release](#freigabe) everyone who is waiting, and click «Entfernen» (remove) for «Ist kein Mitglied mehr» (is no longer a member). The app usually creates the new keys at the same time.
2. If «Neue Schlüssel erstellen» (create new keys) is still there, click it.
3. If it still says «… Einträge verschlüsseln» (encrypt … entries), click [«Jetzt verschlüsseln»](#daten-verschluesseln) (encrypt now).

**Without new keys** the old key also fits new data. Even new keys cannot take back what the person saw before. If the person was an admin, also print a [new club sheet](#neues-vereinsblatt). Only blocking a login does not create new keys.

## Older key {#aelterer-schluessel}

This device already knows a newer club key than the one the server now offers. The app then stops, so that you do not save anything with an outdated key that a former member may still have. This can happen after a backup was restored.

1. Ask the other admins whether they know about it. If nobody does, tell the platform through [«Feedback»](feedback.md).
2. Click «Schlüssel erneuern» (renew keys).

**Until then** you can read on this device, but not save anything encrypted.

## Missing keys {#fehlende-schluessel}

The [club's sheet](#vereinsblatt) does not fit all club keys yet. It should open everything in an emergency, so the app has to add the rest.

Next to «Fehlende Schlüssel eintragen» (add missing keys), click «Fertigstellen» (finish). The sheet stays the same.

**Otherwise** the sheet may open only part of the data in an emergency.

## Club recovery sheet {#vereinsblatt}

This sheet («Vereinsblatt», club sheet) is the emergency key of the whole club. With it, an admin gets the club keys back after a lost password, even if no other admin can help. It is not the same as your own sheet.

It is shown once, when you set up the club keys. Print it and keep it away from the computer, ideally with someone the committee trusts. Whoever has it can open all of the club's data.

**The best backup** is still a [second admin with a key](#zwei-admins). They can release you again without any sheet.

### Getting the club keys back {#vereinsblatt-benutzen}

This works only in the web app. You must be an admin and be listed as an admin in the member list.

1. Set a new password through [«Passwort vergessen?»](login.md) (forgotten password) and log in.
2. Tap «Mit dem Blatt entsperren» (unlock with the sheet). If you still have your own sheet, enter it. Everything is then open again and you are done.
3. Otherwise choose «Ich habe das Blatt nicht mehr» (I no longer have the sheet). You get a new key and a new sheet of your own. Print it.
4. Open «Optionen», «Schlüssel» (keys). Under «Notfall» (emergency), click «Schlüssel verloren? Mit dem Vereinsblatt zurückholen» (lost your keys? get them back with the club sheet). Enter the club sheet and click «Öffnen» (open).
5. Then [release](#freigabe) everyone who is waiting.

The club sheet stays valid. In the [log](admin-club.md#protokoll) the other admins see that it was used.

Does the app say the sheet is «von der alten Art» (of the old kind)? Then it cannot release your new key. Ask another admin to release you.

### Printing a new club sheet {#neues-vereinsblatt}

Print a new sheet when:

- your sheet is out of date. The things to do then include «Neues Vereinsblatt drucken» (print new club sheet).
- an admin leaves who may have the sheet.
- the sheet is lost. It cannot be shown again.

How to do it:

1. If your sheet is out of date, wait until all admins and all other members have the newest version of the phone app. After the change, older versions say that the member list is invalid and open no club keys. Updating fixes this.
2. Open «Optionen», «Schlüssel». Your club keys must be open.
3. If your sheet is out of date, click «Vereinsblatt drucken» (print club sheet) at the top. Otherwise, under «Notfall» (emergency), click «Vereinsblatt verloren?» (lost the club sheet?) and then «Neues Vereinsblatt drucken» (print new club sheet). Confirm.
4. Print the new sheet and destroy the old one. The old one no longer works.

If [escrow](#treuhand) is on, this button is missing. Turn escrow off; this creates a new sheet. You can then turn it on again with the new sheet.

**Without the sheet, without an admin key and without escrow** the encrypted data can no longer be opened.

## Escrow {#treuhand}

With escrow («Treuhand») the club stores its emergency key, encrypted, with the platform. This helps if you lose all keys and the sheet. In return, **the platform can read all of the club's data with it**. It can also use it to release an admin's new key.

Escrow is optional and off at first. Decide this in the committee. You find it under «Notfall» (emergency) at «Treuhand bei der Plattform» (escrow with the platform), but only if the platform offers escrow.

- **Turning it on:** enter the club recovery sheet and click «Treuhand einschalten» (turn on escrow).
- **Turning it off:** click «Treuhand ausschalten» (turn off escrow) and print the new sheet. The old one is then worthless. The platform can still read older data.

**Without escrow** the platform cannot recover encrypted data for you. Take extra care of the sheet then.

## Encrypting data {#daten-verschluesseln}

Here you encrypt what is still stored unencrypted or with an old key. This applies to data from earlier, attendance saved by people who were not released yet, and data from before [new keys](#neue-schluessel).

1. If the things to do include «… Einträge verschlüsseln» (encrypt … entries), click «Jetzt verschlüsseln» (encrypt now).
2. Keep the tab open until it is done.

**Otherwise** these entries stay on the server only in plain text or with the old key. Even afterwards, the server keeps a plain-text copy for now, until the [changeover](encryption.md) is finished.
