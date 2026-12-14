# getu.club threat model, draft 0.1

Status: draft · Date: 2026-12-03 · Method: assets, actors, trust boundaries, then threats per boundary (STRIDE-style), each with mitigation and residual risk. Companion to `crypto-spec.md`.

## 1. System

Clients: web app (served by the platform), Android and iOS apps (store-reviewed, daily tasks only). Server: Caddy (TLS), API (Fastify), PostgreSQL 17, mail relay, FCM and APNs. Host: the maintainers' own infrastructure or a Swiss VPS. Operators and platform admins: the maintainers. Code: public AGPL repository on GitHub; agents and ops in a private repository.

## 2. Assets

| Asset | Class | Why it matters |
|---|---|---|
| Names, birth dates, contact details of members and participants (most are minors) | personal | identity of children, the core of the privacy promise |
| Attendance records | personal | movement profile of children (where, when) |
| J+S person numbers, recognitions, pay | js | federal identifiers, money |
| Club words (group, facility, calendar labels, notes, catalogue hints) | club_words | may reveal people indirectly |
| Structure (ids, dates, times, slot states) | structure | schedule shape; reveals when children are in a hall, but not who |
| Account e-mails, memberships, roles, login times | meta | needed to run the service |
| Account secrets, club keys, recovery material | keys | everything above depends on them |
| Platform support key, backup key, escrow key | keys | held by the maintainers |
| Signing keys for releases and store accounts | supply chain | control over what clients run |

## 3. Actors

A1 outside attacker on the network · A2 outside attacker with a stolen device or account · A3 a malicious or curious club member · A4 a removed member · A5 the platform admin / operator (the maintainers or anyone who gains their access) · A6 the hosting provider or an authority with the disks · A7 a compromised dependency or CI · A8 Google/Apple (push) and the mail relay · A9 an attacker who gets the platform to serve a modified web build.

## 4. Trust boundaries

B1 device ↔ server (TLS) · B2 server ↔ database and backups · B3 server ↔ subprocessors (mail, push) · B4 repository/CI ↔ released artefacts · B5 club ↔ platform (support grants, escrow) · B6 member ↔ member within a club.

## 5. Threats

