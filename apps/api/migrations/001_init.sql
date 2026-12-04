CREATE TABLE app_environment (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  env text NOT NULL CHECK (env IN ('dev', 'test', 'prod'))
);

CREATE TABLE person (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  username text UNIQUE,
  password_hash text,
  roles text[] NOT NULL,
  section text NOT NULL CHECK (section IN ('Tu', 'Ti'))
);

CREATE TABLE discipline (
  code text PRIMARY KEY,
  name text NOT NULL,
  pos int NOT NULL
);

CREATE TABLE training_group (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  level text NOT NULL,
  section text NOT NULL CHECK (section IN ('Tu', 'Ti')),
  coaches_needed int NOT NULL CHECK (coaches_needed >= 0),
  start_time time NOT NULL,
  end_time time NOT NULL,
  hall text NOT NULL
);

CREATE TABLE training (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  group_id uuid NOT NULL REFERENCES training_group,
  start_time time NOT NULL,
  end_time time NOT NULL CHECK (end_time > start_time),
  hall text NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cancelled')),
  disciplines text[] NOT NULL DEFAULT '{}',
  UNIQUE (date, group_id)
);

CREATE TABLE coach_slot (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  training_id uuid NOT NULL REFERENCES training ON DELETE CASCADE,
  person_id uuid REFERENCES person,
  origin text CHECK (origin IN ('regular', 'claimed', 'assigned')),
  CHECK ((person_id IS NULL) = (origin IS NULL))
);
-- a person holds at most one slot per training (NULLs stay distinct: many open slots)
CREATE UNIQUE INDEX coach_slot_person_once ON coach_slot (training_id, person_id);
CREATE INDEX coach_slot_person ON coach_slot (person_id);

CREATE TABLE absence (
  person_id uuid NOT NULL REFERENCES person ON DELETE CASCADE,
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('A', 'E')),
  PRIMARY KEY (person_id, date)
);

CREATE TABLE day_note (
  date date PRIMARY KEY,
  text text NOT NULL
);

CREATE TABLE login_session (
  token_hash text PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES person ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE invite (
  token_hash text PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES person ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
