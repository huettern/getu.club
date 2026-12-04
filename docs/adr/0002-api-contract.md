# ADR 0002: API contract

Status: proposed · Date: 2026-12-03 · Reviewed by: architect · Timing, file layout and v2 renames: [ADR 0014](0014-core-packet-move.md)

## Context

`api/openapi.yaml` (OpenAPI 3.1, 4,581 lines, 108 paths, 142 operations, about 104 schemas) is the single contract. Good: contract first, `application/problem+json` with stable `code` values (`validation`, `feature_off`, `club_required`, `login_locked`, …), and `features.ts` refuses to start when a route is not classified, while `features.test.ts` compares the route list with the contract. iOS reads the same file through a symlink and generates its client with swift-openapi-generator; Android generates with openapi-generator (Kotlin).

Problems:

- One file for everything; GeTu names in paths (`/gymnasts`, `/disciplines`, `/elements`, `/element-lists`) and in enums (`DisciplineCode`).
- Nullable forms (`type: [string, 'null']`) and the one `oneOf` (`createGymnast`) break the generators: iOS sends five bodies by hand (`shortcut:` in `ApiClient.swift`), Android has `CreateGymnastRaw` and `RawApi.setUntil`, and `PATCH /calendar/{id}` cannot send null.
- Released Android builds crash on an unknown enum value (the SSB case); there is no minimum client version.
- The web app does not generate from the contract at all: `apps/web/src/api.ts` declares 88 types by hand, so drift is caught only by tests.
- Every response returns plaintext names; under the encryption design most of them become ciphertext envelopes.

## Decision

1. **`/api/v2`**, split into one file per module (`core/`, `js/`, `platform/`, `packets/getu/`, `crypto/`), bundled with Redocly CLI; the file layout (`api/v2/*.yaml` plus `packets/<id>/openapi.yaml`, bundled into the committed `api/v2/openapi.yaml`) is ADR 0014 decision 11. v1 stays served unchanged until the maintainers retire it (ADR 0014 decision 3).
2. **Generator-safe subset**, checked by a lint rule in CI: no `oneOf`/`anyOf`/`not`; nullable only as `nullable` properties that are **not required** (absent = unchanged, explicit `null` = clear, documented once), PATCH bodies as separate schemas per operation; enums are **open** for clients (`x-extensible-enum`), and every client decodes unknown values to an `unknown` case.
3. **Web generates too**: `openapi-typescript` produces the types; the hand-written types in `api.ts` go away.
4. **Encrypted fields have one schema**, `Sealed` (string, base64url of the envelope in crypto spec §5), and a sibling `x-data-class` annotation on every property (`meta`, `structure`, `club_words`, `personal`, `js`). The privacy agent checks that every new property has one.
5. **Minimum client version**: every client sends `X-Client: <platform>/<version>`; the server answers `426 client_outdated` with the store link when a build is below `minClientVersion` (platform setting). Breaking changes follow expand, migrate, contract.
6. **Packet routes** live under the literal prefix `/api/v2/packets/<id>/` (one prefix per packet, not a path parameter) and are switched by `club.packets`, the same way `features.ts` switches features today (ADR 0013).
7. Keep problem codes stable across v1 and v2; new codes only for new cases (`client_outdated`, `privacy_acceptance_required`, `key_setup_required`, `grant_expired`).

## Consequences

- Removes the five iOS and two Android hand-written bodies.
- Generation for three languages becomes a CI step; a contract change that breaks one generator fails the PR.
- `features.ts` grows a packet dimension; the startup check stays.

## Alternatives

- GraphQL or tRPC: would drop the native generators that work today. Rejected.
- Keep one file: works for one maintainer, not for parallel agents editing different modules. Rejected.
