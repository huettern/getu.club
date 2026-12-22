# Review: keys in the web (ADR 0020 pull request 3), 2026-12-22

Brought onto `main` from the unmerged branch `work/keys`; the review was made against `work/keys` (code, spec and [ADR 0021](../../adr/0021-departing-admin.md) as they stood there), not against `main`. ADR 0021 as adapted to `main` was reviewed again in [departing admin](2026-12-22-departing-admin.md), which withdraws the open `wrapCrk` finding below and replaces the deletion of recovery-key wraps (round 2, «Checked without finding») with replacement in place.

Security agent, fresh session, two rounds. Checked against `docs/security/crypto-spec.md` 0.2 (§4.1 to §4.4, §6.2 to §6.4, §7, §10, §12), ADR 0020 (decisions 1 to 3, pull request 3 text), ADR 0021, `api/v2/crypto.yaml`, `api/v2/auth.yaml` and `crypto/vectors/v1/keys.json`.

- **Round 1** covered the uncommitted web change (`apps/web/src/crypto/`, `KeyBar.tsx`, `Schluessel.tsx`, the `apps/web` diff, `pnpm-lock.yaml`) and `Caddyfile`.
- **Round 2** covered the fixes and ADR 0021 on local branch `work/keys` (commit `9e3766d`), plus the server delta in `apps/api/src/crypto.ts` (the ADR 0021 rotation triggers, `missingWraps`, `DELETE /club/escrow`) and `apps/api/src/password.ts` (the hash worker pool).

## Verdict

**Approve.** No blocker or major finding remains. One minor finding is open: `wrapCrk` must follow the rule recorded after round 2 (below). The §10 build-integrity item is tracked as a gate before the R1 web release.

## Round 1 findings and resolution

| # | Where | Severity | Finding | Resolution |
|---|---|---|---|---|
| 1 | `Caddyfile:29` | blocker | The CSP had no `'wasm-unsafe-eval'`, so libsodium 0.8.4 (WebAssembly only) never loaded and no login or invite worked. | Fixed: `script-src 'self' 'wasm-unsafe-eval'`. Checked in headless Chrome: the built libsodium chunk loads under the new CSP and gives the same Argon2id output as Node (below). |
| 2 | `flow.ts` `escrowOff` | major | The escrow row was deleted first, and the only "unfinished" marker was a `localStorage` entry in one browser. | Fixed (ADR 0021 decision 3): the order is new `recovery_key` entry, wraps of every stored epoch, new epochs, and the row is deleted last. Resume reads server state (`escrowAt` against the latest `recovery_key` entry). Tested. |
| 3 | `flow.ts` `currentKeys`, `rotate`; `keys.ts` `openWrap` | major | Only current admins' signatures were accepted, so after an admin left, nobody could rotate (G3). Spec §6.2 «at that time» could not be implemented. | Fixed by ADR 0021: current epoch of scopes 1 to 3 needs a current admin; older epochs and 131 accept any admin key of the verified chain. `currentKeys` opens scope by scope, `rotate` needs no old key, and the server sets `rotate` on 1 to 3 when an admin leaves, is demoted or changes key. Tested on both sides. |
| 4 | `Schluessel.tsx` «Freigeben» | major | The admin signed roles and keys from the server's `todo` without seeing them. | Fixed: the roles being signed and an `s_pk` fingerprint are shown. Open part: minor 2 below. |
| 5 | `index.html`, `vite.config.ts` | major | §10 SRI, release digests and the verify page are missing. | Open, tracked as an R1 gate in TODO (no script `integrity` in the build). |
| 6 | `flow.ts` `run`, `unlockWithSheet` | minor | An unchecked password could become the new password row. | Fixed: only keys from `login` or `acceptInvite` re-add the row. |
| 7 | `KeyBar.tsx` `UnlockForm` | minor | The sheet field was unreachable after `recoveryNeeded`. | Fixed. |
| 8 | `roster.ts` | minor | Entry field types were not checked. | Fixed: `shapeOk` checks the field set, hex lengths, uuid, known roles, and the `recovery_key` shape. |
| 9 | `keys.ts` | minor | The nonce test hook was live in release builds. | Fixed: the hook is honoured only under `MODE === 'test'`. |
| 10 | `store.ts` | minor | Secrets were dropped without being zeroed. | Fixed: `memzero` on every state change that drops them. |
| 11 | `keys.test.ts` | minor | The escrow self-test did not open the box. | Fixed. |

