# Getting started

Needs Node with pnpm 10 and Docker (Compose). Android needs a JDK 17+ and the Android SDK; iOS needs Xcode and XcodeGen.

1. `pnpm install` (also enables the commit hook).
2. `pnpm stack:dev`: dev stack with the seed club at http://localhost:8080. Mail lands in Mailpit at http://localhost:8025.
3. Log in with any seeded e-mail `<firstname>@getu.test` (for example `lea@getu.test`) and the password `getu-dev`.
4. Tests: `pnpm stack:test-db`, then `pnpm test`. Android: `pnpm android:test`. iOS: `pnpm ios:test`.

`pnpm stack:dev:reset` wipes the dev stack and its database.

The docs build with `pip install -r requirements-docs.txt`, then `zensical serve`.
