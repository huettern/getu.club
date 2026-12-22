# GeTu.club developer guide

GeTu.club is club management for Swiss youth sport. It has three layers: a sport-neutral core (club, people, groups, training times, plan, coach planning, attendance, calendar), a J+S module shared by all sports, and sport packets switched on per club. Geräteturnen is the first packet.

The code repository holds the API server (Fastify, PostgreSQL), the web app (React), the Android app (Kotlin, Compose) and the iOS app (SwiftUI). The contract between them is `api/openapi.yaml` (v1, frozen for the released apps) and `api/v2/openapi.yaml` (v2, bundled by `pnpm api:bundle` from the module files it lists in `api/v2/` and `packets/<id>/openapi.yaml`; `api/v2/crypto-later.yaml` is not joined; see [API reference](api.md)).

Club words and personal data are to be encrypted under keys only club members hold; the server sees a pseudonymous structure. The design is in [Security](security/threat-model.md).

All examples and seed data use the fictional club «TV Musterdorf».
