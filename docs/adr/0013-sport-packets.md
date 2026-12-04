# ADR 0013: Sport packets

Status: proposed · Date: 2026-12-04 · Deciders: the maintainers · Reviewed by: architect, privacy

## Context

The plan of 3 December fixes three layers: a sport-neutral core (club, members, groups, schedule and facilities, plan, coach planning, attendance, calendar), a J+S module that is the same for every sport, and sport packets switched on per club. A club can run several packets that share members, facilities, the calendar and coach planning; a club with one packet never sees a sport picker. A packet supplies the J+S sport mapping, terms, facility resource types, plan logic, a catalogue schema, competition forms and validation rules. Plan logic stays a pure function (rules and existing rows in, diff out) on ids, codes and times, deterministic and golden-file tested. Native apps carry the daily tasks only. The element catalogue stays a club-side import (decision 12).

Today the GeTu parts sit in the core: `discipline` (global table), `hall.resources` with GeTu codes as the default, `training_group.rotation` and `per_session`, `group_session.disciplines`, the `element*` tables, and the rotation and clash rules inside `apps/api/src/plan.ts`. ADR 0001 lists the table moves; this record says where a packet lives and how it plugs in.

## Decision

1. **A packet is a folder and a workspace package**: `packets/<id>/`, package `@getu/packet-<id>`, added to `pnpm-workspace.yaml` and built with `tsc` like `apps/api`; the API image copies `packets/`. The web app imports it like any workspace package. Commits use the scope `packet-<id>:`. For GeTu:

    ```
    packets/getu/
      package.json
      manifest.json        id, resource types, terms, J+S mapping
      plan.ts              pure plan logic
      plan.test.ts         golden-file tests, inputs and outputs in golden/
      golden/
      migrations/          the packet's tables, numbered in the global sequence
      openapi.yaml         the packet's part of the v2 contract (ADR 0014)
      routineCheck.ts      validation rules (STV Weisungen), moved from apps/web/src with the v2 web port
    ```

2. **The manifest is one JSON file**, so the API, the web app, Gradle and Xcode read the same bytes:

    ```json
    {
      "id": "getu",
      "resourceTypes": [
        { "code": "BA", "default": 1 }, { "code": "RE", "default": 1 }, { "code": "BO", "default": 1 },
        { "code": "SSB", "default": 0 }, { "code": "SR", "default": 1 }, { "code": "SP", "default": 1 }
      ],
      "terms": {
        "de": {
          "packet": "Geräteturnen",
          "resource.BA": "Barren", "resource.RE": "Reck", "resource.BO": "Boden",
          "resource.SSB": "Schulstufenbarren", "resource.SR": "Schaukelringe", "resource.SP": "Sprung"
        }
      }
    }
    ```

    - `id`: lower-case letters only; it is the table prefix, the route prefix, the value in `club.packets` and `training.packet`, and the commit scope.
    - `resourceTypes`: ordered (the order `GET /disciplines` and the plan show); `code` is unique across all packets in the repository; `default` is the count a new facility gets. GeTu codes are upper case; storage converts in the move and v1 keeps its frozen spelling through a lookup at its edge (ADR 0001 decision 9).
    - `terms`: per language a flat map of key to word. `de` now; `fr` and `it` are added as further maps with the same keys. Keys are added with the code that reads them (`participant`, `participants`, `resource`, `resources` come with the v2 clients). A test checks that every language has the same keys and every resource code has its `resource.<code>`.
    - `js`: the J+S sport per age band (`{ "kids": …, "youth": … }`), values from the BASPO NDS sport list, added with the J+S module once checked against the specification (ADR 0010 decision 4).
    - The catalogue schema is the packet's migrations plus its import format (`ElementsFile`) in the packet's contract part; no content (decision 12).
    - Validation rules are code, not data: `routineCheck.ts` in the packet for the web; the native mirrors keep their test cases in step with it (CONTRIBUTING, parity rule).
    - Competition forms: none exist yet; designed in their own record when the first one is built.

    The move ships `id`, `resourceTypes` and the `de` terms above; nothing in the manifest is unread.

