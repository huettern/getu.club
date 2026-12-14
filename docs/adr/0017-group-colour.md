# ADR 0017: Colour per group

Status: proposed · Date: 2026-12-14 · Deciders: the maintainers (approve migrations) · Noah approved the design and the migration with changes on 2026-12-14 (section «Decided by Noah») · To review: privacy (new column), reliability (migration), security (a user-chosen value ends up in style attributes), swiss (labels)

## Context

- The redesign (brand book, 3 December 2026) retired the per-training colour.
    - `training.color` (`petrol`, `slate`, `plum`, migration `003`) is no longer shown; clients colour a training by its sport (`--sport-getu`).
    - The column goes with the v1 contract migration (ADR 0014 decision 3).
- Noah wants a colour per group (Gruppe) instead.
    - A training usually has one to a few groups.
    - A coach sees the groups of several trainings in the plan, in Leiterplanung and in Anwesenheit.
- Brand rules:
    - `petrol` is the brand and never marks content.
    - Sport colours (`sport-*`) mark sports: tile fills and a small **square** marker before a sport's name.
    - `amber`, `present` and `absent` are states.
    - Clubs get no accent colour, and there is no pink or plum.
    - No state is shown by colour alone.
- v1 is frozen (ADR 0014 decisions 4 and 11): it stays exactly as released.
- v2 is not yet in production, so changing v2 costs no expand and contract on the wire.
    - Web, Android and iOS generate their clients from the v2 bundle.
    - Native admin screens are dropped (ADR 0014 decision 11), so groups are edited on the web only.

## Decided by Noah (2026-12-14)

1. Four named colours (violet, olive, stone, wood), plus a free colour of any RGB value.
2. The native apps get the dots in the same change as the web.
3. The training colour leaves the v2 contract now. v1 keeps it until it is retired. The `deprecated` mark that was added to the frozen v1 contract is reverted.

## Decision

### 1. Where the group colour shows

The group colour is a **round dot** (10 px, the size of the sport square `.sq`) with a 1 px ring in `line`, placed right before the group name, with a 4 px gap (`space-1`) to the name on all clients.

- The name is always next to the dot, so the colour never carries information alone.
- The round shape keeps it apart from the square sport marker.
- The ring keeps a very light free colour visible. Every dot gets it, named ones too, so all dots look the same.

Where it shows:

- **Trainingsplan**: before each group name in the plan table and on the plan cards (web, Android, iOS).
- **Leiterplanung**: before the group name of each open or held slot (web, Android, iOS).
- **Anwesenheit**: before the group name in each group's header. The attendance tiles keep their sport fill.
- **Admin (web)**: in the group table, a «Farbe» column where the colour is chosen (decision 5).

Where it does not show:

- On a sport-coloured fill (the next-training tile on Heute).
- In exports, mails, pushes and the plan preview.

Chips and missing values:

- Where a client already shows a group as a chip, it may use the soft tint as the chip's background, with `ink` text and the dot inside. The soft tint is not a token until the first chip that needs it adds one.
- A group with no colour (null) shows no dot.
- A value the client does not recognise (decision 3) also shows no dot. Nothing else changes.

### 2. Palette

`GroupColor` is one of four named keys or a free colour.

**Named keys.** Each has one token in `brand/tokens.json`, `group-<key>`: the dot. Four tokens in all (`group-violet`, `group-olive`, `group-stone`, `group-wood`).

- The soft tint (the chip background) is the strong colour at 15 % on white, the same rule as the sport softs. It is not a token. The first chip that needs it adds `group-<key>-soft`.

The strong colour is for the dot only, never for text, so the target is 3:1 on both surfaces (WCAG 1.4.11).

