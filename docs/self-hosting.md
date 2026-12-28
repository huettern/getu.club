# Running your own instance

Production runs as one Compose project: `db` (PostgreSQL 17), `api`, `proxy` (Caddy, serves the web app and forwards `/api`) and `cloudflared` (the tunnel). Nothing publishes a port to the LAN: Caddy believes the client address only from `cloudflared`'s fixed address, the API only from Caddy's (`NET_PREFIX`, default `172.30.10`: `.2` and `.3`; each environment on one host needs its own prefix). The database is only reachable inside that network.

Commands below use `docker compose --env-file .env.prod`; the file sets `COMPOSE_PROJECT_NAME=getu-prod`, so the containers and the volume `getu-prod_pgdata` never mix with dev.

## Prerequisites

- A Linux host with Docker Engine and the Compose plugin, git, outbound internet (Cloudflare, image pulls).
- A Cloudflare account with the club's domain.

## Tunnel and token

1. Cloudflare Zero Trust > Networks > Tunnels > Create a tunnel > Cloudflared. Name it `getu`.
2. Copy the token from the install command (the long string after `--token`).
3. Public hostname: your hostname (e.g. `getu.example.ch`), service type `HTTP`, URL `http://proxy:80`. The route lives in Cloudflare, not in this repo; `proxy` resolves because `cloudflared` runs in the same Compose network.

## `.env.prod`

```sh
git clone <repo> /srv/getu/app && cd /srv/getu/app
cp .env.prod.example .env.prod   # never commit it
```

Set `DB_PASSWORD` and `DB_APP_PASSWORD` (both long random, URL-safe, different), `PUBLIC_URL` (`https://<hostname>`, used in invite links), `PRELOGIN_SECRET` (`openssl rand -base64 32`; never change it later), `TUNNEL_TOKEN`, `BACKUP_DIR`. Create the backup folder writable by uid 1000 (the `node` user in the api container):

```sh
sudo mkdir -p /srv/getu/backups && sudo chown 1000:1000 /srv/getu/backups
```

`SUPPORT_PK` (optional) lets club admins allow your support team to read chosen data for a limited time (docs/adr/0024). Create the pair once on an offline machine with `pnpm --filter @getu/web support-key`, keep the printed sheet offline and set the printed public key. The api and the web build read it, so a change needs `up --build`; unset, the web offers no grant.

`OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL` and `OPERATOR_JURISDICTION` (all optional) are your details as the operator of the instance. The proxy build writes them into the legal pages under `/hilfe/rechtliches/`, so a change needs `up --build`; an unset one stays as a placeholder in brackets. The texts are drafts and name Swiss hosting on your own servers and the services listed in them: check them against your setup (`docs/legal/`).

## First start and bootstrap

```sh
export APP_VERSION=$(git rev-parse --short HEAD) APP_BUILD_DATE=$(date -u +%FT%TZ)   # shown in Plattform > System
docker compose --env-file .env.prod --profile tunnel up -d --build
docker compose --env-file .env.prod run --rm api node dist/bootstrap-cli.js --admin "<Name>" --email <address>
```

`bootstrap-cli` works only on an empty database (refuses if any person exists, or if the database belongs to another `APP_ENV`). It loads the rules from `seed/trainings.json` and the people and sessions from `seed/leiterplanung.json`, creates no usernames and no passwords, stores `<address>` as the admin's e-mail (verified once the link below is used), makes `<Name>` (as spelled in the sheet; an unknown name lists the valid ones and writes nothing) coach, head coach and admin, and prints one link: `https://<hostname>/einladung/<token>`. Open it and choose a password; the person then logs in with the e-mail address. Everyone else is invited from Admin > Personen (enter the e-mail, then «Einladen»).

### Clubs: create, suspend, delete

