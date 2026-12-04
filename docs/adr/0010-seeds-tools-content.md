# ADR 0010: Seeds, tools and packet content

Status: proposed · Date: 2026-12-03 · Reviewed by: privacy, architect

## Context

- Seeds: fictional club «TV Musterdorf» (`seed/gymnasts.json`, `trainings.json`, `leiterplanung.json`), generator scripts in `tools/`.
- `tools/stv-elements/` scrapes the STV element catalogue from a logged-in browser session into `elements.json` with pictograms; the README already says the content is private and must never be published. The export is gitignored and not in the history (checked: no commit touches `seed/stv-elements/elements.json`, `*.dump` or `weisungen.pdf`).
- `weisungen.pdf` (STV Weisungen, copyrighted) lies untracked in the repo root as a local reference.
- `docs/nds/reference.md` was written from a friend's app, not from the BASPO specification; it says so itself.
- Staging and store scripts (`tools/staging.sh`, `android-staging.sh`, `ios-staging.sh`, `asc.mjs`, `feedback.mjs`) contain host names and account details suited to the internal repository.

Decision 6: AGPL-3.0 for everything. Decision 12: catalogue content stays club-side until the STV agrees in writing.

## Decision

1. Seeds and the seed generator go to the public repository; an anonymity scan in CI (list of forbidden strings kept in the internal repository, plus heuristics for e-mail addresses, phone numbers and AHV patterns) guards them.
2. **`tools/stv-elements/` does not go public.** It automates access to a members-only site; it moves to the internal repository. The public GeTu packet defines the catalogue **schema** and an import format; clubs import their own copy (as today).
3. `weisungen.pdf` leaves the checkout (internal reference storage, not any repository).
4. **NDS rules are checked against the official BASPO AWK specification and template** before the export is ported (phase 3); the check is an ADR addendum with the document versions.
5. **Licence check** in CI: every dependency's licence must be compatible with AGPL-3.0 (allow-list), and every packet content file carries a `LICENSE` or `SOURCE` note.
6. Staging and store scripts move to the internal repository; the public repository documents "build your own releases" generically (plan, running your own instance).

## Consequences

- The public GeTu packet is usable only with a club-supplied catalogue; the import UI must explain that.
- Contributors can run everything with the fictional seed.
