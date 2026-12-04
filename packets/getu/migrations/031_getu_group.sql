-- Moves the rotation settings of a group out of the core table training_group (ADR 0014 decision 6).
-- Migration 032 drops the old columns after it checks that every group has a row here.

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

-- Upper-cases one GeTu resource code, and aborts the whole migration on anything else (a NULL included), naming the row in `what`.
CREATE FUNCTION pg_temp.getu_code(c text, what text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF c IS NULL OR upper(c) NOT IN ('BA', 'RE', 'BO', 'SSB', 'SR', 'SP') THEN RAISE EXCEPTION '% has the resource code "%", which is not a GeTu code', what, c; END IF;
  RETURN upper(c);
END $$;

CREATE TABLE packet_getu_group (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  group_id uuid NOT NULL,
  rotation text[] NOT NULL,
  per_session int NOT NULL,
  PRIMARY KEY (club_id, group_id),
  FOREIGN KEY (club_id, group_id) REFERENCES training_group (club_id, id) ON DELETE CASCADE,
  CONSTRAINT packet_getu_group_per_session CHECK (per_session BETWEEN 0 AND cardinality(rotation))
);

INSERT INTO packet_getu_group (club_id, group_id, rotation, per_session)
  SELECT g.club_id, g.id,
    ARRAY(SELECT pg_temp.getu_code(r.c, format('training_group %s (rotation)', g.id)) FROM unnest(g.rotation) WITH ORDINALITY r(c, o) ORDER BY r.o),
    g.per_session
  FROM training_group g;

ALTER TABLE packet_getu_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE packet_getu_group FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON packet_getu_group USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON packet_getu_group TO getu_app;

COMMENT ON COLUMN packet_getu_group.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_group.group_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_group.rotation IS 'class: structure';
COMMENT ON COLUMN packet_getu_group.per_session IS 'class: structure';

DROP FUNCTION pg_temp.getu_code(text, text);