**Create.** From the shell: `docker compose --env-file .env.prod run --rm api node dist/club-cli.js --slug <a-z0-9-> --name "<Club>" --admin-email <address> [--admin-name "<Name>"]` creates the empty club and prints a one-time link (`/einladung/<token>`) for its first club admin. Send it to them; they set a password and log in with the e-mail address. `--admin-name` is needed only when the address has no account yet; if it already has a login, the club is only added to it (nothing printed to send; they choose it after login). In the web app: `/plattform` > Vereine > «Verein anlegen» (or `POST /platform/clubs`), which also queues the mail when mail is on. Both refuse a database whose marker differs from `APP_ENV`.

**Suspend.** `/plattform` > Verein > «Sperren», with an optional reason. Members of the club can no longer open it: it shows as «Gesperrt» in their club selection, requests already running get `409 club_suspended`, and its queued mails wait. Nothing is deleted; «Entsperren» undoes it. Use this first when a club only pauses.

**Delete.** CLI only, irreversible. Take a backup first (Plattform > System > Jetzt sichern, and copy it off the machine).

```sh
docker compose --env-file .env.prod run --rm api node dist/club-cli.js delete <slug>
```

Without `--yes` it prints the rows it would delete per table (`person: 31`, `session: 212`, ...) and then asks you to type the slug again; a non-interactive run without `--yes` deletes nothing and exits 1. `--yes` skips the question. It refuses an unknown slug and a database whose marker differs from `APP_ENV`, and deletes the club and every row of it in one transaction (all or nothing). Accounts are global and stay, also those left without any club (they can no longer log in to a club; remove them by hand if wanted). The platform change log keeps its entries about the club (only the link to the club is cleared) and gets one entry «Verein ... gelöscht» by «Plattform (CLI)». In development: `pnpm club:delete <slug>`.

## Updating

```sh
cd /srv/getu/app && git pull
export APP_VERSION=$(git rev-parse --short HEAD) APP_BUILD_DATE=$(date -u +%FT%TZ)
docker compose --env-file .env.prod --profile tunnel up -d --build
```

Migrations run when the api starts. Take a backup first (Plattform > System > Jetzt sichern).

### Deploying the multi-club migration (014)

Several clubs share one database; row-level security (RLS) keeps their data apart. The api connects twice: as the owner (`DATABASE_URL`: migrations, seed, bootstrap, `pg_dump`) and, for every request and worker, as the role `getu_app` (`DATABASE_APP_URL`), which owns nothing and has no `BYPASSRLS`. The api creates that role at start and sets its password from `DB_APP_PASSWORD`.

1. Take a backup (Plattform > System > Jetzt sichern) and copy the file off the machine: it is the only way back.
2. Add `DB_APP_PASSWORD=<long random>` to `.env.prod` (see `.env.prod.example`; `compose.yaml` builds `DATABASE_APP_URL` from it). The api refuses to start without it, and in `prod` it refuses to serve requests when `DATABASE_APP_URL` connects as a superuser or a role with `BYPASSRLS`. From migration 031 on, the owner in `DATABASE_URL` must be a superuser or have `BYPASSRLS`, otherwise the start fails with the row-level-security error and no data is lost.
3. Update as above. The migration gives the existing club a row in `club` (slug from the club name, name = setting `clubName`), moves logins from `person` to the global `account` table, turns today's `admin` into platform admin (account) plus `club_admin` (person role), moves login and backup settings to `platform_setting` and adds `club_id` and the isolation policy to every club table.
4. Check: log in, open Plattform > System and a person list; `docker compose --env-file .env.prod exec db psql -U getu -d getu -c "select count(*) from person"` is unchanged.

Migrations 017 and 018 (composite club keys; `inviteDays` and `webmasterEmail` become platform settings, copied from the first club) run on the same start and need the same backup first. 017 fails, and nothing is applied, if a row references another club's row.

Rollback = restore the backup from step 1 (see Restoring); the old image reads the old schema only. A restore into a different database cluster needs the role first: start the api once against the empty database (it creates `getu_app`), stop it, then restore.

## Verifying the web build

