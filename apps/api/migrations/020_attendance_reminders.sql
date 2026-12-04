-- Attendance reminders: a group can be recorded as explicitly empty; push tokens, per-person settings and the reminder log. All per club.
ALTER TABLE attendance_group ADD COLUMN empty boolean NOT NULL DEFAULT false;

CREATE TABLE push_device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  person_id uuid NOT NULL,
  token text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('android')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (club_id, token),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);
CREATE INDEX push_device_club ON push_device (club_id);

CREATE TABLE person_pref (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  person_id uuid NOT NULL,
  notify_attendance boolean NOT NULL DEFAULT false,
  notify_hour smallint NOT NULL DEFAULT 20 CHECK (notify_hour BETWEEN 0 AND 23),
  notify_every smallint NOT NULL DEFAULT 1 CHECK (notify_every IN (1, 2, 7)),
  PRIMARY KEY (club_id, person_id),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);

CREATE TABLE push_sent (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  person_id uuid NOT NULL,
  sent_on date NOT NULL,
  PRIMARY KEY (club_id, person_id, sent_on),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);

DO $$
DECLARE
  t text;
  scope text := 'nullif(current_setting(''app.club_id'', true), '''')::uuid';
BEGIN
  FOREACH t IN ARRAY ARRAY['push_device', 'person_pref', 'push_sent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY club_isolation ON %I USING (club_id = %s) WITH CHECK (club_id = %s)', t, scope, scope);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO getu_app', t);
  END LOOP;
END $$;