| Key | UI label | strong | on surface #f2ede3 | on surface-raised #fff | soft | ink on soft | dot on soft |
|---|---|---|---|---|---|---|---|
| `violet` | Violett | #5b3f99 | 6.9 | 8.0 | #e6e2f0 | 12.8 | 6.3 |
| `olive` | Oliv | #6f7a10 | 4.0 | 4.7 | #e9ebdb | 13.5 | 3.9 |
| `stone` | Stein | #77726a | 4.1 | 4.8 | #ebeae9 | 13.5 | 4.0 |
| `wood` | Holz | #7f4c2a | 6.1 | 7.1 | #ece4df | 13.0 | 5.6 |

- **Contrast**: WCAG 2 relative-luminance ratios, with ink #22201c.
- **Colour blindness.** Simulated with Machado 2009 at full severity, compared in CIELAB. The smallest distance ΔE between any two keys:
    - normal vision: 32 (stone and wood);
    - protanopia: 25 (stone and wood);
    - deuteranopia: 20 (olive and wood);
    - tritanopia: 6 (olive and stone). This pair can merge, but tritanopia is rare, and the name next to the dot covers it.
- **Lightness**: violet and wood are dark, olive and stone are light.
- **Kept clear of the reserved colours**: no petrol or teal, no green, no orange or red, no pink or plum.
    - `wood` is the closest to a sport colour: `sport-polysport`, at ΔE 20.

**Free colour**, any `#rrggbb`:

- The **soft tint is derived in the client** with the same formula as the named soft tints: per channel `round(255 + (c − 255) × 0.15)`.
- **Contrast is not enforced** on free colours: the ring and the name keep them readable.
    - The `line` ring is only 1.3:1 on `surface`, so it marks where the dot is but guarantees no contrast.
- The admin picker says so in its hint: «Eigene Farben können schlecht sichtbar sein.»
- A free colour may duplicate a sport or state colour. Noah accepts that: the round dot and the name tell them apart.

**Brand book.** It gets a bullet under «Colour»: «Group colours mark a group with a round, ringed dot before its name: one of `group-*`, or a colour the club picks. They are never a fill, a button or text.»

### 3. Contract (v2 only)

The change goes to `api/v2/core.yaml`, and `pnpm api:bundle` regenerates `api/v2/openapi.yaml`. v1 is unchanged.

```yaml
# components/schemas
    GroupColor:
      type: [string, 'null']
      pattern: '^(violet|olive|stone|wood|#[0-9a-f]{6})$'
      description: >-
        One of the keys `violet`, `olive`, `stone`, `wood` (clients map them to the `group-<key>` tokens) or a free
        colour as lower-case `#rrggbb`. Clients show a round dot before the group name, never the colour alone, and
        show no dot for null or for a value they do not recognise. Null: no colour (ADR 0017).
# GroupBase.properties (not in required)
        color: { $ref: '#/components/schemas/GroupColor' }
# GroupSession.properties.group.properties (not in required)
            color: { $ref: '#/components/schemas/GroupColor' }
# AttendanceDay.properties.groups.items.properties.group.properties (not in required)
                  color: { $ref: '#/components/schemas/GroupColor' }
# POST /trainings/{id}/groups body, and PATCH /groups/{id} body
                color: { $ref: '#/components/schemas/GroupColor' }
