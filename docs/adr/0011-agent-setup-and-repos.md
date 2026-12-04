# ADR 0011: Agent setup, repositories and git flow

Status: proposed · Date: 2026-12-03 · Deciders: the maintainers · Reviewed by: coordinator

## Context

Today: `CLAUDE.md` (orchestrator rules, machine paths such as `JAVA_HOME` and the adb path), `AGENTS.md` (Ponytail ruleset plus project rules), two agents (`coder` Sonnet, `tester` Haiku), a `commit-msg` hook enforcing scoped atomic commits, `docs/TODO.md` for open work, hand-over notes gitignored. One maintainer, 283 of 285 commits by that maintainer. The git history and app ids name the real club.

Decisions 6, 7, 13 and 14: AGPL-3.0, GitHub, a monthly ceiling with the maintainers approving crypto, auth, permissions and migrations, crypto review by Claude only.

## Decision

1. **Two repositories on GitHub**: `getu.club` (public, AGPL-3.0, fresh history from a squashed import after the anonymity scan) and `getu.club-internal` (private: `.claude/`, `CLAUDE.md`, ops, runbooks, store tooling, app ids, the public repo as submodule `code/`). The current private repository stays as the archive.
2. **Agent roster as in the plan**, with one change from decision 14: the `security` agent (Opus, high effort, fresh context) is the only reviewer of cryptography. To compensate for the missing outside review it must (a) review against the written spec and test vectors, never against the implementation author's explanation, (b) run in a separate session from any agent that wrote crypto code, (c) publish its findings in `docs/security/reviews/` in the public repository, so outside readers can check them.
3. **CODEOWNERS**: the maintainers own `crypto/`, `**/auth*`, `**/migrations/`, `**/permissions*`, `docs/legal/`; reviewer agent on everything.
4. **Usage ceiling**: a monthly ceiling set by the maintainers in the internal settings; a hook writes per-PR usage (agents, models, tokens) to the PR description; the coordinator stops at 80% of the ceiling and asks.
5. **Keep** `AGENTS.md`'s Ponytail rules, the commit hook (now also in CI), and the TODO convention. Machine paths leave `CLAUDE.md` for a per-user, gitignored `CLAUDE.local.md`.
6. **Git flow** as in the plan: short branches, rebase merge, signed commits, calendar version tags for server and web, release branches for mobile.

## Consequences

- No agent can merge crypto, auth, permissions or migration changes without the maintainers.
- The public repository has no agent material, so contributors without Claude are not disadvantaged.
