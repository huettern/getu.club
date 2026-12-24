-- Contests, their gymnasts and grades (ADR 0019). Name, category and grade are sealed only: there is no plaintext column, now or later (amendment 7).
-- It only adds, and widens the check on `club.features` by `contests`.
SELECT set_config('row_security', 'off', true);

CREATE TABLE contest (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  id uuid PRIMARY KEY,
  packet text NOT NULL,
  date date NOT NULL,
  disciplines text[] NOT NULL CHECK (cardinality(disciplines) BETWEEN 1 AND 20),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'live', 'closed')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  name_ct bytea NOT NULL CHECK (octet_length(name_ct) >= 78 AND get_byte(name_ct, 0) = 1 AND get_byte(name_ct, 1) = 1),
  UNIQUE (club_id, id)
);
CREATE INDEX contest_date ON contest (club_id, date);

CREATE TABLE contest_entry (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  id uuid PRIMARY KEY,
  contest_id uuid NOT NULL,
  person_id uuid NOT NULL,
  disciplines text[] NOT NULL CHECK (cardinality(disciplines) BETWEEN 1 AND 20),
  category_ct bytea NOT NULL CHECK (octet_length(category_ct) >= 78 AND get_byte(category_ct, 0) = 1 AND get_byte(category_ct, 1) = 2),
  UNIQUE (club_id, id),
  UNIQUE (contest_id, person_id),
  FOREIGN KEY (club_id, contest_id) REFERENCES contest (club_id, id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE
);
CREATE INDEX contest_entry_person ON contest_entry (club_id, person_id);

CREATE TABLE contest_score (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  id uuid PRIMARY KEY,
  entry_id uuid NOT NULL,
  discipline text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  value_ct bytea NOT NULL CHECK (octet_length(value_ct) >= 78 AND get_byte(value_ct, 0) = 1 AND get_byte(value_ct, 1) = 2),
  UNIQUE (entry_id, discipline),
  FOREIGN KEY (club_id, entry_id) REFERENCES contest_entry (club_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contest', 'contest_entry', 'contest_score'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($f$CREATE POLICY club_isolation ON %I USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid)$f$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO getu_app', t);
  END LOOP;
END $$;

COMMENT ON COLUMN contest.club_id IS 'class: structure';
COMMENT ON COLUMN contest.id IS 'class: structure';
COMMENT ON COLUMN contest.packet IS 'class: structure';
COMMENT ON COLUMN contest.date IS 'class: structure';
COMMENT ON COLUMN contest.disciplines IS 'class: structure';
COMMENT ON COLUMN contest.status IS 'class: structure';
COMMENT ON COLUMN contest.updated_at IS 'class: structure';
COMMENT ON COLUMN contest.name_ct IS 'class: club_words';
COMMENT ON COLUMN contest_entry.club_id IS 'class: structure';
COMMENT ON COLUMN contest_entry.id IS 'class: structure';
COMMENT ON COLUMN contest_entry.contest_id IS 'class: structure';
COMMENT ON COLUMN contest_entry.person_id IS 'class: structure';
COMMENT ON COLUMN contest_entry.disciplines IS 'class: structure';
COMMENT ON COLUMN contest_entry.category_ct IS 'class: personal';
COMMENT ON COLUMN contest_score.club_id IS 'class: structure';
COMMENT ON COLUMN contest_score.id IS 'class: structure';
COMMENT ON COLUMN contest_score.entry_id IS 'class: structure';
COMMENT ON COLUMN contest_score.discipline IS 'class: structure';
COMMENT ON COLUMN contest_score.updated_at IS 'class: structure';
COMMENT ON COLUMN contest_score.value_ct IS 'class: personal';

ALTER TABLE club DROP CONSTRAINT club_features_valid;
ALTER TABLE club ADD CONSTRAINT club_features_valid CHECK (
  features <@ ARRAY['trainingsplan', 'attendance', 'elements', 'lists', 'contests']::text[]
  AND ('attendance' <> ALL (features) OR 'trainingsplan' = ANY (features))
  AND ('lists' <> ALL (features) OR 'elements' = ANY (features))
);

-- A delete that cascades (a person, a contest's disciplines, an entry list) must move the contest's ETag too. Not SECURITY DEFINER: the trigger runs with the caller's rights and row-level security.
CREATE FUNCTION contest_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'contest_entry' THEN
    UPDATE contest SET updated_at = now() WHERE id = OLD.contest_id;
  ELSE
    UPDATE contest SET updated_at = now() WHERE id = (SELECT contest_id FROM contest_entry WHERE id = OLD.entry_id);
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER contest_entry_touch AFTER DELETE ON contest_entry FOR EACH ROW EXECUTE FUNCTION contest_touch();
CREATE TRIGGER contest_score_touch AFTER DELETE ON contest_score FOR EACH ROW EXECUTE FUNCTION contest_touch();