The web build is reproducible: the same commit, `APP_ENV`, `APP_VERSION`, `PUBLIC_URL`, `ESCROW_PK`, `SUPPORT_PK` and `FEEDBACK_PK` give a byte-identical `dist/` (CI builds twice and compares). The build writes `build.json` into `dist/` (served at `/build.json`): the sha256 of every file and a digest over them (sha256 of the lines `<file sha256>  <path>`, sorted by path, `build.json` excluded). `index.html` carries Subresource Integrity (sha384) for every script and stylesheet, and a `modulepreload` with integrity for every chunk the entry only imports dynamically (browsers need modulepreload: Chrome 66, Firefox 115, Safari 17). The proxy's CSP allows scripts from the same origin only, no inline script, and `wasm-unsafe-eval` for libsodium (crypto spec §10). The page `/build-pruefen` («Build prüfen», linked from the account menu) hashes the files the server delivers, in the browser, and shows the result next to the digest in `build.json`.

On a release tag (`2027.1.0`, set on a green `main`) CI builds the `build` stage of `apps/web/Dockerfile` with `APP_ENV=prod`, `APP_VERSION=<tag>` and the repository variables `PUBLIC_URL`, `ESCROW_PK`, `SUPPORT_PK` and `FEEDBACK_PK`, the recipe production uses, and attaches its `build.json` to the GitHub release; the digest is in the notes. To get the published value, deploy with `export APP_VERSION=<tag>` instead of the commit hash, and the same `PUBLIC_URL`, `ESCROW_PK`, `SUPPORT_PK` and `FEEDBACK_PK` as the release.

The page `/build-pruefen` runs inside the code it checks and comes from the same server and edge, so a manipulated build can show any value there, including the published one. It only finds accidental or partial changes. The check that holds is a digest computed outside the browser, from the file list of the release, not of the server. In an empty directory, with your host name and the release tag:

```sh
H=https://<hostname>; T=<tag>
curl -sSL "https://github.com/huettern/getu.club/releases/download/$T/build.json" -o ../build.json   # the list comes from the release, never from the server
node -p "Object.keys(require('../build.json').files).join('\n')" | while IFS= read -r f; do
  case "$f" in /*|*..*) echo "refused: $f" >&2; exit 1;; esac
  mkdir -p "$(dirname "$f")" && curl -sS "$H/$f" -o "$f"
done
find . -type f | sed 's|^\./||' | LC_ALL=C sort | while IFS= read -r f; do printf '%s  %s\n' "$(shasum -a 256 "$f" | cut -d' ' -f1)" "$f"; done | shasum -a 256
```

Compare the last line with `digest` in the release's `build.json` (and the release notes). It covers only what the server sent to that request: a server or edge can serve different files to different visitors. Against the operator or a compromised CI only a rebuild of the public tag holds (`docker build --target build -f apps/web/Dockerfile` with the same arguments gives the same `dist/build.json`). The native apps are the safer way to use the app every day.

## Recovering a club from escrow

A club that switched escrow on («Treuhand», off by default) can get its recovery key back from the maintainers, who hold the secret half of `ESCROW_PK` offline (crypto spec §7). The secret opens every escrowed club, so it never touches the server or any online machine.

1. Make sure the request comes from a person who is a `club_admin` of that club, over a channel you already trust. The key lets the holder read the club's data.
2. On the server, read the two public values, with the club's slug in place of `<slug>`:

    ```sh
    docker compose --env-file .env.prod exec db psql -U getu -d getu -At -c "SELECT encode(e.sealed_crk, 'hex'), encode(r.x_pk, 'hex') FROM club c JOIN club_escrow e ON e.club_id = c.id JOIN LATERAL (SELECT x_pk FROM club_roster WHERE club_id = c.id AND kind = 'recovery_key' ORDER BY seq DESC LIMIT 1) r ON true WHERE c.slug = '<slug>'"
    ```

    No row means the club has no escrow and nothing can be recovered.
3. Take both values to an offline machine with a checkout of the repository on which `pnpm install` has run, and run `node tools/escrow-open.mjs <sealed_crk> <public key> <escrow key file>`. With `-` as the last argument the key is read from stdin. The file holds the secret key as 64 hex characters or in the sheet form (13 groups of 4 characters and a checksum). The script uses no network and writes no file.
4. It prints the club's recovery key as on the club recovery sheet. Hand over exactly that line, in person or end-to-end encrypted, never by plain e-mail, and keep no copy (do not redirect the output to a file; clear the terminal afterwards). Never hand over the escrow key.
5. The club admin logs in, sets up a new account key if the old one is lost, and types the line on the page «Schlüssel» in the web app. Then have them switch escrow off, which makes a new club recovery key and sheet and voids the one you sent; they may switch escrow on again.