```

**Bodies.**

- `createGroup` gets the sentence «`color` defaults to null (no colour).»
- `patchGroup` follows the null rule of the `info` description: absent leaves the colour unchanged, and `null` clears it.

**Where the colour reaches the client.**

- `Group`, `GET /groups`, `/trainings`, `/plan`, the board, the open slots and `GET /attendance` carry it through the three schemas above.
- `BoardEntry.myConflict.group`, `Tasks`, `PlanItem` and `Einsatz` stay without it.

**Key or hex, inside the generator subset.** The schema is a nullable string with a pattern. There is no `oneOf` and no `enum`, so the subset lint passes.

- The bundle already has a nullable string with a pattern: `NullableDifficulty` and `NullableSha256` in `packets/getu/openapi.yaml`. The Kotlin, Swift and TypeScript generators in this repo handle that shape.
- Each generator produces a plain optional string and does not enforce the pattern.
- The server enforces the pattern, and the clients re-check it before use (decision 4).
- The value set is closed with a pattern rather than `x-extensible-enum`, because a free colour is not a set member.

**Training colour leaves v2.**

- `TrainingColor` is deleted from `api/v2/core.yaml`.
- `color` is removed from `Training` (property and `required`), from `SessionBase.training` (property and `required`) and from `PlanItem` (property and `required`).
- `color` is removed from the `createTraining` and `patchTraining` bodies, and from the `createTraining` description («`color` to `petrol`»).
- A v2 body that still sends `color` gets 400 `validation` (`additionalProperties: false`).

**Training reference `TrainingRef`.** The v2 contract names the inline training reference `TrainingRef` ({id, name}). It is used by `SessionBase.training`, by the group training in `AttendanceDay` and by the affected-sessions items. Without the training colour these inline objects were identical, and the Kotlin generator then gave them an unreadable name, so they share one named schema.

**v1** stays exactly as released, `TrainingColor` included. The `deprecated: true` and the changed description, added in commit `fb937d7`, are reverted. That revert is part of this change.

### 4. Server and clients

**Validation** follows the style of `apps/api/src/rules.ts`, v2 only, like `rotation` is v1 only:

- `const groupColor = { type: ["string", "null"], pattern: "^(violet|olive|stone|wood|#[0-9a-f]{6})$" }`;
- `groupProps` gets `...(v2 ? { color: groupColor } : {})`;
- `groupCols` gets `color: "color"`.

Anything else gives 400 `validation`: upper case, `#fff`, a value with spaces or a trailing newline, `url(…)`. The database CHECK (decision 6) applies the same pattern, so no other write path can store anything else.

**Reads.**

- `loadGroups` selects `g.color`, and `groupToWire` (`codes.ts`) drops `color` on v1.
- The group objects in `schedule.ts` (`json_build_object`, line 35) and in `attendance.ts` add `'color', g.color`, and drop it on v1.

**Training colour on v2.**

- `loadTrainings` (`rules.ts`), the `training` object of `SessionBase` (`schedule.ts`, line 24) and the plan preview items (`plan.ts` / `planning.ts`) drop `color` on v2 at the edge.
- The v2 training create and patch schemas leave out `color`. A new training still gets the column default `petrol`, which only v1 reads.
- v1 keeps everything, and the v1 golden test proves it (ADR 0014 decision 7).

**Audit**: no new action. The existing `group.create` and `group.update` lines name the changed fields (`fields(...)`, «Farbe»).

**Clients.** Each client maps the value in one function:

- a known key gives its tokens;
- a value matching `^#[0-9a-f]{6}$` is used as is, with the derived soft tint;
- anything else gives no dot.

The web applies a colour only through that function, as a `style` property value, never by building CSS or markup from it.

### 5. Who sets it, and where

- head_coach or club_admin set the colour: the same roles as for creating and changing a group. Coaches only see it.
- It is set on the web only, in the admin group table (`admin.tsx`): a «Farbe» column with a collapsible picker per row. The admin has no group dialog.
- The picker is a radio group labelled «Farbe»:
    - the options are «Keine», the four named colours (Violett, Oliv, Stein, Holz) and «Eigene Farbe»;
    - each option is a 24 px ringed dot followed by its label, in a 48 px row;
    - «Eigene Farbe» opens the native `<input type="color">`, which always yields lower-case `#rrggbb`, and its dot shows the chosen colour;
    - the selected option is shown by the radio state, not by the colour.
- A new group starts with «Keine».
- There is no automatic colour for new groups and no club-wide default.

### 6. Migration and releases

The migration is `apps/api/migrations/041_group_color.sql`. It is a core migration, because `training_group` is a core table.

