-- Attendance per session (ADR 0015 decision 8). A row with a session_id belongs to that group session; a row without one is a day row (a day without a planned session of the group).
-- Existing rows go to the group's earliest planned group session of their date, which is what the exports used, so every v1 answer stays the same.
SELECT set_config('row_security', 'off', true);

-- Targets of the two composite keys: a row's group is in its session, and its date is the session's.
CREATE UNIQUE INDEX group_session_club_session_group ON group_session (club_id, session_id, group_id);
CREATE UNIQUE INDEX session_club_id_date ON session (club_id, id, date);

ALTER TABLE attendance_group ADD COLUMN session_id uuid;
ALTER TABLE attendance ADD COLUMN session_id uuid;
ALTER TABLE attendance_leader ADD COLUMN session_id uuid;
COMMENT ON COLUMN attendance_group.session_id IS 'class: structure';
COMMENT ON COLUMN attendance.session_id IS 'class: structure';
COMMENT ON COLUMN attendance_leader.session_id IS 'class: structure';

DO $$
DECLARE
  t text;
  n int;
  summary text := '';
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_group', 'attendance', 'attendance_leader'] LOOP
    -- A group has one session per training, date and start time, so the earliest planned one is unique.
    EXECUTE format($f$UPDATE %I r SET session_id = (
      SELECT x.id FROM group_session gs JOIN session x ON x.id = gs.session_id
      WHERE gs.club_id = r.club_id AND gs.group_id = r.group_id AND x.date = r.date AND x.status = 'planned' AND gs.status = 'planned'
      ORDER BY x.start_time LIMIT 1)$f$, t);
    EXECUTE format('SELECT count(*) FROM %I WHERE session_id IS NULL', t) INTO n;
    summary := summary || format(' %s: %s day rows;', t, n);
    -- The old primary key (a nullable column cannot be in one) goes.
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t, (SELECT conname FROM pg_constraint WHERE conrelid = t::regclass AND contype = 'p'));
  END LOOP;
  RAISE NOTICE 'attendance per session:%', summary;
END $$;

ALTER TABLE attendance_group ADD CONSTRAINT attendance_group_session_key UNIQUE NULLS NOT DISTINCT (club_id, date, session_id, group_id);
ALTER TABLE attendance ADD CONSTRAINT attendance_session_key UNIQUE NULLS NOT DISTINCT (club_id, date, session_id, person_id);
ALTER TABLE attendance_leader ADD CONSTRAINT attendance_leader_session_key UNIQUE NULLS NOT DISTINCT (club_id, date, session_id, group_id, person_id);

-- No cascade: a session or group session with attendance is never deleted.
ALTER TABLE attendance_group ADD CONSTRAINT attendance_group_session_fkey FOREIGN KEY (club_id, session_id, group_id) REFERENCES group_session (club_id, session_id, group_id);
ALTER TABLE attendance_group ADD CONSTRAINT attendance_group_session_date_fkey FOREIGN KEY (club_id, session_id, date) REFERENCES session (club_id, id, date);
ALTER TABLE attendance ADD CONSTRAINT attendance_session_fkey FOREIGN KEY (club_id, session_id, group_id) REFERENCES group_session (club_id, session_id, group_id);
ALTER TABLE attendance ADD CONSTRAINT attendance_session_date_fkey FOREIGN KEY (club_id, session_id, date) REFERENCES session (club_id, id, date);
ALTER TABLE attendance_leader ADD CONSTRAINT attendance_leader_session_fkey FOREIGN KEY (club_id, session_id, group_id) REFERENCES group_session (club_id, session_id, group_id);
ALTER TABLE attendance_leader ADD CONSTRAINT attendance_leader_session_date_fkey FOREIGN KEY (club_id, session_id, date) REFERENCES session (club_id, id, date);

-- The foreign keys' lookups on the group session side (the unique keys lead with the date).
CREATE INDEX attendance_group_session ON attendance_group (club_id, session_id);
CREATE INDEX attendance_session ON attendance (club_id, session_id);
CREATE INDEX attendance_leader_session ON attendance_leader (club_id, session_id);
