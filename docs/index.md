# GeTu.club developer guide

GeTu.club is club management for Swiss youth sport. It has three layers: a sport-neutral core (club, people, groups, training times, plan, coach planning, attendance, calendar), a J+S module shared by all sports, and sport packets switched on per club. Geräteturnen is the first packet.

The code repository holds the API server (Fastify, PostgreSQL), the web app (React), the Android app (Kotlin, Compose) and the iOS app (SwiftUI). `api/openapi.yaml` is the contract between them.

Club words and personal data are to be encrypted under keys only club members hold; the server sees a pseudonymous structure. The design is in [Security](security/threat-model.md).

All examples and seed data use the fictional club «TV Musterdorf».
