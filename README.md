# GeTu.club

Club management for Swiss youth sport, starting with Geräteturnen: training plan, coach planning, attendance, element catalogue and the J+S (NDS) export. Server, web app, Android app and iOS app, all in this repository. Licence: AGPL-3.0 for the code; the name, logo and app icons are reserved, see [`brand/LICENSE.md`](brand/LICENSE.md).

All examples and seed data use the fictional club «TV Musterdorf».

## Quick start

Needs Node with pnpm 10 and Docker (Compose).

- `pnpm install` (also enables the commit hook)
- `pnpm stack:dev`: dev stack with seed data at http://localhost:8080; mail lands in Mailpit at http://localhost:8025
- `pnpm stack:dev:reset`: wipe the dev stack and its database
- `pnpm stack:test-db`, then `pnpm test`: tests (they refuse any database but the test one)
- `pnpm build`

Dev login: any seeded e-mail `<firstname>@getu.test` (for example `lea@getu.test`) with the password `getu-dev`.

Android: `pnpm android:build`, `pnpm android:test`. iOS: see `docs/ios.md`.

## Documentation

The developer guide lives in `docs/` and builds with Zensical (`pip install -r requirements-docs.txt && zensical serve`). Start with `docs/index.md`. The API contract is `api/openapi.yaml` (v1, frozen) and `api/v2/openapi.yaml` (v2, bundled from `api/v2/*.yaml` and `packets/<id>/openapi.yaml` by `pnpm api:bundle`).

- Contributing: `CONTRIBUTING.md`
- Reporting a vulnerability: `SECURITY.md`
- Running your own instance: `docs/self-hosting.md`