| # | Threat | Actor | Mitigation | Residual |
|---|---|---|---|---|
| T1 | Platform serves a modified web build that exfiltrates keys | A5, A9 | Reproducible builds, published digests, SRI, strict CSP, verify page (crypto spec §10); native apps through store review | **High residual**: a user who does not check is exposed. Documented on the privacy page. |
| T2 | Database dump, backup or subpoena reveals club data | A5, A6 | Field encryption; backups age-encrypted; plaintext getu backups deleted after migration | Metadata and structure remain readable (list published) |
| T3 | Server swaps ciphertexts between rows or clubs | A5 | AD binds club, table, row, column (fixed names, §5), scope, epoch (§5) | None known |
| T4 | Server injects a fake public key for a new member to receive club keys | A5 | Roster log, MAC with invite secret, verified invites for admins (§6.3) | Standard invites trust the server at join (TOFU); later swaps are visible |
| T5 | Server hides or reorders roster or grant entries | A5 | Hash chains, signed entries, client-held heads, fork warning | A client that never saw the head before cannot detect a consistent fake history from the start |
| T6 | Platform admin reads data without consent | A5 | No plaintext on server; support only via signed, logged, expiring, read-only grants (every non-`GET` refused with 403); every request under a support session logged for the club's admins (route, object ids, time, support person; append-only, hash-chained, crypto spec §9); rotation at grant end | Data shown during a grant stays seen; the access log sees API requests, not what the support client decrypts from them, and not offline decryption with `sk_support` and a copy of the database, a backup or the wraps; the server writes the log rows, so it can leave one out |
| T7 | Removed member keeps reading | A4 | Rotation on removal; server stops serving rows to removed members (RLS + auth) | Data the member already decrypted or exported; blind index guesses (§5.1) |
| T8 | Member reads more than their role allows | A3 | Scope keys per role (`js` only for js_coach and admins); server-side role checks stay | A coach sees all names of the club (by design) |
| T9 | Stolen phone | A2 | Device unlock needs the platform's biometric or PIN; session tokens in Keystore/Keychain; remote session revoke; account key never stored unwrapped | Data cached on the device while unlocked |
| T10 | Password guessing online | A1 | Lockout per login, per-IP limit, Argon2id server verifier; password rule where a password is set (ADR 0016 decision 2): at least `passwordMinLength` code points (default 10), at most 128 on v1 and v2, refused when its NFKC lower-case form or its core (leading and trailing non-letters removed) is on a bundled list (SecLists top 100 000 plus a German supplement; no password or hash prefix leaves the server), when it is one repeated character, or when it is mostly the e-mail local part, the person's names, the club name, the username or «getu» (tokens removed with split and join, no pattern from user text); only v2 answers the `reason`, v1 answers `validation`; the password and the reason are not logged | One instance, in-memory IP counters reset on restart; passwords set before the rule stay until the next invite or reset; the `reason` tells the holder of an open link which rule failed, and that holder can set the password anyway |
| T11 | Offline password guessing from a database copy | A5, A6 | Verifier is Argon2id(auth_key) where auth_key = Argon2id(password); `seal_amk` requires the same cost; the rule in T10 keeps the most common and the personal passwords out | Weak passwords fall eventually; passkeys recommended; until phase 4 the verifier is scrypt of the password, and the server sees the password and the person's names in plaintext to apply the rule (`shortcut` in ADR 0016; phase 4 moves the rule and the list into the clients) |
| T12 | Account enumeration | A1 | Prelogin salt for unknown e-mails is deterministic (§4.2); equal-time answers on reset | Invite e-mails confirm membership to whoever reads the mailbox |
| T13 | Push or mail content leaks names to Google, Apple or the mail relay | A8 | Fixed texts, sealed push bodies, no third-party names in mail (ADR 0012) | Timing and recipient metadata |
| T14 | Feedback screenshots leak club data to the platform | A5 | Opt-in, warned, sealed to support key (ADR 0012) | User chooses to share |
| T15 | Lost keys lock a club out | all | Two admins, recovery sheets, club recovery key, optional Shamir or escrow (§7) | A club that ignores recovery loses data (stated in terms) |
| T16 | Compromised dependency or CI publishes a malicious build | A7 | Pinned lockfiles, Dependabot review, signed images, deploy checks digest, CODEOWNERS on crypto, minimal dependencies in crypto path | Supply-chain risk of libsodium bindings; pin and verify hashes |
| T17 | Cross-club data leak through a server bug | A3 | RLS with FORCE, composite foreign keys, isolation tests; and now ciphertext under another club's key fails AD; the display-name function `person_display_names` and its triggers on `person` (ADR 0016 decision 3) are `SECURITY INVOKER`, act only on the club in `app.club_id` with an explicit `club_id` filter, and do nothing without one, so they run under the caller's RLS and cannot reach another club under any role; the migration runs them club by club, with row security off only inside its own file | `getu.names_sync` is a session setting any role can set: it is an integrity switch (skip the split and the recompute), not an access control, so a session that sets it, through SQL injection for example, can write a wrong or forged display name only in the club its RLS already allows |
| T18 | Network attacker | A1 | TLS only (cleartext off in apps), HSTS, no Cloudflare in path (ADR 0009) | — |
| T19 | Session theft in the browser (XSS) | A1 | httpOnly cookies, CSP, React escaping, no `dangerouslySetInnerHTML` outside the MiniMarkdown renderer (review it) | XSS would also reach in-memory keys: treat any XSS as critical |
| T20 | Audit trail tampering by the API | A5 | UPDATE and DELETE revoked from `getu_app` on `audit_log` and `attendance_log` by `036`, on `platform_audit` by `019`; planned: hash-chained roster, grant and support access logs (crypto spec §6.3, §9) | The owner role can alter every log; no log is tamper-evident today; `getu_app` can append entries with any actor, person or `at` (append-only is not authenticity); deleting a person blanks `audit_log.person_id` through the owner-run foreign key, the actor text stays; ADR 0003 S2 is open: default privileges make a new log table mutable unless its migration revokes |
| T21 | One-time link or push token read from server or proxy logs | A5, A6 | API request log carries the route pattern (`logReq` in `app.ts`); Caddy log filter redacts token paths and the Referer; open links expired at the fix deploy | Query strings stay in Caddy error logs; open: the Cloudflare Tunnel ends TLS in front of Caddy and sees full URLs, against T18 and ADR 0009 (Noah decides) |

## 6. Assurance (decision 14)

Crypto and auth are reviewed by the security agent only. Residual risk: design or implementation flaws that an independent human expert would catch may go unnoticed. Compensations: public spec and reviews, cross-platform vectors, libsodium high-level APIs only, small crypto surface, a vulnerability disclosure policy (`SECURITY.md`) inviting outside reports. The maintainers can revisit decision 14 before real data enters (gate before phase 5).

## 7. Metadata the platform sees (to be published)

Account e-mail; club slug and name; membership and roles per account; enabled packets; login times and IPs (logs, 14 days); push tokens and device platform; request counts per day, route pattern and app version (`X-Client`, no person or address); number and timing of trainings, groups and slots; which member id holds which slot; group membership by member id (`participation`); absence kinds by member id; attendance counts per group activity (not who); support grants and their scopes; what a support session requested (route, object ids, row counts; crypto spec §9); sizes of ciphertexts (padded). Platform admins also get one cross-club list of every account (`GET /platform/users`: e-mail, platform admin flag, login state, and per club the person id and highest coach role; no names), which adds a cross-club view of data the per-club members list already shows; each opening writes a `platform_audit` line (`users.list`) with the actor and the time only.

**Linkability caveat.** "Pseudonymous" holds for participants. For coaches and admins, and for a member with an account, the member id is linked to an account and therefore to a login e-mail, so the platform can see which e-mail holds which slot and which absence kind on which date, and, for a member with an account, which group they train in. This is inherent in decision 1 (server enforces slot rules) and must be stated on the privacy page and in the privacy agreement.

## 8. Review cadence

The threat model is updated in the same PR as any change to crypto, auth, permissions, migrations that add a data class, or subprocessors.
