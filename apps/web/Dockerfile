# Build context is the repo root (see compose.yaml).
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
ARG APP_ENV
ENV VITE_APP_ENV=$APP_ENV
ARG PUBLIC_URL
ARG APP_VERSION=0.0.0
ENV VITE_APP_VERSION=$APP_VERSION
# Escrow public key (64 hex) is a build input, so the release digest must use the same value (crypto spec §10); empty hides the escrow switch (docs/adr/0020).
ARG ESCROW_PK=
ENV VITE_ESCROW_PK=$ESCROW_PK
# Support public key (64 hex), a build input like ESCROW_PK; empty hides the support grant button (docs/adr/0024).
ARG SUPPORT_PK=
ENV VITE_SUPPORT_PK=$SUPPORT_PK
# Feedback sealing public key (64 hex), a build input like ESCROW_PK; empty sends feedback unsealed (docs/adr/0024).
ARG FEEDBACK_PK=
ENV VITE_FEEDBACK_PK=$FEEDBACK_PK
ENV PUBLIC_URL=$PUBLIC_URL
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
# the lockfile lists every workspace project, so its manifest must be present
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @getu/web...
COPY apps/web/index.html apps/web/tsconfig.json apps/web/vite.config.ts apps/web/integrity.ts apps/web/
COPY apps/web/public apps/web/public
COPY apps/web/src apps/web/src
# the password rule's common-password list is the API's file
COPY apps/api/src/data/common-passwords.txt apps/api/src/data/
# resource codes and names, and the rotation rule, shared with the API
COPY packets/getu/manifest.json packets/getu/plan.ts packets/getu/sealed.ts packets/getu/
# the fixed names of the sealed fields (crypto spec §5)
COPY crypto/vectors/v1/fields-map.json crypto/vectors/v1/
RUN pnpm --filter @getu/web build

FROM python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc AS help
WORKDIR /repo
COPY requirements-docs.txt ./
RUN pip install --no-cache-dir -r requirements-docs.txt
COPY help help
# help/docs/rechtliches are links to these (one source, ADR 0026 §7)
COPY docs/legal docs/legal
# The operator's details for the legal texts (help/strip.py), only in this stage: the release digest covers the web build alone (crypto spec §10).
ARG OPERATOR_NAME= OPERATOR_ADDRESS= OPERATOR_EMAIL= OPERATOR_JURISDICTION=
# Same origin as the app and outside the build digest: no script may run there (crypto spec §10). help/strip.py cuts the scripts and the search box out, and the build fails if any remains.
RUN zensical build --strict -f help/mkdocs.yml && python help/strip.py help/site

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=help /repo/help/site /srv/hilfe
COPY --from=build /repo/apps/web/dist /srv
