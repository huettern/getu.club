# API reference

Version 1, [`api/openapi.yaml`](https://github.com/huettern/getu.club/blob/main/api/openapi.yaml), is frozen for the released apps until it is retired (ADR 0014). Version 2 is served under `/api/v2`. Its sources are split per module: `api/v2/core.yaml`, `api/v2/auth.yaml`, `api/v2/js.yaml`, `api/v2/platform.yaml` and `packets/getu/openapi.yaml`. `pnpm api:bundle` joins them into the committed [`api/v2/openapi.yaml`](https://github.com/huettern/getu.club/blob/main/api/v2/openapi.yaml), which the generators read. Edit the sources, never the bundle; CI fails when the bundle is stale. The rules that hold for every v2 operation are in the `info` section of `core.yaml`: the `X-Client` header, null handling and open value sets. Until a rendered reference page is added to this site, open either file in any OpenAPI viewer.

## Version 1 to version 2

Everything not listed here keeps its v1 path, operationId, shape and problem code.

| Area | v1 | v2 |
|---|---|---|
| Prefix | `/api/v1` | `/api/v2` |
| Client header | none | every request sends `X-Client: <web\|android\|ios>/<dotted version>`, set once in the HTTP layer; without it the request is served as client `unknown`. A build below `minAndroidVersion` or `minIosVersion` gets 426 `client_outdated` on every operation (response `ClientOutdated`) |
| Null | some nullable properties are `required` and must be sent as explicit `null` | a nullable property is never `required`. Responses always write it. In POST and PUT an absent property means null; in PATCH an absent property means unchanged |
| Value sets | `enum` (closed; unknown values crash the generated decoders) | `type: string` with `x-extensible-enum`; the generated types are plain strings |
| Participants | `/gymnasts`, `/gymnasts/{id}`, schema `Gymnast` with `groupId`, operations `listGymnasts`, `createGymnast`, `updateGymnast`, tag `gymnasts` | `/participants`, `/participants/{id}`, `Participant` with `groupIds`, `listParticipants`, `createParticipant`, `updateParticipant`, tag `participants`. Create requires `groupIds` (at least one); PATCH `groupId` (required) becomes `groupIds` (optional, `[]` removes the role). At most one group while v1 is served |
| Role | value `gymnast` | `participant` (also `JsCoursePerson.inCourseAs`) |
| Person | `section`, `gymnastGroupId` | `section` removed; `groupIds` (empty when not a participant) |
| Me | `section` | removed |
| Group counts | `GroupBase.gymnastCount`, `JsExportPreview.gymnasts` | `participantCount`, `participants` |
| Resource types | `GET /disciplines`, schema `Discipline` | removed; codes and names come from `packets/getu/manifest.json`, bundled by each client |
| Facilities | `/halls`, `/halls/{id}`, `Hall`, `HallRef`, `hallId`, property `hall`, `listHalls`, `createHall`, `patchHall` | `/facilities`, `/facilities/{id}`, `Facility`, `FacilityRef`, `facilityId`, `facility`, `listFacilities`, `createFacility`, `patchFacility` |
| Facility resources | `HallResources`, six fixed keys | `FacilityResources`: a map from code to count; the whole map is replaced on write |
| Codes | `DisciplineCode`, `Apparatus` enums; `Ba`, `Re`, `Bo`, `Sp` | `ResourceCode` (string) and `Apparatus` (string); `BA`, `RE`, `BO`, `SSB`, `SR`, `SP`, upper case only (400 `validation` otherwise), also in the catalogue import file |
| Group sessions | `GroupSession.disciplines`, PATCH `/group-sessions/{id}` key `disciplines`, `Clash.discipline` | `resources`, `resources`, `resource` |
| Group plan settings | `Group.rotation`, `Group.perSession`, both also in `POST /trainings/{id}/groups` and `PATCH /groups/{id}` | removed from these; `GET /packets/getu/groups` (all groups) and `PUT /packets/getu/groups/{id}` with `{ rotation, perSession }`. A new group starts with `[]` and `0` |
| Calendar | `CalendarKind` value `hall_closed`; `PATCH /calendar/{id}` requires `trainingId` and `hallId` | `facility_closed`; `trainingId` and `facilityId` are optional and always replaced (absent clears the scope) |
| Element catalogue | `/elements*`, `/element-imports`, `/element-hints/{id}`, `/element-abbreviations`, `/element-lists*` | the same paths and operations under `/packets/getu/` |
| `ElementAbbreviation.abbr` | `not` pattern | the rule is in the description (the server still answers 400) |
| Platform settings | — | `minAndroidVersion`, `minIosVersion` (dotted version, `0` lets every build in), `androidTestGroupUrl`, `androidTestUrl`, `iosTestUrl` (https links to the app tests, read with `GET /app-links`) |
| Problem codes | — | adds `client_outdated` |

## Version 2 additions (ADR 0016)

| Area | Change |
|---|---|
| Platform users | `GET /platform/users` (platform admin only) lists every account with its e-mail, login state and clubs with the highest coach role. No names. Each call writes one `platform_audit` line |
| Passwords | `POST /auth/invites/{token}` refuses a password under the rule: at least `passwordMinLength` characters (default 10), at most 128, not on a common-password list, not built from the person's, club's or account's name or e-mail. A refusal is 400 `password_weak` with `reason`: `too_short`, `common` or `personal`. Clients show an unknown reason as «Passwort zu schwach». Version 1 answers 400 `validation` without a reason |
| Names | Person and participant bodies and responses carry `firstName` and `lastName`. `name` is the display name, derived per club: the first name, or the first name and a short last-name prefix with a dot when first names collide («Lea Z.»). `name` is read-only |
| Me tasks | `GET /me/tasks` opens to role coach. With `catchUp=true` it lists open attendance groups from the start of the current J+S course (or the season) instead of the last 14 days |
| Attendance | A group may be saved as `skipped` («nicht erfasst»): the training took place, but nobody is recorded. It is not a gap and not an open group. Names, `empty: true` or `skipped: false` clear it. Version 1 shows it as recorded with nobody present |

## Calling the API with a key (ADR 0031)

A person makes an API key for themselves in the web app, under «Optionen». The token starts with `gtk_` and is shown once. Each key has a name, scopes and an expiry of 1 to 365 days. It acts as its owner, with the roles the owner holds now, in the club it was made in.

Send it in the `Authorization` header:

```sh
curl -H "Authorization: Bearer gtk_PLACEHOLDER" http://localhost:8080/api/v2/people
```

- Only `/api/v2` accepts a key. `/api/v1` answers 403.
- A `Bearer` header makes the request a key request, and the session cookie is ignored. Other schemes change nothing.
- **401**: the key is unknown, malformed or expired. The server never falls back to the cookie.
- **403**: the scope is missing, the route is not open to keys (see below), or the privacy agreement is not accepted.
- **409**: the club is suspended.

A key ends with every login of its owner: a password reset or change, a lock, a changed address, removal from the club, the loss of the last coach role, «Alle Sitzungen abmelden». «Alle Sitzungen abmelden» of a club ends the club's keys.

### Scopes

`<area>:read` allows `GET`. `<area>:write` allows every method, reading too.

| Area | Covers |
|---|---|
| `people` | people, participants and head coaches |
| `structure` | trainings, training times, groups, facilities and the group settings of the GeTu packet |
| `trainingsplan` | the training plan |
| `attendance` | attendance, without the J+S and pay routes |
| `pay` | pay settlement (`/pay*`) |
| `js` | J+S routes, the J+S number import, the attendance period and the attendance exports |
| `elements`, `lists` | the element catalogue; exercise lists |

Routes outside these areas are closed to keys: login, the own account and its keys, invites, join links, the logo, settings, the log, backups, feedback, support and the platform. So are all paths under `/me`.

A key cannot give, take or lock a login. It cannot change roles or e-mail addresses, delete a person or send an invite. It can create a person with an address; an admin sends the invite.

### Encryption

A key holds no club keys and reads no sealed value. Until the plaintext columns are removed (R3 of ADR 0020), a read still shows names, labels, attendance lists and pay rates in clear. After that, they are empty or ciphertext. A write stores what it sends unencrypted until an admin seals it under «Schlüssel». A create or change that needs a sealed value, such as a training, a group or attendance, is 400 after that point. Contests cannot be reached with a key.
