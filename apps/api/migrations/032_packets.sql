-- Adds packets to the core schema (ADR 0014 decisions 4 to 6).
-- Each club gets a list of packets and each training a packet, resource codes are stored upper case, and the group settings and the discipline table go.
-- The v1 wire keeps its spelling through apps/api/src/v1codes.ts.

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

-- Migration 031 must have written one row per group; this guard is the one place a core migration names a packet table.
DO $$
BEGIN
  IF to_regclass('packet_getu_group') IS NOT NULL THEN
    IF (SELECT count(*) FROM packet_getu_group) = (SELECT count(*) FROM training_group) THEN RETURN; END IF;
  END IF;
  RAISE EXCEPTION '032 needs packet_getu_group with one row per training_group (migration 031)';
END $$;

-- The discipline rows are dropped, so they must equal the manifest's as code|name in order; an empty table (a fresh database) passes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM discipline)
     AND (SELECT array_agg(upper(code) || '|' || name ORDER BY pos, code) FROM discipline)
       IS DISTINCT FROM ARRAY['BA|Barren', 'RE|Reck', 'BO|Boden', 'SSB|Schulstufenbarren', 'SR|Schaukelringe', 'SP|Sprung'] THEN
    RAISE EXCEPTION 'the discipline rows differ from the GeTu manifest: %', (SELECT string_agg(code || '|' || name, ', ' ORDER BY pos, code) FROM discipline);
  END IF;
END $$;

-- Upper-cases one GeTu resource code, and aborts the whole migration on anything else (a NULL included), naming the row in `what`.
CREATE FUNCTION pg_temp.getu_code(c text, what text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF c IS NULL OR upper(c) NOT IN ('BA', 'RE', 'BO', 'SSB', 'SR', 'SP') THEN RAISE EXCEPTION '% has the resource code "%", which is not a GeTu code', what, c; END IF;
  RETURN upper(c);
END $$;

ALTER TABLE club
  ADD COLUMN packets text[] NOT NULL DEFAULT '{getu}',
  -- While v1 is served only GeTu codes and sessions may reach a client; the v1 contract step relaxes this.
  ADD CONSTRAINT club_packets_v1 CHECK (packets <@ ARRAY['getu']::text[]),
  ADD CONSTRAINT club_packets_features CHECK ('elements' <> ALL (features) OR 'getu' = ANY (packets));
COMMENT ON COLUMN club.packets IS 'class: meta';

ALTER TABLE training ADD COLUMN packet text NOT NULL DEFAULT 'getu';
-- The default stays until the v1 contract step because tests and the seed insert trainings directly.
COMMENT ON COLUMN training.packet IS 'class: structure';

ALTER TABLE group_session RENAME COLUMN disciplines TO resources;
UPDATE group_session SET resources = ARRAY(SELECT pg_temp.getu_code(r.c, format('group_session %s', group_session.id)) FROM unnest(resources) WITH ORDINALITY r(c, o) ORDER BY r.o);
COMMENT ON COLUMN group_session.resources IS 'class: structure';

-- Two hall.resources keys that collide once upper-cased, or a key that is no GeTu code, abort the migration.
DO $$
DECLARE h record;
BEGIN
  FOR h IN SELECT id, resources FROM hall LOOP
    IF (SELECT count(*) FROM jsonb_object_keys(h.resources)) <> (SELECT count(DISTINCT upper(k)) FROM jsonb_object_keys(h.resources) k) THEN
      RAISE EXCEPTION 'hall %: resource keys collide once upper-cased', h.id;
    END IF;
    PERFORM pg_temp.getu_code(k, format('hall %s', h.id)) FROM jsonb_object_keys(h.resources) k;
  END LOOP;
END $$;
UPDATE hall SET resources = COALESCE((SELECT jsonb_object_agg(upper(e.k), e.v) FROM jsonb_each(hall.resources) e(k, v)), '{}');
ALTER TABLE hall ALTER COLUMN resources SET DEFAULT '{"BA":1,"RE":1,"BO":1,"SSB":0,"SR":1,"SP":1}';
-- The default above is the manifest's, and stays until the v1 contract step.

ALTER TABLE training_group DROP COLUMN rotation, DROP COLUMN per_session;
-- Dropping the columns also drops the CHECK training_group_per_session.
DROP TABLE discipline;

DROP FUNCTION pg_temp.getu_code(text, text);
