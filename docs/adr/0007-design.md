# ADR 0007: Design and brand

Status: proposed · Date: 2026-12-03 · Reviewed by: architect, swiss

## Context

`docs/wireframes/` holds 70 wireframes (`*.dc.html`, web, phone and Android variants), `brand/` holds the logo (direction «Ringe», gymnastics rings), icons including six apparatus icons, app icons, banners, Barlow, and generator scripts. `tokens.css` and `Tokens.swift` are generated from a design system file outside the repo. The palette is GeTu-specific (`petrol`, `slate`, `plum`); the logo shows gymnastics rings. TODO notes one design canvas that still holds real names and Play screenshots that show seeded names.

Decision 11 keeps the getu.club name and asks for a redesign for the multi-sport scope.

## Decision

1. **Keep the structure**: token names, text styles, spacing, radii, the house components and the wireframe flows for daily tasks.
2. **Redesign under the getu.club name**: a sport-neutral symbol (the rings go, or become one of several packet marks), a palette that keeps `petrol` as the brand colour but adds a packet accent per sport (from the study canvas), and packet icon sets (GeTu apparatus first, Polysport next, decision 10). The wordmark stays «GeTu.club».
3. **Anonymise first**: before any design file moves to a repository or a shared canvas, the anonymity scan (CI, ADR 0011) runs over it; the canvas with real names is fixed by hand now; Play screenshots are retaken with invented names.
4. **Wireframes of admin screens on phones** (`Admin-*-Android`, `P08-*-Android`, …) are archived, not redesigned (decision 4).
5. New screens needed by this plan get wireframes in phase 1 to 3: registration with the privacy agreement, key setup (passkey, recovery sheet), support grant dialog and log, «Im Browser verwalten», packet selection for a club, offer and age band.
6. Brand generator scripts and Barlow (OFL) can go to the public repository; the logo files are licensed separately (all rights reserved by Noah Huetter) unless the maintainers decide otherwise. AGPL covers code, not the brand.

## Consequences

- The design system file outside the repo should be exported into the internal repository so agents can regenerate tokens.
- A design brief for the redesign is a phase 2 deliverable.
