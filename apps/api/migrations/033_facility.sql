-- Hall becomes facility (ADR 0014 decision 2): the table, every hall_id column and the names derived from them.
-- The v1 wire keeps hall, hallId and /halls through the route code; the calendar kind hall_closed stays in the database (decision 3).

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

COMMENT ON COLUMN facility.id IS 'class: structure';
COMMENT ON COLUMN facility.club_id IS 'class: structure';
COMMENT ON COLUMN facility.name IS 'class: club_words';
COMMENT ON COLUMN facility.resources IS 'class: structure';
COMMENT ON COLUMN facility.archived IS 'class: structure';
COMMENT ON COLUMN training_time.facility_id IS 'class: structure';
COMMENT ON COLUMN session.facility_id IS 'class: structure';
COMMENT ON COLUMN calendar_entry.facility_id IS 'class: structure';
