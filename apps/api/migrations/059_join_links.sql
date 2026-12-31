-- Join links and the requests made through them (ADR 0030). Additive: the server before it keeps working.
CREATE TABLE join_link (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  token_hash text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('coach', 'head_coach')),
  single_use boolean NOT NULL,
  approval boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX join_link_club ON join_link (club_id);

-- One row per confirmation mail; with names it waits for approval. No foreign key to the link: a waiting request outlives it.
CREATE TABLE join_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  link_id uuid NOT NULL,
  code_hash text NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('coach', 'head_coach')),
  first_name text,
  last_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CONSTRAINT join_request_confirmed CHECK (num_nonnulls(first_name, last_name, confirmed_at) IN (0, 3))
);
CREATE INDEX join_request_club ON join_request (club_id, email);

ALTER TABLE join_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_link FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON join_link USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
-- The public page knows only the token: its hash shows that one row, read only.
CREATE POLICY by_token ON join_link FOR SELECT USING (token_hash = nullif(current_setting('app.token_hash', true), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON join_link TO getu_app;
ALTER TABLE join_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_request FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON join_request USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON join_request TO getu_app;

COMMENT ON COLUMN join_link.id IS 'class: meta';
COMMENT ON COLUMN join_link.club_id IS 'class: meta';
COMMENT ON COLUMN join_link.token_hash IS 'class: meta';
COMMENT ON COLUMN join_link.role IS 'class: meta';
COMMENT ON COLUMN join_link.single_use IS 'class: meta';
COMMENT ON COLUMN join_link.approval IS 'class: meta';
COMMENT ON COLUMN join_link.created_at IS 'class: meta';
COMMENT ON COLUMN join_link.expires_at IS 'class: meta';
COMMENT ON COLUMN join_request.id IS 'class: meta';
COMMENT ON COLUMN join_request.club_id IS 'class: meta';
COMMENT ON COLUMN join_request.link_id IS 'class: meta';
COMMENT ON COLUMN join_request.code_hash IS 'class: meta';
COMMENT ON COLUMN join_request.email IS 'class: meta';
COMMENT ON COLUMN join_request.role IS 'class: meta';
COMMENT ON COLUMN join_request.first_name IS 'class: personal';
COMMENT ON COLUMN join_request.last_name IS 'class: personal';
COMMENT ON COLUMN join_request.created_at IS 'class: meta';
COMMENT ON COLUMN join_request.confirmed_at IS 'class: meta';
