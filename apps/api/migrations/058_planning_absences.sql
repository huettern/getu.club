-- Recurring regular coaches, calendar entries for single groups and planned absences of participants (ADR 0029). Additive: the server before it keeps working.

ALTER TABLE regular_coach
  ADD COLUMN every_weeks int NOT NULL DEFAULT 1 CHECK (every_weeks BETWEEN 1 AND 52),
  ADD COLUMN starts_on date,
  ADD COLUMN ends_on date,
  ADD CONSTRAINT regular_coach_anchor CHECK (every_weeks = 1 OR starts_on IS NOT NULL),
  ADD CONSTRAINT regular_coach_range CHECK (ends_on >= starts_on);
COMMENT ON COLUMN regular_coach.every_weeks IS 'class: structure';
COMMENT ON COLUMN regular_coach.starts_on IS 'class: structure';
COMMENT ON COLUMN regular_coach.ends_on IS 'class: structure';

CREATE UNIQUE INDEX IF NOT EXISTS calendar_entry_club_id ON calendar_entry (club_id, id);

CREATE TABLE calendar_entry_group (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  entry_id uuid NOT NULL,
  group_id uuid NOT NULL,
  PRIMARY KEY (club_id, entry_id, group_id),
  FOREIGN KEY (club_id, entry_id) REFERENCES calendar_entry (club_id, id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, group_id) REFERENCES training_group (club_id, id) ON DELETE CASCADE
);
CREATE INDEX calendar_entry_group_group ON calendar_entry_group (club_id, group_id);

CREATE TABLE participant_absence (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  person_id uuid NOT NULL,
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('A', 'E')),
  PRIMARY KEY (club_id, person_id, date),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);
CREATE INDEX participant_absence_date ON participant_absence (club_id, date);

ALTER TABLE calendar_entry_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_entry_group FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON calendar_entry_group USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_entry_group TO getu_app;
ALTER TABLE participant_absence ENABLE ROW LEVEL SECURITY;
ALTER TABLE participant_absence FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON participant_absence USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON participant_absence TO getu_app;

COMMENT ON COLUMN calendar_entry_group.club_id IS 'class: structure';
COMMENT ON COLUMN calendar_entry_group.entry_id IS 'class: structure';
COMMENT ON COLUMN calendar_entry_group.group_id IS 'class: structure';
COMMENT ON COLUMN participant_absence.club_id IS 'class: structure';
COMMENT ON COLUMN participant_absence.person_id IS 'class: structure';
COMMENT ON COLUMN participant_absence.date IS 'class: structure';
COMMENT ON COLUMN participant_absence.kind IS 'class: structure';
