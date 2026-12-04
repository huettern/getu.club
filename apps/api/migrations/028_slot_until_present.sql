-- A leader may leave a session early (coach_slot.until_time), and a coach can answer «Anwesend» explicitly (absence kind P);
-- no row stays «keine Angabe». Existing rows are untouched: every absence row was an explicit answer (A or E).
ALTER TABLE coach_slot ADD COLUMN until_time time;
ALTER TABLE absence DROP CONSTRAINT absence_kind_check;
ALTER TABLE absence ADD CONSTRAINT absence_kind_check CHECK (kind IN ('A', 'E', 'P'));
