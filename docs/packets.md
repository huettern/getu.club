# Writing a sport packet

A sport packet holds what differs between sports: the resource types of a facility, the German terms, and the plan logic. Everything else belongs to the core. The GeTu packet is the only one today. Design: [ADR 0013](adr/0013-sport-packets.md).

## Layout today

```
packets/getu/
  package.json       @getu/packet-getu, builds with tsc
  manifest.json      id, resource types, German terms
  plan.ts            next and clashes: pure functions, no I/O, no clock
  plan.test.ts       runs the golden files and checks the manifest
  golden/            next.json and clashes.json: recorded inputs and expected outputs
  tsconfig.json      builds plan.ts to dist/
```

## The manifest

`manifest.json` has three parts:

- `id`: `getu`, lower case. The value a training stores in its `packet` field.
- `resourceTypes`: the codes `BA`, `RE`, `BO`, `SSB`, `SR` and `SP` in display order, each with `default`, the count a new facility gets.
- `terms.de`: a flat map from keys such as `resource.BA` to the German word.

The packet's test checks that every resource code has its `resource.<code>` term. The image copies the manifest, but no code reads it at run time yet.

## Plan logic

`plan.ts` exports two functions. They take codes and times only.

- `next(settings, last)`: the next `perSession` resource codes of the rotation, continuing after the last code of the group's previous session. It starts at the first code when there is none, and returns an empty list when the group has no settings, an empty rotation or `perSession` 0.
- `clashes(items, capacity)`: per date, facility and resource, the spans in which more planned group sessions use a resource than the facility has of it. A session's duration is split evenly into one block per resource. Touching block ends do not overlap. Each item carries a `who` value that the packet passes back unchanged.

## How the core calls it

- `apps/api/src/packets.ts` is the registry: one line per packet.
- `computeDiff` in `apps/api/src/plan.ts` calls the packet's `next` for each group session that gets resources.
- `findClashes` in `apps/api/src/plan.ts` groups the items by packet, calls the packet's `clashes`, and maps the result to the API's clash shape. `computeDiff` in the same file, `apps/api/src/schedule.ts` and `apps/api/test/seed.test.ts` call this wrapper, not the packet directly.
- A training with no `packet` uses `getu`.

## Tests and builds

- `packets/getu/plan.test.ts` runs each case in `golden/` against the functions. A changed output is a diff to review in the golden file.
- `apps/api/vitest.config.ts` maps `@getu/packet-getu` to `packets/getu/plan.ts`, so API tests run on the source and need no build.
- The `dev` script of `apps/api` builds the packet once, then starts the server. After you edit `plan.ts`, restart `dev`.

Known limit: the API checks clashes per packet, so two packets on one facility at the same time are not compared with each other (ADR 0013, decision 3). What comes later (packet migrations, the packet's part of the v2 contract, moving the core tables) is in [ADR 0014](adr/0014-core-packet-move.md).
