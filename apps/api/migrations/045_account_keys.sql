-- Account keys, unlock wraps, wrapped club keys, the roster log and escrow state (ADR 0020 decision 3, pull request 2a). It only adds: login and invites do not read any of it yet.

-- A random salt for every account, existing ones included. A uuid has 6 fixed bits, so bytes 6 to 8 are taken from a second uuid: all 16 bytes are uniform output of the server's cryptographically secure random generator, which the answer of the later prelogin route needs to look like the keyed hash it sends for an unknown e-mail. The default keeps today's account inserts working.
ALTER TABLE account ADD COLUMN pw_salt bytea NOT NULL DEFAULT overlay(uuid_send(gen_random_uuid()) placing substring(uuid_send(gen_random_uuid()) from 1 for 3) from 7) CHECK (octet_length(pw_salt) = 16);
ALTER TABLE account ADD COLUMN pw_ops integer NOT NULL DEFAULT 3 CHECK (pw_ops >= 3);
ALTER TABLE account ADD COLUMN pw_mem integer NOT NULL DEFAULT 67108864 CHECK (pw_mem >= 67108864);
COMMENT ON COLUMN account.pw_salt IS 'class: meta';
COMMENT ON COLUMN account.pw_ops IS 'class: meta';
COMMENT ON COLUMN account.pw_mem IS 'class: meta';

CREATE TABLE account_key (
  account_id uuid PRIMARY KEY REFERENCES account ON DELETE CASCADE,
  suite smallint NOT NULL CHECK (suite BETWEEN 1 AND 255),
  x_pk bytea NOT NULL CHECK (octet_length(x_pk) = 32),
  s_pk bytea NOT NULL CHECK (octet_length(s_pk) = 32),
  sig bytea NOT NULL CHECK (octet_length(sig) = 64),
  seal_amk bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE account_unlock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES account ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('password', 'passkey', 'recovery')), -- `device` never reaches the server
  method_id text NOT NULL DEFAULT '',
  wrapped bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, method, method_id)
);
-- No foreign key: the proof of acceptance outlives the account (record A2, ADR 0020 decision for Noah 4).
CREATE TABLE privacy_acceptance (
  account_id uuid NOT NULL,
  version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  channel text NOT NULL CHECK (channel IN ('web', 'android', 'ios', 'unknown')),
  PRIMARY KEY (account_id, version)
);
REVOKE UPDATE, DELETE ON privacy_acceptance FROM getu_app;

CREATE TABLE club_scope (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  scope smallint NOT NULL CHECK (scope IN (1, 2, 3, 131)),
  epoch integer NOT NULL CHECK (epoch >= 1 AND (scope <> 131 OR epoch = 1)),
  rotate boolean NOT NULL DEFAULT false,
  PRIMARY KEY (club_id, scope)
);
-- A wrap of a deleted account goes with the account (the cascade); `signer_account_id` has no foreign key, so the wraps an account signed stay verifiable. `account_id` null is the club recovery key.
CREATE TABLE club_key_wrap (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  scope smallint NOT NULL,
  epoch integer NOT NULL CHECK (epoch >= 1),
  account_id uuid REFERENCES account ON DELETE CASCADE,
  wrapped bytea NOT NULL,
  signer_account_id uuid NOT NULL,
  sig bytea NOT NULL CHECK (octet_length(sig) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (club_id, scope, epoch, account_id),
  FOREIGN KEY (club_id, scope) REFERENCES club_scope (club_id, scope)
);
CREATE INDEX club_key_wrap_account ON club_key_wrap (account_id);
-- No foreign key to account: the log outlives accounts.
CREATE TABLE club_roster (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  seq integer NOT NULL CHECK (seq >= 1),
  account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('member_added', 'role_changed', 'member_removed', 'key_changed', 'recovery_key')),
  roles text[] NOT NULL,
  x_pk bytea NOT NULL CHECK (octet_length(x_pk) = 32),
  entry bytea NOT NULL,
  sig bytea NOT NULL CHECK (octet_length(sig) = 64),
  signer_account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, seq)
);
CREATE TABLE club_escrow (
  club_id uuid PRIMARY KEY DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  sealed_crk bytea NOT NULL,
  signer_account_id uuid NOT NULL,
  sig bytea NOT NULL CHECK (octet_length(sig) = 64),
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['club_scope', 'club_key_wrap', 'club_roster', 'club_escrow'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY club_isolation ON %I USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON account_key, account_unlock, club_scope, club_key_wrap, club_escrow TO getu_app;
GRANT SELECT, INSERT ON privacy_acceptance, club_roster TO getu_app;
-- The roster is append-only for the API's connection (the default privileges of migration 014 grant all four).
REVOKE UPDATE, DELETE ON club_roster FROM getu_app;

-- Key material is meta: public keys, signatures and ciphertext under keys the server never holds.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT c.table_name, c.column_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.table_name IN ('account_key', 'account_unlock', 'privacy_acceptance', 'club_scope', 'club_key_wrap', 'club_roster', 'club_escrow') LOOP
    EXECUTE format('COMMENT ON COLUMN %I.%I IS %L', r.table_name, r.column_name, 'class: meta');
  END LOOP;
END $$;
