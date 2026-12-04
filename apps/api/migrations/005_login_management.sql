ALTER TABLE person
  ADD COLUMN login_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN last_login_at timestamptz;
