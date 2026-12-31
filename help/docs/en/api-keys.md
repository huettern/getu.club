---
hide:
  - navigation
---

# API keys

*[Deutsch](../api-schluessel.md) · [All pages](index.md)*

With an API key («API-Schlüssel»), a script of your own can use GeTu.club, for example to fetch attendance into a table. If you do not use scripts, you do not need a key.

Everyone with a login can create keys for themselves. This works only on the website, not in the phone apps. An API key has nothing to do with [your key](keys.md) for encrypted data.

## Creating a key

1. Open «Optionen» (options), «Mein Konto» (my account) and click «Verwalten» (manage) next to «API-Schlüssel».
2. Under «Neuer Schlüssel» (new key), enter a «Name», for example what the key is for.
3. Under «Gültig für» (valid for), choose 30, 90 or 365 days («Tage»).
4. For each area, choose what the key may do: «Kein» (none), «Lesen» (read) or «Lesen und Schreiben» (read and write). Give only what the script needs.
5. Click «Schlüssel erstellen» (create key).
6. Click «Schlüssel kopieren» (copy key) and keep it in a safe place. It is shown only once. If you have lost it, delete it and create a new one.

The areas are «Personen und Turner:innen» (people and gymnasts), «Trainings, Hallen und Gruppen» (trainings, halls and groups), «Trainingsplan» (training plan), «Anwesenheit» (attendance), «Entschädigung» (pay), «J+S», «Elemente» (elements) and «Übungen und Listen» (routines and lists).

Is «API-Schlüssel» missing? Then you are acting for someone or in another role. Switch back to [your own view](start.md#ansicht-wechseln).

!!! warning "Treat the key like a password"
    Whoever has it can do everything you allowed it to do. Do not pass it on. If it has fallen into the wrong hands, delete it at once.

## What a key may do

A key works only for the club you created it in. It may never do more than you: if your [role](admin-people.md#rollen) changes, that applies to the key too.

What a script changes is in the [log](admin-club.md#protokoll) under your name, followed by «(API-Schlüssel)».

No key can do this:

- invite or remove people, block logins, change the role or e-mail address of existing people, create join links
- read or change contests
- manage your account, your notifications and your API keys
- the club's settings, the logo and the log

## Encrypted data {#verschluesselte-daten}

An API key cannot read encrypted data. For now, the server still has a plain-text copy of much of the data, and the script gets that copy. Do not rely on it: after the [changeover](encryption.md) the copy is gone.

What a script changes is stored unencrypted until an admin [encrypts](keys.md#daten-verschluesseln) it under «Schlüssel» (keys).

## When a key ends {#ende}

- **It expires.** The list then shows «Abgelaufen» (expired). Create a new one.
- **You delete it.** Click «Löschen» (delete) in the list and confirm. Scripts with this key lose access at once.
- **Your password** is changed or reset.
- **An admin** blocks your login, changes your confirmed e-mail address or removes you from the club.
- **An admin** clicks [«Alle Sitzungen abmelden»](admin-club.md#sitzungen) (end all sessions). This ends all API keys of the club, including the admin's own.

After that you need a new key. The list also shows when a key was last used («Zuletzt benutzt»). Delete what you no longer need.

## For your script

The script sends the key in the header «Authorization: Bearer …». The details are in the [API documentation](https://github.com/huettern/getu.club/blob/main/docs/api.md) in the public repository.
