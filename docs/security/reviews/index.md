# Security reviews

Every review of the crypto specification and of crypto, auth, permission and migration code is published here, with its findings and how each was resolved. The first review of the crypto specification closes roadmap gate 1; it has not happened yet.

| Date | Topic | Verdict |
|---|---|---|
| 2026-12-19 | [libsodium spike (ADR 0018)](2026-12-19-libsodium-spike.md) | no blocker; three gates for M6.3 |
| 2026-12-22 | [J+S course by training time (ADR 0015, PR 2)](2026-12-22-js-course-time.md) | approve; two minor |
| 2026-12-22 | [Acting with a lower role (ADR 0022, PR 1)](2026-12-22-acting-role.md) | approve; two minor |
| 2026-12-22 | [Keys on the server (ADR 0020, PR 2a)](2026-12-22-keys-server.md) | pass after fixes; §6.4 older-epoch question open for PR 7 |
| 2026-12-22 | [Web client integrity (crypto spec §10)](2026-12-22-web-integrity.md) | pass after fixes (verify recipe takes its file list from the release) |
| 2026-12-22 | [Fields on the server, contract (ADR 0020, PR 7)](2026-12-22-fields-contract.md) | pass after fixes; §6.4 older epochs accepted, pay rates in Rappen |
| 2026-12-22 | [Fields on the server, implementation (ADR 0020, PR 7)](2026-12-22-fields-server.md) | pass after fixes; two minor open (person lock order, reseal 409 text) |
| 2026-12-22 | [Keys on Android and iOS (ADR 0020, PRs 4 and 5)](2026-12-22-keys-clients.md) | pass; Android has no device method yet (T9); open, test only: refill tests do not check the wrapped row, no screen test for the Android password-without-row text, shared vectors; spec §4.1, §4.2, §6.2, §6.3, §7 amended |
| 2026-12-22 | [Keys in the web (ADR 0020, PR 3, on `work/keys`)](2026-12-22-keys-in-the-web.md) | approve; `wrapCrk` minor withdrawn by the next review |
| 2026-12-22 | [Departing admin, escrow-off order (ADR 0021 on `main`)](2026-12-22-departing-admin.md) | pass with fixes; decision 3 replacement confirmed, current-admin rule for the reseal dropped, one server minor for PR 2 |
| 2026-12-22 | [Departing admin on the server (ADR 0021, PR 2)](2026-12-22-departing-admin-server.md) | pass with fixes; roster-key minor resolved; open: rotate keyed on entry kind (`role_changed` with new keys, `member_added` for a member), four test gaps; spec §6.3 amended |
| 2026-12-23 | [Departing admin on Android and iOS (ADR 0021, PRs 3 and 4)](2026-12-23-departing-admin-clients.md) | changes required on iOS: above-current epoch refused, warning skip checks no signature (two major); Android two minor; vectors and one test minor; spec §6.2 clarified |
