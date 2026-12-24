-- Support grants, their wraps, the two hash-chained logs and the anchor of the pruned part (ADR 0024 decisions 2 to 4, crypto spec §9). It only adds.

-- No foreign key to account: the logs outlive accounts. `entry` is the canonical JSON the server builds; the other columns are copies for queries.
CREATE TABLE club_grant_log (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  seq bigint NOT NULL CHECK (seq >= 1),
  kind text NOT NULL CHECK (kind IN ('grant', 'end')),
  grant_id uuid NOT NULL,
  account_id uuid,
  scopes smallint[],
  until timestamptz,
  at timestamptz NOT NULL,
  entry text NOT NULL,
  hash bytea NOT NULL CHECK (octet_length(hash) = 32),
  PRIMARY KEY (club_id, seq)
);
-- A grant id is used once across all clubs (POST /support/session takes only the id) and a grant ends once (spec §9).
CREATE UNIQUE INDEX club_grant_log_grant ON club_grant_log (grant_id) WHERE kind = 'grant';
CREATE UNIQUE INDEX club_grant_log_end ON club_grant_log (club_id, grant_id) WHERE kind = 'end';

CREATE TABLE club_grant_wrap (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  grant_id uuid NOT NULL,
  scope smallint NOT NULL CHECK (scope IN (1, 2, 3)),
  epoch integer NOT NULL CHECK (epoch >= 1),
  wrapped bytea NOT NULL,
  sig bytea NOT NULL CHECK (octet_length(sig) = 64),
  signer_account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, grant_id, scope),
  FOREIGN KEY (club_id, scope) REFERENCES club_scope (club_id, scope)
);

CREATE TABLE club_support_access_log (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  seq bigint NOT NULL CHECK (seq >= 1),
  grant_id uuid NOT NULL,
  account_id uuid NOT NULL,
  at timestamptz NOT NULL,
  entry text NOT NULL,
  hash bytea NOT NULL CHECK (octet_length(hash) = 32),
  PRIMARY KEY (club_id, seq)
);
CREATE INDEX club_support_access_log_grant ON club_support_access_log (club_id, grant_id);

-- The last entry the retention job deleted, per club and log.
CREATE TABLE club_log_anchor (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  log text NOT NULL CHECK (log IN ('grant', 'access')),
  seq bigint NOT NULL CHECK (seq >= 1),
  hash bytea NOT NULL CHECK (octet_length(hash) = 32),
  PRIMARY KEY (club_id, log)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['club_grant_log', 'club_grant_wrap', 'club_support_access_log', 'club_log_anchor'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY club_isolation ON %I USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
-- The logs are append-only and the anchor is written by the retention job (owner role) only, never by the API's connection (ADR 0003 S1, S2); the default privileges of migration 014 grant all four, so each is revoked by name.
GRANT SELECT, INSERT, DELETE ON club_grant_wrap TO getu_app;
GRANT SELECT, INSERT ON club_grant_log, club_support_access_log TO getu_app;
GRANT SELECT ON club_log_anchor TO getu_app;
REVOKE UPDATE, DELETE ON club_grant_log, club_support_access_log FROM getu_app;
REVOKE UPDATE ON club_grant_wrap FROM getu_app; -- a wrap is written once and deleted when its grant ends
REVOKE INSERT, UPDATE, DELETE ON club_log_anchor FROM getu_app;

-- Data classes (ADR 0024 «Data classes»).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT c.table_name, c.column_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.table_name IN ('club_grant_log', 'club_grant_wrap', 'club_support_access_log', 'club_log_anchor') LOOP
    EXECUTE format('COMMENT ON COLUMN %I.%I IS %L', r.table_name, r.column_name,
      CASE WHEN r.table_name = 'club_support_access_log' AND r.column_name IN ('club_id', 'seq', 'grant_id', 'at', 'hash') THEN 'class: structure' ELSE 'class: meta' END);
  END LOOP;
END $$;

-- The support session: the grant a platform admin's login session is bound to (global table, no foreign key: grants live in club tables).
ALTER TABLE login_session ADD COLUMN support_grant_id uuid;
COMMENT ON COLUMN login_session.support_grant_id IS 'class: meta';