```sql
-- Colour per group (ADR 0017): a key or a free colour. Nullable without default: existing groups, and groups the previous release creates, have none.
-- The value ends up in style attributes, so the CHECK admits nothing but this pattern.
ALTER TABLE training_group ADD COLUMN color text CHECK (color ~ '^(violet|olive|stone|wood|#[0-9a-f]{6})$');
COMMENT ON COLUMN training_group.color IS 'class: structure';
```

| Step | Ships in | Schema | Wire | What old apps see |
|---|---|---|---|---|
| Expand | the next server release (on its own, or with the v2 expand release) | `041`: nullable column with CHECK | v2: optional `color` on the three group schemas and in the group bodies; training `color` gone from v2; v1 unchanged | released v1 Android builds: no change |
| Migrate | the same change: the web picker and the dots on web, Android and iOS | none: no backfill, every group starts with no colour | none | v2 test builds made before the change ignore the group `color`; they fail to decode `Training`, `Session` and the plan preview, because the required training `color` is missing (below) |
| Contract | group colour: none. Training colour: the column goes with the v1 contract migration (ADR 0014 decision 3, internal TODO «v1 contract release») | `training.color` dropped then | v1 then answers 426 | get 426 `client_outdated` |

**Training colours are not mapped.**

- Every training has `petrol` (the default), `slate` or `plum`: `petrol` is the brand, `plum` is banned and `slate` is retired.
- Copying a training's colour to its groups would give every group of the training the same colour.
- Groups therefore start with no colour, and the head coach sets them once on the web.

**v2 test builds.** Removing a required field from v2 breaks test builds made before this change, on staging only.

- No v2 build is in a store, so there is no minimum-version step.
- The coordinator installs fresh builds with `pnpm android:staging`, and with `pnpm ios:staging` once it exists, right after the server deploy.

**Rollback**: redeploy the previous tag.

- That tag never names `training_group.color`, and its group inserts leave it NULL.
- Colours set in the new release stay in the table and show again after the next deploy. No data is lost.
- The previous tag sends the training `color` again on v2. The new clients ignore it, because unknown keys are ignored as with `skipped` in ADR 0016.

**Minimum client version**: unchanged.

**Lock**: adding a nullable column without a default changes only metadata. The CHECK scans `training_group` (a few dozen rows) under the short ACCESS EXCLUSIVE lock. No quiet-hour window is needed.

## Data classes

| Column / field | Meaning | Class | Retention |
|---|---|---|---|
| `training_group.color` / `GroupColor` | the display colour of a group (key or `#rrggbb`), set by head_coach or club_admin | structure | lives with the group |

- The colour is not personal: it describes a group, not a person, and the server sends it only to members of the club.
- `docs/privacy/data-inventory.md`:
    - gets the row above;
    - its `training.color` row becomes «v1 only; not in v2».

## Alternatives

- Reuse `training.color` per group (`petrol`, `slate`, `plum`): breaks the brand (petrol is the brand, plum is banned). Rejected.
- A group colour as a tile fill instead of the sport colour: breaks «sport colours mark sports». Rejected.
- `oneOf` of a key enum and a hex pattern: outside the generator subset. Rejected.
- Two fields (`colorKey`, `colorHex`): two nullables, and a rule about which one wins, for one value. Rejected.
- Enforce contrast on free colours (refuse light picks): Noah chose the ring and the name instead. Rejected.
- Any CSS colour (`rgb()`, names, three-digit hex): the value lands in style attributes, and only a strict pattern is safe. Rejected.
- Assign the next free colour automatically on create: colours would shift when groups move. Rejected.
- Non-null with a default key: every existing group would get the same dot. Rejected.
- Keep the training `color` in v2 until v1 retires: once a v2 app is in a store, removing it would need expand and contract under the minimum client version. Rejected (Noah).

## Tasks for coders

