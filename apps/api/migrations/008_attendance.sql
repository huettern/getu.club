-- no cascade deletes: nothing that has attendance is deleted
CREATE TABLE attendance_day (
  date date PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('Training', 'Wettkampf', 'Trainingstag')),
  saved_by uuid REFERENCES person,
  saved_at timestamptz
);
CREATE TABLE attendance_leader (
  date date NOT NULL,
  person_id uuid NOT NULL REFERENCES person,
  PRIMARY KEY (date, person_id)
);
CREATE TABLE attendance_group (
  date date NOT NULL,
  group_id uuid NOT NULL REFERENCES training_group,
  recorded_by uuid REFERENCES person,
  recorded_at timestamptz,
  PRIMARY KEY (date, group_id)
);
-- present rows only; a person is present once per date
CREATE TABLE attendance (
  date date NOT NULL,
  person_id uuid NOT NULL REFERENCES person,
  group_id uuid NOT NULL REFERENCES training_group,
  PRIMARY KEY (date, person_id)
);
CREATE TABLE attendance_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  person_id uuid REFERENCES person,
  group_id uuid REFERENCES training_group,
  text text NOT NULL,
  detail jsonb
);
CREATE INDEX attendance_log_day ON attendance_log (date, at DESC);
