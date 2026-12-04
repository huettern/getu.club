-- STV element catalogue (content-addressed pictograms, run record) and the audit area `elements`.
CREATE TABLE element_pictogram (
  sha256 text PRIMARY KEY,
  png bytea NOT NULL,
  thumb bytea NOT NULL,
  bytes integer NOT NULL
);

CREATE TABLE element (
  id integer PRIMARY KEY, -- STV catalogue id
  title text NOT NULL,
  apparatus text CHECK (apparatus IN ('Bo', 'Re', 'Ba', 'SSB', 'Ri', 'Sp')),
  difficulty text,
  levels text[] NOT NULL DEFAULT '{}',
  groups text[] NOT NULL DEFAULT '{}',
  criteria text[] NOT NULL DEFAULT '{}',
  pictogram text REFERENCES element_pictogram (sha256),
  withdrawn_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX element_apparatus ON element (apparatus);
CREATE INDEX element_levels ON element USING GIN (levels);
CREATE INDEX element_pictogram_ref ON element (pictogram);

CREATE TABLE element_import (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid REFERENCES person (id),
  file_sha256 text NOT NULL,
  summary jsonb NOT NULL
);

ALTER TABLE audit_log DROP CONSTRAINT audit_log_area_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_area_check CHECK (area IN ('plan', 'calendar', 'people', 'system', 'auth', 'mail', 'elements'));
