-- Hall becomes facility (ADR 0014 decision 2): the table, every hall_id column and the names derived from them.
-- The v1 wire keeps hall, hallId and /halls through the route code; the calendar kind hall_closed stays in the database (decision 3).

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

DO $$
DECLARE h record;
BEGIN
  IF to_regclass('hall') IS NULL OR to_regclass('facility') IS NOT NULL THEN
    RAISE EXCEPTION '033 needs the table hall (migration 032) and no table facility';
  END IF;
  -- Migration 032 upper-cased the keys; a key it left behind would escape the manifest's codes.
  FOR h IN SELECT id FROM hall WHERE EXISTS (SELECT 1 FROM jsonb_object_keys(resources) k WHERE k <> upper(k)) LOOP
    RAISE EXCEPTION 'hall %: resource keys are not upper case (migration 032)', h.id;
  END LOOP;
END $$;

ALTER TABLE hall RENAME TO facility;
ALTER TABLE training_time RENAME COLUMN hall_id TO facility_id;
ALTER TABLE session RENAME COLUMN hall_id TO facility_id;
ALTER TABLE calendar_entry RENAME COLUMN hall_id TO facility_id;

-- Renaming a table or column leaves its indexes and constraints with the old names.
ALTER TABLE facility RENAME CONSTRAINT hall_pkey TO facility_pkey;
ALTER TABLE facility RENAME CONSTRAINT hall_club_id_fkey TO facility_club_id_fkey;
ALTER TABLE facility RENAME CONSTRAINT hall_name_key TO facility_name_key;
ALTER TABLE training_time RENAME CONSTRAINT training_time_hall_id_club_fkey TO training_time_facility_id_club_fkey;
ALTER TABLE session RENAME CONSTRAINT session_hall_id_club_fkey TO session_facility_id_club_fkey;
ALTER TABLE calendar_entry RENAME CONSTRAINT calendar_entry_hall_id_club_fkey TO calendar_entry_facility_id_club_fkey;
ALTER INDEX hall_club RENAME TO facility_club;
ALTER INDEX hall_club_id RENAME TO facility_club_id;

-- The manifest's default, as migration 032 set it; the v1 contract step makes it '{}'.
ALTER TABLE facility ALTER COLUMN resources SET DEFAULT '{"BA":1,"RE":1,"BO":1,"SSB":0,"SR":1,"SP":1}';

COMMENT ON COLUMN facility.id IS 'class: structure';
COMMENT ON COLUMN facility.club_id IS 'class: structure';
COMMENT ON COLUMN facility.name IS 'class: club_words';
COMMENT ON COLUMN facility.resources IS 'class: structure';
COMMENT ON COLUMN facility.archived IS 'class: structure';
COMMENT ON COLUMN training_time.facility_id IS 'class: structure';
COMMENT ON COLUMN session.facility_id IS 'class: structure';
COMMENT ON COLUMN calendar_entry.facility_id IS 'class: structure';
