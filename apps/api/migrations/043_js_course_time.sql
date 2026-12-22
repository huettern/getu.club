-- A J+S course covers weekly training times and has a place and a leader function per person (ADR 0015 decisions 2, 3, 5 and 9).
-- A course keeps its sessions: the copy below gives every old course the slots of its groups' training times and of its existing sessions.
SELECT set_config('row_security', 'off', true);

ALTER TABLE js_course ADD COLUMN place text CHECK (place IS NULL OR (char_length(place) BETWEEN 1 AND 100 AND place = btrim(place)));
COMMENT ON COLUMN js_course.place IS 'class: js';

CREATE TABLE js_course_time (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  course_id uuid NOT NULL,
  training_id uuid NOT NULL,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  PRIMARY KEY (club_id, course_id, training_id, weekday, start_time),
  FOREIGN KEY (club_id, course_id) REFERENCES js_course (club_id, id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, training_id) REFERENCES training (club_id, id) ON DELETE CASCADE
);
CREATE TABLE js_course_function (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  course_id uuid NOT NULL,
  person_id uuid NOT NULL,
  function text NOT NULL CHECK (function IN ('leiter', 'hilfsleiter')),
  PRIMARY KEY (club_id, course_id, person_id),
  FOREIGN KEY (club_id, course_id) REFERENCES js_course (club_id, id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['js_course_time', 'js_course_function'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($f$CREATE POLICY club_isolation ON %I USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid)$f$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO getu_app', t);
  END LOOP;
END $$;
COMMENT ON COLUMN js_course_time.club_id IS 'class: structure';
COMMENT ON COLUMN js_course_time.course_id IS 'class: structure';
COMMENT ON COLUMN js_course_time.training_id IS 'class: structure';
COMMENT ON COLUMN js_course_time.weekday IS 'class: structure';
COMMENT ON COLUMN js_course_time.start_time IS 'class: structure';
COMMENT ON COLUMN js_course_function.club_id IS 'class: structure';
COMMENT ON COLUMN js_course_function.course_id IS 'class: structure';
COMMENT ON COLUMN js_course_function.person_id IS 'class: js';
COMMENT ON COLUMN js_course_function.function IS 'class: js';

-- Every training time of the trainings of a course's groups, and the slot of every session in its period that has a group session of one of its groups
-- (a session's slot is that of its training time, else its own weekday and start time: this keeps one-offs and the sessions of changed or deleted times).
INSERT INTO js_course_time (club_id, course_id, training_id, weekday, start_time)
  SELECT c.club_id, c.id, tt.training_id, tt.weekday, tt.start_time
  FROM js_course c JOIN js_course_group cg ON cg.course_id = c.id JOIN training_group g ON g.id = cg.group_id JOIN training_time tt ON tt.training_id = g.training_id
  UNION
  SELECT c.club_id, c.id, x.training_id, COALESCE(tt.weekday, extract(isodow FROM x.date)::int), COALESCE(tt.start_time, x.start_time)
  FROM js_course c JOIN js_course_group cg ON cg.course_id = c.id JOIN group_session gs ON gs.group_id = cg.group_id
    JOIN session x ON x.id = gs.session_id AND x.date BETWEEN c.date_from AND c.date_to LEFT JOIN training_time tt ON tt.id = x.training_time_id;

DO $$
DECLARE
  r record;
BEGIN
  -- A course cut by group gains the other groups' sessions of the training: the J+S coach decides (ADR 0015 decision 9), so no exception.
  FOR r IN
    SELECT DISTINCT c.id AS course, g.training_id AS training FROM js_course c JOIN js_course_group cg ON cg.course_id = c.id JOIN training_group g ON g.id = cg.group_id
    WHERE EXISTS (SELECT 1 FROM training_group g2 WHERE g2.training_id = g.training_id AND NOT g2.archived
        AND NOT EXISTS (SELECT 1 FROM js_course_group c2 WHERE c2.course_id = c.id AND c2.group_id = g2.id)
        AND EXISTS (SELECT 1 FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE gs.group_id = g2.id AND x.date BETWEEN c.date_from AND c.date_to))
    ORDER BY 1, 2 LOOP
    RAISE NOTICE 'js course % is cut by group in training %', r.course, r.training;
  END LOOP;
END $$;

DROP TABLE js_course_group;
