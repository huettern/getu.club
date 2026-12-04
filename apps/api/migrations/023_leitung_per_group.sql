-- J+S: a coach's function, Leitung per group instead of per day, Lagertag with a day duration, Fahrt per day and person, audit area `settings`.
ALTER TABLE person ADD COLUMN coach_function text NOT NULL DEFAULT 'leiter' CHECK (coach_function IN ('leiter', 'hilfsleiter'));

ALTER TABLE attendance_day DROP CONSTRAINT attendance_day_kind_check;
ALTER TABLE attendance_day ADD CONSTRAINT attendance_day_kind_check CHECK (kind IN ('Training', 'Wettkampf', 'Trainingstag', 'Lagertag'));
ALTER TABLE attendance_day ADD COLUMN duration_min int CHECK (duration_min IN (45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300));

ALTER TABLE audit_log DROP CONSTRAINT audit_log_area_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_area_check CHECK (area IN ('plan', 'calendar', 'people', 'system', 'auth', 'mail', 'elements', 'settings'));

-- Leitung per group. A saved day leader becomes a leader of every group of that date where they held a coach slot; one who held no slot
-- becomes a leader of every recorded group (attendance_group) of that date, so nobody loses an Einsatz. A leader on a date without a
-- recorded group has no group to go to and is dropped (the NOTICE counts both cases and the drops).
ALTER TABLE attendance_leader DROP CONSTRAINT attendance_leader_pkey;
ALTER TABLE attendance_leader ADD COLUMN group_id uuid, ADD COLUMN function text NOT NULL DEFAULT 'leiter' CHECK (function IN ('leiter', 'hilfsleiter'));

DO $$
DECLARE
  by_slot int;
  by_recorded int;
  dropped int;
BEGIN
  INSERT INTO attendance_leader (club_id, date, person_id, group_id, function)
  SELECT DISTINCT l.club_id, l.date, l.person_id, gs.group_id, p.coach_function
  FROM attendance_leader l JOIN person p ON p.id = l.person_id
  JOIN coach_slot s ON s.person_id = l.person_id AND s.club_id = l.club_id
  JOIN group_session gs ON gs.id = s.group_session_id
  JOIN session x ON x.id = gs.session_id AND x.date = l.date
  WHERE l.group_id IS NULL;
  GET DIAGNOSTICS by_slot = ROW_COUNT;

  INSERT INTO attendance_leader (club_id, date, person_id, group_id, function)
  SELECT l.club_id, l.date, l.person_id, ag.group_id, p.coach_function
  FROM attendance_leader l JOIN person p ON p.id = l.person_id
  JOIN attendance_group ag ON ag.date = l.date AND ag.club_id = l.club_id
  WHERE l.group_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM attendance_leader n WHERE n.date = l.date AND n.person_id = l.person_id AND n.club_id = l.club_id AND n.group_id IS NOT NULL);
  GET DIAGNOSTICS by_recorded = ROW_COUNT;

  DELETE FROM attendance_leader WHERE group_id IS NULL;
  GET DIAGNOSTICS dropped = ROW_COUNT;
  RAISE NOTICE 'attendance_leader: % rows through a coach slot, % through the recorded groups, % day leaders without a group dropped', by_slot, by_recorded, dropped;
END $$;

ALTER TABLE attendance_leader ALTER COLUMN group_id SET NOT NULL;
ALTER TABLE attendance_leader ADD PRIMARY KEY (date, group_id, person_id);
ALTER TABLE attendance_leader ADD CONSTRAINT attendance_leader_group_id_club_fkey FOREIGN KEY (club_id, group_id) REFERENCES training_group (club_id, id);

-- Fahrt: who drove on a Wettkampf day, once per person and day
CREATE TABLE attendance_driver (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  date date NOT NULL,
  person_id uuid NOT NULL,
  PRIMARY KEY (club_id, date, person_id),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id)
);
CREATE INDEX attendance_driver_club ON attendance_driver (club_id);
ALTER TABLE attendance_driver ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_driver FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON attendance_driver USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_driver TO getu_app;
