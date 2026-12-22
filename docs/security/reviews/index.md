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
