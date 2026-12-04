CREATE TABLE setting (key text PRIMARY KEY, value jsonb NOT NULL);

-- failed logins per username (unknown usernames too); `since` starts the lock window
CREATE TABLE login_attempt (username text PRIMARY KEY, failures integer NOT NULL, since timestamptz NOT NULL);

-- append only: the API has no update or delete for it
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  person_id uuid REFERENCES person ON DELETE SET NULL,
  actor text NOT NULL,
  area text NOT NULL CHECK (area IN ('plan', 'calendar', 'people', 'system', 'auth')),
  action text NOT NULL,
  text text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_person ON audit_log (person_id);
