-- Search abbreviations, coach hints on elements, Uebungen and Listen.
CREATE TABLE element_abbreviation (
  abbr text PRIMARY KEY,
  expansion text NOT NULL
);
INSERT INTO element_abbreviation (abbr, expansion) VALUES
  ('rw', 'rückwärts'), ('vw', 'vorwärts'), ('sw', 'seitwärts'), ('vl', 'vorlings'), ('rl', 'rücklings'),
  ('geh', 'gehockt'), ('geb', 'gebückt'), ('gegr', 'gegrätscht'), ('ggr', 'gegrätscht'), ('gestr', 'gestreckt'),
  ('gest', 'gestreckt'), ('hst', 'handstand'), ('hs', 'handstand'), ('dr', 'drehung'), ('nsp', 'niedersprung'),
  ('ns', 'niedersprung'), ('halb', '½'), ('oah', 'oberarmhang'), ('uschw', 'unterschwung');

CREATE TABLE element_hint (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  element_id integer NOT NULL REFERENCES element (id),
  author_id uuid NOT NULL REFERENCES person (id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX element_hint_element ON element_hint (element_id);

CREATE TABLE element_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('routine', 'list')),
  name text NOT NULL,
  apparatus text CHECK (apparatus IN ('Bo', 'Re', 'Ba', 'SSB', 'Ri', 'Sp')),
  category text CHECK (category IN ('K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'DH')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES person (id),
  CHECK (kind = 'list' OR apparatus IS NOT NULL),
  CHECK (kind = 'routine' OR category IS NULL)
);

CREATE TABLE element_list_item (
  list_id uuid REFERENCES element_list (id) ON DELETE CASCADE,
  position integer,
  element_id integer NOT NULL REFERENCES element (id),
  note text,
  PRIMARY KEY (list_id, position)
);
CREATE INDEX element_list_item_element ON element_list_item (element_id);

CREATE TABLE element_list_assignee (
  list_id uuid NOT NULL REFERENCES element_list (id) ON DELETE CASCADE,
  person_id uuid REFERENCES person (id),
  group_id uuid REFERENCES training_group (id),
  CHECK ((person_id IS NULL) <> (group_id IS NULL))
);
