-- API keys are login sessions with scopes (ADR 0031). Additive: the server before it never finds a key row, because it looks up bare hashes.
ALTER TABLE login_session
  ADD COLUMN key_id uuid UNIQUE,
  ADD COLUMN key_name text CHECK (char_length(key_name) BETWEEN 1 AND 60),
  ADD COLUMN key_scopes text[],
  ADD COLUMN key_created_at timestamptz,
  ADD COLUMN key_last_used_at timestamptz,
  -- A key has all its columns, a club and the prefix, and never acts for anybody; a login has none of them.
  ADD CONSTRAINT login_session_key CHECK (CASE WHEN starts_with(token_hash, 'api:')
    THEN num_nulls(club_id, key_id, key_name, key_scopes, key_created_at) = 0 AND num_nonnulls(acting_role, acting_person_id, support_grant_id) = 0
    ELSE num_nonnulls(key_id, key_name, key_scopes, key_created_at, key_last_used_at) = 0 END);
COMMENT ON COLUMN login_session.key_id IS 'class: meta';
COMMENT ON COLUMN login_session.key_name IS 'class: meta';
COMMENT ON COLUMN login_session.key_scopes IS 'class: meta';
COMMENT ON COLUMN login_session.key_created_at IS 'class: meta';
COMMENT ON COLUMN login_session.key_last_used_at IS 'class: meta';
