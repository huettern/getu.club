---
hide:
  - navigation
---

# Keys and unlocking

*[Deutsch](../schluessel.md)*

## What is my key?

Every account has its own key. It belongs only to you. With it, GeTu.club opens your club's encrypted data and protects what you enter. You never have to type it or save it: it is opened from your login password.

## Why is it locked?

The web app keeps the opened key only in the memory of the browser tab. Logging in opens it. If you reload the page or open a new tab, it is locked again.

This is normal and not an error. For now you can keep working with a locked key: reading works because the server still also holds the data in plain text. **But new entries and changes are stored without encryption while the key is locked.** So unlock it before you enter data. This will change once the data is fully encrypted; then you will have to unlock the key to work.

What was stored without encryption does not stay that way: an admin encrypts it later under «Admin», «Schlüssel» (keys) with «Jetzt verschlüsseln» (encrypt now). Until then the entry is on the server in plain text.

## Unlocking

In the notice, tap «Mit Passwort entsperren» (unlock with password) and enter your login password. It is the same password you log in with. Or log in again: that opens the key too. All members see the notice while their key is locked.

## Forgotten password (recovery sheet)

If you set a new password through the e-mail link, you can log in, but the key stays locked. You then need your **recovery sheet** («Wiederherstellungsblatt»): the printout with the groups of characters and the QR code that the app showed you once during setup. Choose «Mit dem Blatt entsperren» (unlock with the sheet) and type the characters. Upper and lower case, spaces and dashes do not matter.

If you no longer have the sheet, «Ich habe das Blatt nicht mehr» (I no longer have the sheet) gives you a new key. An admin of your club must then release the club keys to you again.

Keep the printed sheet in a safe place. Whoever has it can open your key.

## Club keys and the club recovery sheet (admins)

A club has its own keys for its areas, for example for personal data. Admins manage them under «Admin» and «Schlüssel»; your own key must be open for this.

The **club recovery sheet** opens all of the club's data if all admins lose their keys. It is shown once, when the club is set up. Print it and keep it away from the computer, ideally with someone the committee trusts. If the club turns on **escrow** («Treuhand»), it stores the recovery key, encrypted, with the platform; the platform can then open all of the club's data with it. Without escrow, without the sheet and without an admin key, the club's encrypted data is lost; the structure remains.

## Can I change my key?

Not directly. The key is tied to your password and cannot be set separately. If you reset the password through the e-mail link, you need your recovery sheet afterwards (see above). There is no separate setting for changing the key.
