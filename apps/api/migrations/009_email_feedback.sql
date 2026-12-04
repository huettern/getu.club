-- E-mail login, one-time link purposes, mail outbox, feedback.
-- Usernames and passwords are not touched: existing logins keep working until `usernameLoginUntil`.
ALTER TABLE person ADD COLUMN email text, ADD COLUMN email_verified_at timestamptz;
CREATE UNIQUE INDEX person_email_lower ON person (lower(email));

ALTER TABLE invite
  ADD COLUMN purpose text NOT NULL DEFAULT 'invite' CHECK (purpose IN ('invite', 'reset', 'verify_email')),
  ADD COLUMN email text;
-- a person who already has a password gets a link to set a new one, not a first invitation
UPDATE invite SET purpose = 'reset' WHERE person_id IN (SELECT id FROM person WHERE password_hash IS NOT NULL);

ALTER TABLE login_attempt RENAME COLUMN username TO login;

ALTER TABLE audit_log DROP CONSTRAINT audit_log_area_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_area_check CHECK (area IN ('plan', 'calendar', 'people', 'system', 'auth', 'mail'));

-- a deploy-day deadline for the old username login (setting.value is jsonb: a JSON string)
INSERT INTO setting (key, value) VALUES ('usernameLoginUntil', to_jsonb(((now() AT TIME ZONE 'Europe/Zurich')::date + 42)::text)) ON CONFLICT (key) DO NOTHING;

CREATE TABLE mail_outbox (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  to_addr text NOT NULL,
  reply_to text,
  subject text NOT NULL,
  text_body text NOT NULL,
  html_body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  last_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  person_id uuid REFERENCES person ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('bug', 'idea', 'question')),
  text text NOT NULL,
  page_path text,
  page_title text,
  client jsonb NOT NULL DEFAULT '{}',
  env text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done'))
);
CREATE INDEX feedback_at ON feedback (at DESC);
