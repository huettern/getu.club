-- Self-registration (ADR 0026). One row per registration mail, for known addresses too. Global, no club.
CREATE TABLE registration (
  token_hash text PRIMARY KEY,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN registration.token_hash IS 'class: meta';
COMMENT ON COLUMN registration.email IS 'class: meta';
COMMENT ON COLUMN registration.created_at IS 'class: meta';

-- The processing agreement and the club terms. No foreign key: the proof outlives the account.
ALTER TABLE club ADD COLUMN terms_version text, ADD COLUMN terms_accepted_at timestamptz, ADD COLUMN terms_accepted_by uuid;
COMMENT ON COLUMN club.terms_version IS 'class: meta';
COMMENT ON COLUMN club.terms_accepted_at IS 'class: meta';
COMMENT ON COLUMN club.terms_accepted_by IS 'class: meta';

-- Mails without a club: visible only while no club is set.
ALTER TABLE mail_outbox ALTER COLUMN club_id DROP NOT NULL;
CREATE POLICY no_club ON mail_outbox
  USING (club_id IS NULL AND nullif(current_setting('app.club_id', true), '') IS NULL)
  WITH CHECK (club_id IS NULL AND nullif(current_setting('app.club_id', true), '') IS NULL);