1. **Contract** (mechanical, Haiku, or the coordinator).
    - Owns `api/v2/core.yaml` and the bundle `api/v2/openapi.yaml`.
    - Applies decision 3: `GroupColor` and its five references, the `createGroup` sentence, and the training colour removal.
    - The v1 revert in `api/openapi.yaml` is already in the working tree (architect).
    - Check:
        - `pnpm api:bundle` leaves the bundle current;
        - `npx --yes @redocly/cli@1 lint api/openapi.yaml` and `… lint api/v2/openapi.yaml` pass, with the subset lint;
        - `git diff fb937d7~1 -- api/openapi.yaml` is empty.
2. **API** (coder-api, Sonnet).
    - Owns `apps/api/migrations/041_group_color.sql`, `apps/api/src/rules.ts`, `codes.ts` (`groupToWire`), `schedule.ts`, `attendance.ts`, `plan.ts` / `planning.ts` (v2 edge only), and their tests in `apps/api/test/`.
    - Tests:
        - group `color`: create with a key, with `#a1b2c3` and without; patch to a key, to `null`, and absent (unchanged);
        - 400 `validation` for `plum`, `#A1B2C3`, `#fff`, `"#a1b2c3\n"` and `red; background:url(x)`;
        - a direct `UPDATE` with a bad value fails the CHECK;
        - 403 for role coach;
        - group `color` in v2 `GET /groups`, `/plan` and `/attendance`;
        - training `color` absent from v2 `/trainings`, `/plan` and the plan preview;
        - 400 for a v2 `createTraining` body with `color`;
        - the v1 golden answers unchanged, and the class-comment test.
    - Check: `pnpm stack:test-db && pnpm test`, `pnpm build`.
3. **Web** (coder-web, Sonnet).
    - Owns `brand/tokens.json` (the four `group-*` tokens of decision 2 with their usage text) and `apps/web/src/tokens.css` (regenerated by `node brand/scripts/tokens.mjs`).
    - Owns `apps/web/src/app.css` (a round `.gdot` with a 1 px `line` ring, next to `.sq`) and a small `groupColor.ts` (key or hex to colour and soft, else none) with its unit test.
    - Owns `admin.tsx` (the picker), `planTable.ts`, `TrainingCard.tsx`, `Board.tsx`, `Anwesenheit.tsx`, and every file that reads the training `color` (`api.ts`, `rules.test.ts`, `previewTable.test.ts`, `planTable.test.ts`, …).
    - Check: `pnpm test`, `pnpm build`. Then `swiss` reviews the labels and the hint.
4. **Android** (coder-android, Sonnet), after task 3 because of the tokens.
    - Owns `Theme.kt` (the tokens), one mapping function in `logic/` with a unit test, `logic/PlanTable.kt`, `PlanUi.kt` (which also drops its training `color` read), `LeitungScreen.kt`, `AnwesendScreen.kt`, and a JVM screen test showing the dot with the name.
    - Check: `pnpm android:test`, then `pnpm android:staging "Gruppenfarbe: Punkt vor dem Gruppennamen in Plan, Leiterplanung, Anwesenheit"`.
5. **iOS** (coder-ios, Sonnet), after task 3.
    - Owns `Design/Tokens.swift` (`TokensTests` stays green), one mapping function in `Logic/` with a test, `Logic/PlanTable.swift`, and `Screens/PlanTableView.swift`, `PlanKit.swift`, `LeitungView.swift`, `AnwesendView.swift`.
    - Also owns every file that reads the training `color` (the compiler finds them).
    - Check: `pnpm ios:test`.
6. **Reviews and docs.**
    - `security` reads the pattern in `rules.ts`, `041` and the client mapping functions.
    - `privacy` writes the data-inventory rows.
    - `docs` adds the brand-book bullet (internal `design/01-brand-book-and-tokens/README.md`) and this ADR to the docs nav.
    - `reliability` reads `041` and the test-build note in decision 6.

## Open questions for Noah

None left.