## Backups

The api writes `getu-<timestamp>-<6 hex digits>-<trigger>[-<person id>].dump[.age]` files (`pg_dump -Fc`) to `${BACKUP_DIR}` on the host (`/backups` in the container): on a schedule, before a plan generation (unless one from the last 5 minutes exists) and on "Jetzt sichern" (unless a manual one from the last 5 minutes exists). Copy that folder off the machine regularly; a backup on the same disk does not survive the disk. If backups fail with a permission error, fix the owner (uid 1000, see above).

The files hold everything in the database, and a platform admin can download them. Encrypt them: on another machine run `age-keygen -o getu-backup.key` ([age](https://github.com/FiloSottile/age)), keep that file offline and in two places (whoever loses it loses every backup), and put the printed public key into `.env.prod` as `BACKUP_AGE_RECIPIENT=age1...` (several keys separated by spaces; any one private half decrypts). Then recreate the api: `docker compose --env-file .env.prod up -d api`. From then on `pg_dump` is piped through `age` and only the `.dump.age` file is written. A malformed value stops the api at start.

Without the variable the files are plain (the api says so in its log at start, the list on Plattform > System says «unverschlüsselt»): protect the folder and encrypt the copies. Plain files from before stay until the retention removes them.

## Restoring

1. Pick the file; check it: `docker compose --env-file .env.prod exec -T db pg_restore --list < /srv/getu/backups/<file> | head`. A `.dump.age` file is decrypted on the machine that holds the private key, so that the key never reaches the server: `ssh <host> cat /srv/getu/backups/<file> | age -d -i getu-backup.key | ssh <host> 'cd <checkout> && docker compose --env-file .env.prod exec -T db pg_restore --list' | head`. Step 4 takes the same pipe.
2. Stop the app, keep the database: `docker compose --env-file .env.prod stop api proxy cloudflared`.
3. Drop and recreate the schema (this deletes the current data; the dump holds the whole database, marker row included):
   `docker compose --env-file .env.prod exec db psql -U getu -d getu -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'`
4. Restore: `docker compose --env-file .env.prod exec -T db pg_restore -U getu -d getu --no-owner --exit-on-error --single-transaction < /srv/getu/backups/<file>`.
5. Start again: `docker compose --env-file .env.prod --profile tunnel up -d`. The marker row comes back with the data, so the api accepts the database only as `prod`.

To rehearse, do the same on a throwaway project (`-p getu-restoretest`, an env file with `APP_ENV=test`) and never against the live volume.

## E-Mail

Mail is an add-on: login, invite links copied by hand and everything else work with `MAIL_ENABLED=false`. Dev goes to Mailpit (http://localhost:8025), tests to an in-memory transport; dev and test refuse to start with another SMTP host. Provider: Mailjet (Mailjet SAS, France; free plan 200 mails a day and 6,000 a month; servers in Germany and Belgium) through plain SMTP, so switching providers is an env change. The app switches open and click tracking off per mail (`X-Mailjet-TrackOpen: 0`, `X-Mailjet-TrackClick: 0`).

Steps (none of this can be proven from the dev machine):

1. Create a Mailjet account (free plan). Sign Mailjet's data processing agreement for the account.
2. In Mailjet, add the sending domain under the account or sub-account whose API key you will use. A domain of the main account does not cover a sub-account's key: Mailjet accepts such mails and then blocks them, so the server sees no error. In Cloudflare DNS add the ownership TXT and the DKIM record `mailjet._domainkey` as Mailjet shows them, and SPF `include:spf.mailjet.com` merged into the one SPF record, for example `v=spf1 include:spf.mailjet.com ~all`. Only one SPF record per name.
3. DMARC: add one record at `_dmarc.<domain>`: `v=DMARC1; p=none; rua=mailto:postmaster@<domain>`. A domain can have only one DMARC record, so do not add a second. The reports go to the postmaster address; step 4 forwards only `webmaster@`, so make sure postmaster reaches you too. Tighten to `p=quarantine` once mail has run cleanly for a few weeks.
4. Cloudflare Email Routing: forward `webmaster@<domain>` to your mailbox.
5. Create an API key and a secret key in Mailjet for the account or sub-account from step 2, and put them into `.env.prod`: `MAIL_ENABLED=true`, `SMTP_HOST=in-v3.mailjet.com`, `SMTP_PORT=587`, `SMTP_USER` (API key), `SMTP_PASSWORD` (secret key), `MAIL_FROM="GeTu <noreply@<domain>>"`. Redeploy (see Updating). Mailjet adds a List-Unsubscribe header to every mail. Mail leaves the home lab through the normal internet connection (the Cloudflare tunnel carries inbound traffic only). If sending stops, Plattform > System shows «Fehler» with the last error; login and hand-copied links are unaffected.
6. In Plattform > System set the webmaster address and press «Test-E-Mail an mich senden» (needs your own verified e-mail). The card «E-Mail-Versand» shows Bereit / Aus / Fehler, today's count and the last error.
7. Tell the coaches: log in as usual, enter your e-mail once, click the link. The deadline for username login is the setting `usernameLoginUntil` (migration 009 seeds deploy day + 42 days); the setting has no screen any more, change it in the database if needed. Until the sending domain works you can switch «Passwort vergessen?» off there; it is hidden anyway while `MAIL_ENABLED=false`.

Failed mails are retried after 1, 5 and 30 minutes, then marked failed and written to the Protokoll (area E-Mail). Links are removed from stored mail bodies once a mail is sent. Feedback is always stored (stored in the database) even when mail fails.

## Attendance reminders (push)

Head coaches get an Android notification when past trainings have no attendance. The api sends through Firebase Cloud Messaging HTTP v1 with a service account. Create it in the Firebase project (Project settings > Service accounts > Generate new private key), keep the JSON outside the repo and put it on the host as `secrets/fcm.json` next to `compose.yaml` (mode 600, never committed; `compose.yaml` mounts `secrets/` read-only at `/run/secrets`) and set `FCM_SERVICE_ACCOUNT_FILE=/run/secrets/fcm.json` in the env file. The account needs the role «Firebase Cloud Messaging API Admin». Without the variable the api logs «FCM_SERVICE_ACCOUNT_FILE is not set» at start and sends nothing; everything else works. The Android app needs the Firebase client file `google-services.json` at build time (`apps/android/app/google-services.json`, never committed; staging and release builds can instead read one file each from outside the repository, see `apps/android/app/build.gradle.kts`; debug builds need none). Use your own Firebase project, and a separate project and key for production (send-only), so a staging key cannot reach real members' phones. A tapped notification opens Anwesend at the newest open day.

### iOS push (APNs)

The api talks to APNs directly (HTTP/2, provider JWT signed with a `.p8` key; no Firebase). Create the key at developer.apple.com › Keys (capability «Apple Push Notifications service»), download the `.p8` once, put it on the host as `secrets/apns.p8` (mode 600, never committed) and set in the env file: `APNS_KEY_FILE=/run/secrets/apns.p8`, `APNS_KEY_ID` (the key's 10 characters), `APNS_TEAM_ID`, `APNS_TOPIC` (the app's bundle id, e.g. `<bundle id>.staging`; the bundle id must have the Push Notifications capability) and `APNS_SANDBOX`. TestFlight and App Store builds use the production APNs environment (`APNS_SANDBOX=false`); only builds run from Xcode (`aps-environment` development) use the sandbox (`true`). One key serves all apps of the team, but the topic and environment are per api instance, so the test server and production each have their own values. Without `APNS_KEY_FILE` the api logs «APNS_KEY_FILE is not set» at start and sends nothing to iPhones; Android is unaffected. Tokens APNs reports as `BadDeviceToken` or `Unregistered` (410) are deleted.

