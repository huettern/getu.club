---
hide:
  - navigation
---

# Encryption

*[Deutsch](../verschluesselung.md) · [All pages](index.md)*

!!! warning "Today: the switch is under way"
    - The web app already encrypts. The Android and iOS apps follow.
    - The server **still also keeps the data in plain text** (readable to us) until all apps have switched and your club has encrypted its existing data once. Only then is the readable copy deleted. Until then we can still technically read the data, and the protection on this page is not complete.
    - Since the switch, your password no longer goes to the server when you log in, only a login key derived from it.

## In short

Once the switch is complete: GeTu.club encrypts your club's data on your device before it reaches the server. The server is the computer GeTu.club runs on. On the server, names, notes, J+S numbers and pay are then stored only as unreadable scrambled text. Only the members of your club who need them for their role can read them. We, the people who run the platform, cannot read them. Neither can anyone who gets hold of the server, the database or a backup. There are exceptions only if your club turns them on: an admin explicitly gives support time-limited access, or the club uses escrow (see below).

This is called **end-to-end encryption**: the data is readable only at the two ends, on your device and on the devices of your fellow club members, never in between.

*J+S* is Jugend+Sport, the Swiss federal youth sport programme. The *NDS report* is the course report to J+S.

## What does this mean for me?

- **In daily use you notice almost nothing.** You log in with your password as usual. Logging in also opens your key. If you reload the page in the browser, it is locked again and you enter your password once more ([Unlocking](keys.md#entsperren)).
- **Your password matters more than elsewhere.** It opens not only your account but also your key. The server does not know your password and cannot give it back to you.
- **Keep your recovery sheet.** If you forget your password, an e-mail link lets you log in again. After that, only the sheet, or a phone on which [«Mit diesem Gerät entsperren»](keys.md#geraet-entsperren) (unlock with this device) is set up, can open it. Without either, you get a new key, and an admin has to share the club's data with you again.
- **Admins carry a bit more responsibility.** Before a club can store personal data encrypted, it needs at least two admins with a key set up. It should also keep the club recovery sheet printed in a safe place. If every admin loses their key and the sheet is gone, the encrypted data is lost once the switch is complete. We cannot restore it either, unless the club has turned on escrow (see below).

## What is encrypted, what is not?

| Encrypted (after the switch only the club can read it) | Not encrypted (the server needs it) |
| --- | --- |
| Names of people, notes, the club's texts | Your account's e-mail address |
| J+S numbers, recognitions, pay rates and amounts | Which club, which roles, which sport |
| Course numbers for the NDS report | Weekdays, dates, times, halls and apparatus as codes |
| | Counts and states, such as whether a slot is taken |

After the switch, the server therefore sees *when* training takes place and *how many* take part, but not *who*. That way it can still build the training plan, find clashes, send reminders and check permissions.

Feedback and screenshots you send us are encrypted too, but for us: only we can read them, not your club.

---

## For the technically curious

The details are in the [crypto specification](https://github.com/huettern/getu.club/blob/main/docs/security/crypto-spec.md) (draft) in the public repository. Here is a summary.

### Building blocks

The encryption uses only **libsodium** and no home-made methods:

| Purpose | Method |
| --- | --- |
| Encrypting fields | XChaCha20-Poly1305, 256-bit key, random 192-bit nonce |
| Passing a key to a person | X25519 sealed box |
| Signatures | Ed25519 |
| Deriving from the password | Argon2id (at least 3 passes, 64 MiB) |
| Hashes, blind index | BLAKE2b |

Convenient unlocking on a device also uses that device's own key store: the Android Keystore, the iOS Keychain or a non-exportable key in the browser. Later, an implementation of Shamir's secret sharing is added, with its own test vectors.

Encrypted values and passed-on keys start with a byte that names their method. That way a method can be added later without rewriting all data at once.

### Your account

1. Your app normalises the password (Unicode NFKC) and derives a root key from it with Argon2id and a random salt.
2. The root key yields two parts: a **login key**, which the server stores only hashed, and an **unlock key**, which never leaves your device.
3. The unlock key opens your **account master key**. With it come an X25519 key pair, to which club keys are delivered, and an Ed25519 pair for signing.
4. Your **recovery sheet** holds a second, random secret (256 bits, as 13 groups of four characters plus a checksum) that also opens the account master key. A passkey and device unlock are further such ways.

If a server asks for weaker Argon2id settings than the specification requires, the app refuses to log in.

### The club's keys

- A club has one key per area: **club** (texts), **people** and **J+S**, plus a search key for J+S numbers. Coaches get club and people, J+S coaches also J+S and the search key, admins all of them, so that they can pass the keys on. The app still shows J+S numbers and the NDS export only in the role J+S-Coach.
- In the web app, an admin encrypts each area key to the public key of every entitled member and signs it.
- Who holds which keys is recorded in a **hash-chained member list** whose entries admins sign. Every app checks the chain and the signatures. It detects and warns about an entry without an admin signature, or a list that was rewritten or cut short. Every app also checks that the list really holds your own key.
- One gap remains at joining: with an invitation by e-mail, a malicious server could swap a new member's key before an admin signs it. Only the own-key check or admins comparing key fingerprints catch that. Invitations without this gap come later.
- When someone leaves the club, an admin creates [new area keys](keys.md#neue-schluessel). That person cannot read anything written afterwards.
- J+S numbers have a **blind index**, a secret hash that finds a number without the server knowing it.

### The club recovery sheet

Every club has a **club recovery key**. All area keys are also encrypted to it. By default, its secret part is printed once as a sheet at setup. With this sheet an admin can open everything if every previous admin key is lost. The platform gets no copy of it, unless the club turns on escrow.

### What is escrow?

**Escrow** is an optional safety net for clubs that worry about losing their sheet. It is **off** by default and turned on by an admin only after an explicit decision by the club.

- **How it works:** The admin's web app encrypts the secret club recovery key to a public key of the platform (X25519 sealed box) and signs the result. The server stores only this sealed box.
- **Who can open it:** Only whoever holds the platform's private escrow key. The operators keep it offline, never on a server or in a repository. The web app carries the public key built in and never takes it from a server response. As long as the web app itself is unmodified, a tampered server therefore cannot slip in a key of its own (see «Limits»).
- **The price:** With escrow on, **the operators can open all of the club's data in an emergency**. Escrow trades some confidentiality for the assurance of not losing the data. Without escrow, the responsibility lies entirely with the club.
- **Turning it off:** The platform may have kept the box. So when escrow is turned off, the app first creates a new club recovery key (with a new sheet) and new area keys, and only then deletes the box. Whatever is written afterwards, the old escrow key can no longer open. Whatever was written before stays readable to it. That includes the search key for J+S numbers, which is never replaced: with it, J+S numbers can be found by trial.
- **Where:** An admin turns it on under «Optionen» (options), «Schlüssel» (keys) with «Treuhand einschalten» (turn on escrow).

### Support access

If a club needs help with its data, an admin can give support **time-limited access** (1 hour to 7 days):

- The access is read-only. Every request support makes goes into a log the admins can see.
- The admin chooses which encrypted areas support may open. Support sees everything unencrypted (table above) regardless.
- When the access ends, an admin creates new area keys. That protects what is written afterwards. What support has already seen stays seen.
- It exists only where the platform has set it up. How it works: [Support access](admin-club.md#supportzugriff).

### Limits

To be honest, encryption does not protect against everything:

- **Metadata** stays visible: who is in which club, with which role, and the shape of the training plan (see the table above).
- **The web app comes from the same server.** A modified version could steal keys. Reproducible builds, checksums and a page to [check the build](/build-pruefen) help against this. That page only catches accidental errors, not a targeted attack. A build can only really be checked from outside, against the checksum published in the public repository. Against this risk, installed apps are the stronger path once they encrypt.
- **What a member may read, they can also pass on.**
- No outside audit firm has reviewed the cryptography. The specification is public, and all apps test themselves against the same test vectors.
