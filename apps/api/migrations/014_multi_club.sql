-- Several clubs in one database, isolated by row-level security.
-- Order: expand (club, account, club_id columns) -> backfill (everything belongs to the one existing club) -> constrain (keys, RLS, grants).
-- Rollback = restore the backup taken before this migration (docs/self-hosting.md). The role getu_app is created by the migration runner (db.ts).

CREATE TABLE club (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  logo bytea,
  logo_type text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- the existing club: its name is the setting clubName, which now lives in club.name
INSERT INTO club (slug, name)
  SELECT COALESCE(NULLIF(trim(both '-' FROM regexp_replace(lower(n), '[^a-z0-9]+', '-', 'g')), ''), 'club'), n
  FROM (SELECT COALESCE((SELECT value #>> '{}' FROM setting WHERE key = 'clubName'), 'TV Musterdorf') AS n) x;
DELETE FROM setting WHERE key = 'clubName';
SELECT set_config('app.club_id', (SELECT id::text FROM club), true); -- so a migration run by a non-superuser owner passes the policies below

-- Global account: the login (one e-mail), shared by the person records in every club it belongs to.
CREATE TABLE account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  username text,
  password_hash text,
  email_verified_at timestamptz,
  last_login_at timestamptz,
  login_locked boolean NOT NULL DEFAULT false,
  platform_admin boolean NOT NULL DEFAULT false,
  last_club_id uuid REFERENCES club ON DELETE SET NULL, -- the club chosen last (GET /me/clubs lastOpened)
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX account_email_lower ON account (lower(email));
CREATE UNIQUE INDEX account_username ON account (username);

-- Keys that are not per club: login and session rules (used before a club is chosen) and the backups of the whole database.
CREATE TABLE platform_setting (key text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO platform_setting (key, value)
  SELECT key, value FROM setting
  WHERE key IN ('sessionDays', 'maxFailedLogins', 'lockMinutes', 'passwordMinLength', 'resetMinutes', 'passwordResetEnabled', 'usernameLoginUntil', 'backupEnabled', 'backupTime', 'backupKeepDays', 'lastBackup');
DELETE FROM setting WHERE key IN (SELECT key FROM platform_setting);

-- person -> account: the person id doubles as the account id, so the backfill is one INSERT ... SELECT
INSERT INTO account (id, email, username, password_hash, email_verified_at, last_login_at, login_locked, platform_admin)
  SELECT id, email, username, password_hash, email_verified_at, last_login_at, login_locked, 'admin' = ANY(roles)
  FROM person WHERE username IS NOT NULL OR email IS NOT NULL OR password_hash IS NOT NULL;
ALTER TABLE person ADD COLUMN account_id uuid REFERENCES account;
UPDATE person SET account_id = id WHERE id IN (SELECT id FROM account);
-- the old admin is platform admin (account) and club admin (person); `admin` is no person role any more
UPDATE person SET roles = array_replace(roles, 'admin', 'club_admin') WHERE 'admin' = ANY(roles);

-- auth tables are global: a session names the account and the chosen club (NULL until chosen); an invite carries the club that made it
DELETE FROM login_session WHERE person_id NOT IN (SELECT id FROM account);
ALTER TABLE login_session ADD COLUMN account_id uuid REFERENCES account ON DELETE CASCADE, ADD COLUMN club_id uuid REFERENCES club ON DELETE CASCADE;
UPDATE login_session SET account_id = person_id, club_id = (SELECT id FROM club);
ALTER TABLE login_session ALTER COLUMN account_id SET NOT NULL, DROP COLUMN person_id;
CREATE INDEX login_session_account ON login_session (account_id);

DELETE FROM invite WHERE person_id NOT IN (SELECT id FROM account); -- a link to a person without any login data could never be used
ALTER TABLE invite ADD COLUMN account_id uuid REFERENCES account ON DELETE CASCADE, ADD COLUMN club_id uuid REFERENCES club ON DELETE CASCADE;
UPDATE invite SET account_id = person_id, club_id = (SELECT id FROM club);
ALTER TABLE invite ALTER COLUMN account_id SET NOT NULL;

ALTER TABLE person DROP COLUMN username, DROP COLUMN password_hash, DROP COLUMN email, DROP COLUMN email_verified_at, DROP COLUMN last_login_at, DROP COLUMN login_locked;

-- every club table gets club_id (backfilled with the one club), a default from the request scope, and the isolation policy
DO $$
DECLARE
  c uuid := (SELECT id FROM club);
  t text;
  scope text := 'nullif(current_setting(''app.club_id'', true), '''')::uuid';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'person', 'training', 'training_time', 'training_group', 'regular_coach', 'session', 'group_session', 'coach_slot', 'absence', 'calendar_entry', 'hall',
    'attendance_day', 'attendance_leader', 'attendance_group', 'attendance', 'attendance_log',
    'element', 'element_pictogram', 'element_abbreviation', 'element_import', 'element_hint', 'element_list', 'element_list_item', 'element_list_assignee',
    'setting', 'audit_log', 'mail_outbox', 'feedback'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN club_id uuid NOT NULL DEFAULT %L REFERENCES club', t, c);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN club_id SET DEFAULT %s', t, scope);
    EXECUTE format('CREATE INDEX %I ON %I (club_id)', t || '_club', t);
  END LOOP;
END $$;

-- keys that were global become per club
CREATE UNIQUE INDEX person_club_account ON person (club_id, account_id);
CREATE INDEX person_account ON person (account_id);
ALTER TABLE setting DROP CONSTRAINT setting_pkey, ADD PRIMARY KEY (club_id, key);
ALTER TABLE training DROP CONSTRAINT training_name_key, ADD CONSTRAINT training_name_key UNIQUE (club_id, name);
ALTER TABLE hall DROP CONSTRAINT hall_name_key, ADD CONSTRAINT hall_name_key UNIQUE (club_id, name);
ALTER TABLE attendance_day DROP CONSTRAINT attendance_day_pkey, ADD PRIMARY KEY (club_id, date);
-- Elemente: the STV id repeats in every club that imports the catalogue, so the key and the foreign keys to it carry the club
ALTER TABLE element_pictogram DROP CONSTRAINT element_pictogram_pkey CASCADE, ADD PRIMARY KEY (club_id, sha256);
ALTER TABLE element DROP CONSTRAINT element_pkey CASCADE, ADD PRIMARY KEY (club_id, id);
ALTER TABLE element_abbreviation DROP CONSTRAINT element_abbreviation_pkey, ADD PRIMARY KEY (club_id, abbr);
ALTER TABLE element ADD FOREIGN KEY (club_id, pictogram) REFERENCES element_pictogram (club_id, sha256);
ALTER TABLE element_hint ADD FOREIGN KEY (club_id, element_id) REFERENCES element (club_id, id);
ALTER TABLE element_list_item ADD FOREIGN KEY (club_id, element_id) REFERENCES element (club_id, id);

-- row-level security last, so the backfills above run unfiltered even for a non-superuser owner
DO $$
DECLARE
  t text;
  scope text := 'nullif(current_setting(''app.club_id'', true), '''')::uuid';
BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c WHERE c.table_schema = current_schema() AND c.column_name = 'club_id' AND c.table_name NOT IN ('login_session', 'invite') LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY club_isolation ON %I USING (club_id = %s) WITH CHECK (club_id = %s)', t, scope, scope);
  END LOOP;
END $$;
-- an account may read its own person rows in every club (the club list after login); never write them
CREATE POLICY account_memberships ON person FOR SELECT USING (account_id = nullif(current_setting('app.account_id', true), '')::uuid);

-- the API's request path connects as getu_app: data access only, no ownership, no BYPASSRLS
DO $$
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO getu_app', current_schema());
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO getu_app', current_schema());
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO getu_app', current_schema());
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO getu_app', current_schema());
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO getu_app', current_schema());
  EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON %I.schema_migration, %I.app_environment FROM getu_app', current_schema(), current_schema());
END $$;
