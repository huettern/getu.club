# Build context is the repo root (see compose.yaml).
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
# the lockfile lists every workspace project, so its manifest must be present
COPY apps/web/package.json apps/web/
COPY packets/getu/package.json packets/getu/
RUN pnpm install --frozen-lockfile --filter @getu/api...
COPY packets/getu/tsconfig.json packets/getu/plan.ts packets/getu/sealed.ts packets/getu/
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src apps/api/src
# the packet builds first: the api imports its dist
RUN pnpm --filter @getu/api... build

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
# build info shown in Plattform > System (compose passes them from the env file or the shell)
ARG APP_VERSION=dev
ARG APP_BUILD_DATE=
ENV NODE_ENV=production APP_VERSION=$APP_VERSION APP_BUILD_DATE=$APP_BUILD_DATE
# pg_dump for the backups: the major version must match the db image (postgres:17-alpine in compose.yaml); age encrypts them
RUN apk add --no-cache postgresql17-client age && corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packets/getu/package.json packets/getu/
RUN pnpm install --frozen-lockfile --prod --filter @getu/api...
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/packets/getu/dist packets/getu/dist
COPY packets/getu/manifest.json packets/getu/
COPY packets/getu/migrations packets/getu/migrations
COPY apps/api/migrations apps/api/migrations
COPY crypto/vectors/v1/fields-map.json crypto/vectors/v1/
COPY seed seed
# mail.ts reads the header image of the mails from the web app's public folder
COPY apps/web/public/email-header.png apps/web/public/
WORKDIR /repo/apps/api
USER node
CMD ["node", "dist/server.js"]
