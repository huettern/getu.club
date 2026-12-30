# Transparency

What the platform stores and who processes it: the [data inventory](privacy/data-inventory.md) lists every field with its data class. The legal texts linked here are drafts by Claude, not legal advice, and the maintainers decide the open legal questions; they are versioned here so the accepted version can always be shown.

## Who processes data

From the [privacy policy, section 4](legal/05-datenschutzerklaerung-plattform.md) and the [processing agreement, Anhang 3](legal/02-auftragsbearbeitungsvertrag.md).

| Service | Purpose | Location |
|---|---|---|
| Hosting (server and database) | Runs the platform's server and database | Server and database: Switzerland |
| Cloudflare, Inc. (tunnel and TLS termination) | Passes all traffic between your device and our servers | USA and worldwide (traffic). USA: Swiss–US Data Privacy Framework, otherwise standard contractual clauses |
| Mailjet (Mailjet SAS) | Sends system e-mails | France; servers in Germany and Belgium (EU) |
| Apple Inc. (APNs) | Push notifications on iPhones | USA (device identifier only, no content) |
| Google LLC (Firebase Cloud Messaging) | Push notifications on Android | USA (device identifier only, no content) |

Cloudflare sits in the data path: the connection to the platform ends there, and Cloudflare forwards it through a tunnel to our server. Cloudflare sees all web traffic in plaintext, including URLs, IP addresses, headers, session cookies and tokens, request and response contents, and the login key `authKey`. The key is derived on your device from your password, so Cloudflare does not see the password, but it can be used to log in. Older app versions on `/api/v1` still send the password itself until that version is switched off, and Cloudflare sees it then. Cloudflare also delivers the web app to browsers and could alter it, so web users depend on it; the Android and iPhone apps keep their end-to-end encryption.

## What the platform can read

Metadata that stays in plaintext after encryption. Sources: [threat model, section 7](security/threat-model.md) and the [data inventory](privacy/data-inventory.md) (classes `meta` and `structure`).

**Accounts**

- Account e-mail address, login state (locked, active, invited, never logged in) and the platform admin flag.
- Login times and IP addresses in the logs, kept 14 days.
- Platform admins' list of all accounts: e-mail, login state, and per club the person id and highest coach role, without names. Every opening is written to the platform audit log.
- Push tokens and device platform.
- Registering a club: the e-mail address and a hash of the link, kept 24 hours (at most one hour longer). The first admin's name is in plaintext until their keys exist. Which version of the processing agreement and club terms was accepted, when and by which account, is kept with the club.
- Deleting one's account takes effect at once and removes login, address, keys, sessions and devices; the address in the platform log is replaced. The person entry and past records stay with the club. A club deleted by its last admin is suspended for 60 days, then deleted.
- Privacy acceptance: account id, policy version, time and channel, kept 3 years after the account closes.

**Clubs and roles**

- Club slug, name, status, features, enabled packets and logo.
- Membership and roles per account.

**Schedule and plan structure**

- Number and timing of trainings, groups and slots, and which member id holds which slot.
- Coach slots and absences by member id, with the absence kind.
- Planned absences of participants by member id: date and «absent» or «maybe», no reason. Deleted 90 days after the date.
- Who led and who drove each group activity, by member id.
- Group membership by member id (`participation`).
- Colour keys, facility resources and plan settings.
- Contests: existence, date, status, disciplines, which participants are entered and on which disciplines, which have a grade, and when each was last written. Not the names, categories or grades.

**Attendance counts**

- Number of people present per group activity, not who.
- Whether a group activity was recorded, empty or skipped.
- Attendance history: counts and the ids of leaders and drivers.

**Keys**

- Public keys and their self-signatures per account; key wraps and their epochs per club (ciphertext).
- Ciphertext sizes (padded).
- A keyed hash of each J+S number, showing equality within one club only.
- Club roster log: which account was added, had its role changed or was removed, with its role and public key.

**Logs**

- Request counts per day, route pattern and app version, with no person or address.
- Platform audit log: actor, time, e-mail addresses and club names, never a person's name. The address of a deleted account is replaced.
- Server logs: IP address, method, route pattern, status and ids; no names and no link tokens.
- A club admin can act as a member with a coach role (not another admin), for at most 12 hours. The change log records both member ids.
- Change log of each club: ids, codes, counts, dates, field names and role codes, no names or amounts.
- Push send log (90 days) and outgoing mail (deleted 7 days after its last attempt).
- Support grants and their access logs (see below).

## What the platform cannot read once a club has set up its keys

Once a club has set up its keys, the values in its sealed (`_ct`) columns are encrypted to the club's keys: participants' names, attendance lists, coach functions, pay rates, J+S numbers and course details, club words such as training and group names, packet hints and lists, and contest names, categories and grades. The platform cannot open them, with one exception: a club that opts into escrow lets the platform open its data with the escrow key.

Today the plaintext columns still stay beside the sealed ones, so the platform can still read these values today. A later release (R3 in [ADR 0020](adr/0020-encryption-schema.md)) drops them. The platform then sees the sealed values and the metadata listed above.

## Export and end of contract

There is no full export of a club's data yet. In the web app a club can download the J+S files per course (NDS file and table), the pay statement and the change log (CSV), and print routines and the recovery sheet. After the contract ends the club is suspended and its data kept 60 days; during that time the platform reactivates it on request so that an admin can take the data from the web app ([ADR 0027](adr/0027-account-deletion.md), decision 7).

## Support access

[ADR 0024](adr/0024-support-grants.md) describes the design.

- Support works only with a grant that a club admin creates. The grant names scopes, an end time between 1 hour and 7 days, and a reason written for the platform team, which is stored in plaintext.
- Support sessions are read-only: the only writes that pass end the session. Requests for club data are refused once the grant has ended.
- Every request adds a row to the club's access log: who, which route, object ids, query parameter names, status and row count, never content. Club admins see the grants and the access log, and the logs are kept 2 years.
- A grant lets support read all metadata and structure values that a club admin's screens read, whatever scopes were chosen. The scopes bind only the sealed fields, and only from R3 on.
- Feedback is sealed to a feedback key that is separate from the support key. Once the server runs with that key, club admins no longer read feedback text; until then they do, and older app versions still send it unsealed.
- Limit: the support secret key is typed into the web client for one session. Anyone with that key and a copy of the database or a backup can read offline, without a log row.