The spec changes asked for in round 1 are in the spec and ADR 0021: §6.2 signer rule, §6.4 triggers, §7 club sheet encoding and `scalarmult_base` check, §7 escrow-off order.

## Round 2 findings

- `docs/adr/0021-departing-admin.md:65`, spec §6.2: minor: integrity of older-epoch keys planted by a former admin together with the server. Resolved in the spec and the threat model: §6.2 now records the integrity residual, and the M6.3 notes below became normative text there. §6.4 says the reseal and the wraps to a new club recovery key take an older-epoch key only from a wrap a current admin signed, and threat model T22 and §9 record the residual. ADR 0021's residual-risk line still needs the same text; the security agent does not edit ADRs.
- `apps/web/src/Schluessel.tsx:95`: minor: no screen showed members their own fingerprint. Fixed in `7f88bfa`.
- `apps/web/src/crypto/flow.ts:268`: minor, open: `wrapCrk` opens the source wrap through `tryOpen`, which accepts a former admin's signature for an older epoch, against spec §6.4/§7 as amended. Fix: open the source wrap with `adminKeys(c.roster)` only, the current-admin rule, and skip epochs that do not open. Add a test where a former admin's older-epoch wrap gets no recovery-key wrap.

## Notes for M6.3

The two round-2 notes are now spec text: §6.2 says a client seals only with the current epoch's key from a current admin's wrap. The escrow-off resume from server timestamps remains accepted under the §10 non-goal.

## Checked without finding (round 2)

- Server rotation triggers: they use the roster before the entry, `member_removed`, `role_changed` without `club_admin`, or `key_changed` of an account that was a club admin. A coach's key change does not trigger them (tested). A replacing `recovery_key` deletes the recovery wraps and sets `rotate` in the same transaction.
- `DELETE /club/escrow`: deletes the row and writes the audit entry, nothing else.
- `missingWraps`: admins only; computed from roster-current keys and current-epoch wraps. The client wraps only to the roster's `x_pk` and never uses a key from the list.
- Hash worker pool:
  - Argon2id runs off the event loop;
  - past a global cap of 16 a request gets 429;
  - a dead worker fails its own jobs, frees their slots and is replaced (tested);
  - error strings carry no key material;
  - an unknown account, a legacy hash and a wrong key still cost the same hash work (dummy verifier in `auth.ts`).
- Wrap check in the client: `writing` is true only for scopes 1 to 3 at the server's current epoch. `pastAdminKeys` holds every `s_pk` the chain listed with `club_admin` (not after `member_removed`), plus the current admins'.
- `CSP` keeps `default-src 'self'`, adds only `'wasm-unsafe-eval'`, and allows no `'unsafe-eval'` and no inline script.
- Rebase onto `origin/main`: `044_account_keys.sql` becomes `045`. The file names nothing by number, so that does not matter for crypto. ADR 0022 acting roles lower a session's roles only: an admin acting as coach gets 403 on admin key routes and coach scopes from `GET /club/keys`, which is fail-safe. Entitlement checks for wraps read `person.roles`, not the session.

## Test runs (round 2, worktree of `work/keys` at `9e3766d`)

```
web:  ✓ src/crypto/flow.test.ts (11 tests)
      ✓ src/crypto/vectors.test.ts (23 tests)
      ✓ src/crypto/keys.test.ts (37 tests)
      Test Files  38 passed | 1 skipped (39)   Tests  311 passed | 8 skipped (319)
      (skipped: routineCheck.test.ts and 2 cases of elementSearch.test.ts, unrelated to crypto)
api:  ✓ test/crypto.test.ts (27 tests)   Tests 27 passed (27)   (running test database, per-test schema, no reset)
vectors: v1/primitives.json matches the generator; v1/keys.json matches the generator
chrome:  built chunk libsodium-wrappers-*.js under the Caddyfile CSP:
         SODIUM_OK 1.0.22 eb70621ddcc18e8006d5605c72d8712b03493b3ed8f7259b53402ecabbadd9e3
         Node reference, same input:  eb70621ddcc18e8006d5605c72d8712b03493b3ed8f7259b53402ecabbadd9e3
```

Not covered: a browser walk of the flows through Caddy against the API, and Argon2 timing on a phone.
