# ADR 0012: Text the server writes (audit log, mail, push, feedback)

Status: proposed · Date: 2026-12-03 · Reviewed by: privacy, security

## Context

The server composes German sentences that contain names and club words, and stores or sends them in plaintext:

- `audit_log.text`/`actor` («Person «Name» angelegt (Leitung)», «Login «x@y» nach 5 Fehlversuchen gesperrt»), `attendance_log.text`, `platform_audit.text`, built with `nameOf`, `sessionLabel`, `groupSessionLabel` in `audit.ts`.
- `mail_outbox.subject/text_body/html_body`: invites («<Vorname> hat dir ein Login … eingerichtet»), reset and verify mails with the recipient's name; bodies are kept after sending.
- Push: «Anwesenheit / 3 Anwesenheiten offen», «Leitung gesucht / Heute haben 2 Gruppen keine Leitung» (no names today, good) through FCM and APNs.
- `feedback.text`, `page_title`, `client`, and an optional `screenshot` (PNG/JPEG of the user's screen), readable by platform admins across clubs (`/platform/feedback`, `/feedback-export`).

Under decision 1 the server cannot write names any more, and these logs would otherwise be the largest plaintext leak.

## Decision

1. **Audit and attendance logs become structured**: `actor_member_id`, `action` code, `target` ids and a `detail` JSON of ids, codes and changed field names. The client renders the sentence after decrypting names. Free text that a user types into a log entry (none today) would be sealed.
2. **Platform audit** keeps text, because it describes platform actions on platform metadata (club created, admin added, grant opened); it must not contain member names.
3. **Mail**: subjects and bodies use only the recipient's own first name (which the sender's client supplies at invite time, sealed to nobody, sent once) or no name at all; no names of third persons («Ein Vereinsadmin hat dich eingeladen»). Bodies are deleted from `mail_outbox` 7 days after sending; only kind, status and timestamps stay.
4. **Push**: fixed texts and counts only (as today), or a body sealed to the device key (crypto spec §8) when a message needs content. Never a name in the clear.
5. **Feedback**: text is sealed to the platform support key **after** a visible notice that the platform team will read it; screenshots are opt-in per submission with a warning that they may show other people's data, and sealed the same way. Platform admins read feedback only in the web client. (Decided by the maintainers, 3 Dec 2026.)
6. **Lockout entries** name the account id, not the tried login string.

## Consequences

- The club's «Protokoll» page renders client-side; CSV export of the log moves to the client.
- Search in the log by person works on ids, then names are resolved locally.
