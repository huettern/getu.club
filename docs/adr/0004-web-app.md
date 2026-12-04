# ADR 0004: Web app

Status: proposed · Date: 2026-12-03 · Reviewed by: architect, security, swiss

## Context

React 18, Vite 5, TanStack Query 5, React Router 6, about 10,500 lines (`apps/web/src`). Logic is in small, tested modules (`attendance.ts`, `leiterplanung.ts`, `pay.ts`, `planTable.ts`, `rules.ts`, `search.ts`, …) mirrored in Kotlin and Swift with the same test cases. House components `Select` and `Segmented`, no native `<select>`. Tokens in `tokens.css`, generated from the design system. The platform area (`/plattform`) is web-only already.

Problems: GeTu words hard-coded in components and logic; German only; API types written by hand (88 types in `api.ts`); no crypto layer; the CSP allows `'unsafe-inline'` styles (colour keys); the web build is served by the same host that stores the ciphertext, so the web app is the weakest link of the encryption promise.

## Decision

1. **Reuse with changes.** The web app becomes the full client: daily tasks plus all administration (decision 4): members, plan rules and generation, J+S courses, NDS export, pay, club settings, support grants, recovery, club export.
2. **Term catalogue**: every domain word comes from `t('term.participant.plural')`, resolved from the enabled packets' term files (`de`, later `fr`, `it`). Swiss rules stay (ss, du). UI chrome strings move to message files too, so French and Italian are a translation job later (decision 9).
3. **Crypto layer** `src/crypto/` built on libsodium.js (`libsodium-wrappers-sumo` for Argon2id), wrapping exactly the operations of the crypto spec. Keys live in memory and, for the session, in IndexedDB as non-extractable where possible (the account private key encrypted under the unlock key; never plaintext in storage). A `useSealed(field)` hook decrypts on read; writes seal before the request.
4. **Generated types** from the v2 contract (ADR 0002).
5. **Ported from the server**: NDS/AWK export and pay (ADR 0003), with the server's golden files.
6. **Release integrity** (threat model T1): reproducible build (pinned lockfile, `SOURCE_DATE_EPOCH`, no build-time timestamps in the bundle), Subresource Integrity on every script, a strict CSP without `unsafe-inline` for scripts, and the release hash published in the public repository's release notes and on a transparency page. A browser extension or a separate checker page can compare later; not in scope for v1.
7. **Theming**: tokens stay the only colour source; the redesign (ADR 0007) delivers a new token set. Training colours become a small fixed palette chosen per club in the client, stored as a token key.
8. Upgrade React 18 → 19 and Vite 5 → current in phase 2, before the port, as a separate PR.

## Consequences

- The web bundle grows by libsodium (about 200 KB gzip for sumo); load it lazily after login.
- Client-side search and sorting over decrypted data replace server sorting by name.
- The browser opened from a native app must unlock the club keys too; a passkey shared between app and browser keeps that to one tap (ADR 0008).
