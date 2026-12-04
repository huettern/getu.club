-- Read-only feedback feed for scripts. Global (no club_id, no RLS): keys are created and revoked with the owner connection (feedback-key CLI); the API role only checks a key and stamps its last use.
CREATE TABLE feedback_api_key (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 1 AND 100),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
REVOKE ALL ON feedback_api_key FROM getu_app;
GRANT SELECT ON feedback_api_key TO getu_app;
GRANT UPDATE (last_used_at) ON feedback_api_key TO getu_app;