3. **Plan logic** is two pure functions per packet, on codes and times only (no names, no I/O, no clock):

    ```ts
    // packets/getu/plan.ts
    export type Settings = { rotation: string[]; perSession: number };
    /** Resource codes of a group's next planned group session, continuing after the codes of its last planned one. */
    export function next(settings: Settings | null, last: string[] | undefined): string[];
    /** Every span on one date in which more planned group sessions use a resource of a facility than the facility has. */
    export function clashes(items: ClashInput[], capacity: Record<string, Record<string, number>>): Clash[];
    ```

    They are today's `nextDisciplines` and `findClashes`, moved and renamed; the packet declares its own input and output types. The core `computeDiff` keeps sessions, slots, fill and rebuild, conflicts and the preview token, and calls the packet of each training (registry `apps/api/src/packets.ts`, one line per packet). Golden files in `packets/getu/golden/` hold input and expected output; a changed output is a reviewed diff. shortcut: each packet checks clashes only among its own trainings' group sessions, so two packets using one facility at the same time are not checked against each other; upgrade when two packets share a facility at once.

4. **Packet migrations** live in `packets/<id>/migrations/NNN_<id>_<what>.sql`. There is one number sequence across `apps/api/migrations/` and every `packets/*/migrations/`: the runner (`apps/api/src/db.ts`) reads all folders, sorts by file name and records the bare name in `schema_migration`, as today. A test fails on a duplicate number. A packet migration may refer to core tables created by lower numbers; a core migration never refers to packet tables (ADR 0001 decision 3). Every packet in the repository is installed in every database; `club.packets` switches it per club. A number is final once merged; a pull request that loses the race renumbers before merging.

5. **Server.** v1 is the GeTu API: its handlers in `apps/api/src` read and write `packet_getu_*` tables and always write `training.packet = 'getu'`. From v2, a packet's routes are a Fastify plugin in `packets/<id>/server.ts` under `/api/v2/packets/<id>/`, and only that plugin queries the packet's tables. `features.ts` grows one map, `PACKET_OF` (`elements` and `lists` belong to `getu`): a packet feature's route needs the packet in `club.packets` and the feature on, else 403 `feature_off`, as today.

6. **Contract.** A packet's part is `packets/<id>/openapi.yaml`, paths under the literal prefix `/packets/<id>/` (not a path parameter: every packet has its own schemas), bundled into the v2 contract (ADR 0014). Packet codes are plain strings in every schema, never enums, so a client never meets an enum value it cannot decode.

7. **Terms and resource types reach the clients compiled in**, from `manifest.json`: the web app imports it; the Android build copies it into the app's assets from Gradle (as it reads `api/openapi.yaml` today); iOS bundles it as a resource through a symlink (as it does the contract). A code a build does not know shows as the code itself. This starts with the v2 client ports; v1 clients keep `GET /disciplines`.

8. **No packet picker for one packet.** The API sets `training.packet` to the club's only packet. A club with several packets is asked once per training, in the web admin.

## Consequences

- `apps/api/src/plan.ts` keeps the sport-neutral diff; the GeTu rules and their tests move to `packets/getu/` without a change in behaviour.
- A second packet is a new folder, one registry line, one value added to the `club.packets` CHECK and the client builds that ship its screens.
- Packet words in web and native come from one file; the J+S sport mapping is added once the BASPO list is checked.

## Alternatives

- Terms and resource types served by the API: every app release already ships the packet's screens, so a fetch adds a cache and an offline gap and buys nothing. Rejected.
- Manifest as a TypeScript module: Gradle and Xcode cannot read it. Rejected; YAML would need a parser in four places. Rejected.
- Packet code under `apps/api/src/packets/`: the web app could not import it without reaching into the API. Rejected.
- One migration folder with packet files in it: the packet would not be one folder to read, review or leave out. Rejected.
