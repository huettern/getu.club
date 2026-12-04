-- Trainingsplan: Training (recurring unit) > training times, groups, sessions, group sessions.
-- The demonstrator's "training" (one group on one date) becomes a group session; existing rows are migrated 1:1.
ALTER TABLE training RENAME TO legacy_training;
ALTER INDEX training_pkey RENAME TO legacy_training_pkey; -- the new table takes the name

CREATE TABLE training (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  pos int NOT NULL,
  archived boolean NOT NULL DEFAULT false
);

CREATE TABLE training_time (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  training_id uuid NOT NULL REFERENCES training,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  hall text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  CHECK (end_time > start_time),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

-- every old group becomes its own training (same id); times are what its old trainings actually used
INSERT INTO training (id, name, pos)
  SELECT id, name, (row_number() OVER (ORDER BY section = 'Ti', name))::int FROM training_group;
INSERT INTO training_time (training_id, weekday, start_time, end_time, hall, valid_from)
  SELECT group_id, extract(isodow FROM date)::int, start_time, end_time, hall, min(date)
  FROM legacy_training GROUP BY group_id, extract(isodow FROM date), start_time, end_time, hall;

ALTER TABLE training_group
  ADD COLUMN training_id uuid REFERENCES training,
  ADD COLUMN rotation text[] NOT NULL DEFAULT '{}',
  ADD COLUMN per_session int NOT NULL DEFAULT 0,
  ADD COLUMN pos int NOT NULL DEFAULT 0,
  ADD COLUMN archived boolean NOT NULL DEFAULT false;
UPDATE training_group SET training_id = id, pos = (SELECT t.pos FROM training t WHERE t.id = training_group.id);
ALTER TABLE training_group
  ALTER COLUMN training_id SET NOT NULL,
  ALTER COLUMN pos DROP DEFAULT,
  DROP COLUMN start_time, DROP COLUMN end_time, DROP COLUMN hall, DROP COLUMN section,
  ADD CONSTRAINT training_group_per_session CHECK (per_session BETWEEN 0 AND cardinality(rotation));

CREATE TABLE regular_coach (
  group_id uuid NOT NULL REFERENCES training_group,
  training_time_id uuid NOT NULL REFERENCES training_time ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES person,
  PRIMARY KEY (group_id, training_time_id, person_id)
);

CREATE TABLE calendar_entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_date date NOT NULL,
  to_date date NOT NULL,
  label text NOT NULL,
  no_training boolean NOT NULL DEFAULT false,
  training_id uuid REFERENCES training,
  CHECK (to_date >= from_date)
);
INSERT INTO calendar_entry (from_date, to_date, label) SELECT date, date, text FROM day_note;
DROP TABLE day_note;

CREATE TABLE session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  training_id uuid NOT NULL REFERENCES training,
  training_time_id uuid REFERENCES training_time ON DELETE SET NULL,
  date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL CHECK (end_time > start_time),
  hall text NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled')),
  edited boolean NOT NULL DEFAULT false,
  UNIQUE (training_id, date, start_time)
);
CREATE INDEX session_date ON session (date);

CREATE TABLE group_session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES session ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES training_group,
  disciplines text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled')),
  edited boolean NOT NULL DEFAULT false,
  UNIQUE (session_id, group_id)
);

-- session and group session reuse the old training's id, so coach slots can be re-pointed by plain copy
INSERT INTO session (id, training_id, training_time_id, date, start_time, end_time, hall, status)
  SELECT l.id, l.group_id, tt.id, l.date, l.start_time, l.end_time, l.hall, l.status
  FROM legacy_training l JOIN training_time tt
    ON tt.training_id = l.group_id AND tt.weekday = extract(isodow FROM l.date)
   AND tt.start_time = l.start_time AND tt.end_time = l.end_time AND tt.hall = l.hall;
INSERT INTO group_session (id, session_id, group_id, disciplines, status)
  SELECT id, id, group_id, disciplines, status FROM legacy_training;

ALTER TABLE coach_slot ADD COLUMN group_session_id uuid REFERENCES group_session ON DELETE CASCADE;
UPDATE coach_slot SET group_session_id = training_id;
ALTER TABLE coach_slot ALTER COLUMN group_session_id SET NOT NULL;
ALTER TABLE coach_slot DROP COLUMN training_id; -- also drops coach_slot_person_once
CREATE UNIQUE INDEX coach_slot_person_once ON coach_slot (group_session_id, person_id);
DROP TABLE legacy_training;
