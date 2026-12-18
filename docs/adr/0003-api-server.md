# ADR 0003: API server

Status: proposed · Date: 2026-12-03 · Reviewed by: architect, security, reliability

## Context

Fastify 5 on Node 22, plain SQL through `pg`, about 4,700 lines of source and 5,600 of tests (`apps/api`). Strong points:

- `db.ts`: a request scope in `AsyncLocalStorage`, `SET LOCAL app.club_id` per transaction, a proxied pool so route code cannot forget the club; separate owner and `getu_app` connections; the environment marker check before any migration.
- Pure, tested planning functions (`plan.ts`, `rules.ts`), golden CSVs for the NDS file, a mail outbox with retry, an audit log written in the same transaction as the change, timing-equalised login with lockout.
- Ajv with `removeAdditional: false, coerceTypes: false`: unknown properties are rejected, not stripped.

Problems found:

| # | Finding | File | Severity |
|---|---|---|---|
| S1 | `getu_app` holds `UPDATE`/`DELETE` on `audit_log` and `attendance_log` (granted by `014` for all tables); only `platform_audit` has them revoked. "Append only" is a convention, not a guarantee. | `014`, `019` | medium |
| S2 | `ALTER DEFAULT PRIVILEGES … GRANT SELECT, INSERT, UPDATE, DELETE` gives `getu_app` full rights on every future table, global ones included; `feedback_api_key` had to revoke them by hand. | `014` | medium |
| S3 | `trustProxy: true` unconditionally. Safe only while Caddy is the sole entry; rate limits and lockout audit use `req.ip`. | `app.ts` | low; fixed: `TRUST_PROXY` (ADR 0009 decision 2) |
| S4 | Rate limits and reset throttles are in-process maps (marked `shortcut:`), reset on restart. | `auth.ts` | low (one instance) |
| S5 | scrypt with Node defaults (N=16384, r=8, p=1), parameters not stored in the hash string; no upgrade path. | `password.ts` | low; superseded by ADR 0008 |
| S6 | Full-database `pg_dump` downloadable over HTTP by any platform admin (`GET /backups/:name`), plaintext. | `system.ts`, `backup.ts` | high under the encryption goal |
| P1 | Server-written German text with names: audit entries (`«Name» angelegt`), mail bodies, push texts, lockout audit with the tried login. | `audit.ts`, `mail.ts`, `auth.ts` | see ADR 0012 |
| P2 | `nds.ts` and `pay.ts` compute the AWK file and pay from names and J+S numbers on the server. | `nds.ts`, `pay.ts` | must move to client |
| R1 | Three tests fail on a clean tree (date dependent): `hardening.test.ts` (2), `slots.test.ts` (1). | tests | medium |
| R2 | Backup timer, reminder worker and mail worker assume one process (marked). | `backup.ts`, `reminders.ts` | low |
| R3 | Migrations run at API start as owner; a failing migration takes the API down. Acceptable for one instance, needs the expand/contract discipline. | `db.ts` | low |

## Decision

1. **Reuse the server**, with these changes:
   - Keep `db.ts`'s scope design and the two connections unchanged.
   - Revoke `UPDATE, DELETE` on all log tables from `getu_app`; replace the blanket default privileges with explicit grants per table in each migration, checked by a test that lists every grant (S1, S2).
   - `trustProxy` set to the proxy's network only, from config (S3, fixed: `TRUST_PROXY`, ADR 0009 decision 2).
   - Inject a clock (`now()` parameter or a `Clock` in the request context) everywhere dates are compared; fix the three failing tests by fixing the clock, not by changing expected values (R1).
2. **Server keeps rules on ids, codes and times**: plan generation, clash checks, slot claim, release and the 48-hour rule, reminder timing, role checks, feature and packet switches. It never needs a name to decide.
3. **Moves to the web client** (P2): AWK/NDS file building (`buildAwk`, `formatAwk`, `baspoMinutes`, warnings) and pay calculation. The server returns the pseudonymous rows (member ids, group activity ids, dates, durations, functions) and encrypted J+S numbers; the web client decrypts and builds the file. The existing golden CSVs move with the code and must pass in the browser test runner.
4. **Backups** (S6): the HTTP download of whole-database dumps is removed. Platform backups are encrypted to an offline backup key (age, X25519) on the host and copied off-site; restore is a CLI runbook. A club gets its own decrypted export from the web client (crypto spec §9).
5. **Server-written text** is reworked per ADR 0012.
6. Keep the single-instance shortcuts (S4, R2) but move the counters to a Postgres table when a second instance is ever planned; documented in the reliability runbook.

## Consequences

- The server shrinks: `nds.ts`, most of `pay.ts` and the text builders in `audit.ts` go.
- Plaintext search on the server is gone; the clients search decrypted data (hundreds of rows per club).
- A misbehaving platform admin can no longer download club content; what remains visible is listed in the threat model.
