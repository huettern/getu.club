# ADR 0032: Subscribed calendars (ICS)

Status: accepted (2027-01-01, stealth phase: Noah's standing approval of 2026-12-23) · Date: 2027-01-01 · Deciders: the maintainers · Builds on: [ADR 0020](0020-encryption-schema.md) (sealed fields), [ADR 0029](0029-planning-absences.md) (calendar entries for groups) · Reviews needed: security, privacy (in the final v1 review)

## Context

- A club office publishes its dates as an iCalendar file (RFC 5545) behind a link and keeps it up to date. The head coach types the same dates into the calendar by hand today.
- Some of these dates do not concern the trainings, and some need another name, range or effect here.
- A calendar entry has whole days, no times.

## Decision

### 1. A feed is a link; its events become ordinary calendar entries

`calendar_feed` holds name, link and the defaults for new entries. Each event becomes a row of `calendar_entry` with `feed_id` and `feed_key`, so the plan, the preview and the apps need no second kind of entry. An entry without `feed_id` was made by hand.

- Entries cover events that end today or later and start within 24 months. An event that has passed stays as it was.
- A recurring event gives one entry per occurrence. `feed_key` is the event's UID, for an occurrence with its original start, so a moved event or occurrence keeps its entry.
- Days count in Europe/Zurich. The exclusive end of iCalendar becomes the last day; an event that ends at midnight does not take the next day.
- A feed has defaults for the kind and the effect of new entries. The effect starts as «Nur Hinweis»: a date of the office never cancels a training on its own.

### 2. What was changed here stays

The entry keeps the values of its last import beside its own (`feed_label`, `feed_from`, `feed_to`).

| In the source | The entry here |
|---|---|
| new | is created; hidden, when the feed says that new entries are checked first |
| label changed | follows, unless the label was changed here |
| dates changed | follow, unless the dates were changed here (both days together) |
| removed or cancelled | is removed; kept and marked (`feed_gone`) when its label or dates were changed here |
| back again | the mark goes |

- Kind, effect and scope belong to the club: a sync never writes them after the import.
- «Changed here» is a comparison with the imported values, not a flag. So going back to the original is an ordinary PATCH with these values, and the entry follows the source again.
- **Hide:** the entry stays in the list of the administration and counts nowhere else: plan, preview, affected sessions, apps, v1. It can be shown again and keeps following the source.
- **Delete:** the entry goes, and `calendar_feed_skip` keeps its key, so the next sync does not bring it back.

### 3. Removing a feed

`DELETE /calendar/feeds/{id}?entries=keep|delete`. `keep` turns the visible entries into entries made by hand; hidden ones go, because nobody would see why they exist. `delete` removes all of them, changed ones too. There is no default: the client has to ask.

### 4. Sync

- At once when a feed is added or its link changes, on «Jetzt aktualisieren», and hourly by a worker in the API.
- The file is read and checked before the transaction starts; the changes of one sync are one transaction under a lock on the feed row.
- A failed sync changes no entry. The feed keeps the reason (`lastError`) and the time of the last good sync.
- A file without one event to come is an error (`empty`) as long as the feed has entries to come: an empty or outdated export must not clear the calendar. The price: when the office removes its last date, the entry stays here until somebody deletes it.
- Events that cannot be read are left out. A sync of such a file adds and updates, but removes nothing.
- Limits: 5 MiB, 15 seconds, 3 redirects, 2000 entries per feed, 20 feeds per club, and a bounded number of steps when recurring events are expanded.

### 5. The server opens a link that a user typed

The API runs beside the database and in a home network, so a link must not reach them:

- Only `https` on port 443, without user name and password in the link; `webcal://` is read as `https://`.
- Every address the name resolves to must be public; the connection goes to the checked address (no second lookup). The same check runs for each redirect and for a literal address.
- The answer never reaches the user: errors are fixed codes (`not_allowed`, `unreachable`, `http_status`, `too_large`, `not_ics`, `empty`, `too_many`).

### 6. Privacy and encryption

- The link can be a secret address. Only head_coach and club_admin read it, and their API keys with the area `trainingsplan` (ADR 0031: a key acts as its owner); support sessions do not. It goes into no log.
- Name and link stay in plaintext (class `meta`, like the name of an API key): the server needs the link to fetch, and both name a source outside, not a person.
- The server writes these labels, so it stores them in plaintext, as a client without keys does (core «Sealed fields»). They come from outside and were published by the club. A label changed here is sealed like any other, and a sync that writes a new label clears the old ciphertext.
- Open for the contract release (R3): imported labels stay readable to the server in `feed_label`; `label` then stays empty until a client seals its own.

## Where

The calendar is managed in the web only, as before; the apps show its entries in the plan and need no change.

## Not done

Times of events, place and description; rules by keyword; one-time upload of a file; login to the source; sending our calendar out as a feed.
