-- Sealed columns of the core tables (ADR 0020 decisions 4 and 5, pull request 7). It only adds: released apps keep writing plaintext, and a plaintext write nulls the ciphertext next to it.
SELECT set_config('row_security', 'off', true);

-- Epoch of an envelope (crypto spec §5: suite 1, scope 1, epoch 4 big endian), for the reseal queries.
CREATE FUNCTION sealed_epoch(ct bytea) RETURNS integer LANGUAGE sql IMMUTABLE STRICT AS
  $$ SELECT (get_byte(ct, 2) << 24) | (get_byte(ct, 3) << 16) | (get_byte(ct, 4) << 8) | get_byte(ct, 5) $$;

-- Base64url without padding, the wire form of a `Ct` property.
CREATE FUNCTION b64u(b bytea) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT translate(replace(encode(b, 'base64'), E'\n', ''), '+/=', '-_') $$;

-- Any change of a plaintext column that does not change the ciphertext next to it in the same write nulls the ciphertext, so a reader never prefers a ciphertext of an older value. Arguments: pairs of plaintext column and sealed column (the blind index is a sealed column of the J+S number).
CREATE FUNCTION seal_null_on_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  i int := 0;
  n jsonb := to_jsonb(NEW);
  o jsonb := to_jsonb(OLD);
BEGIN
  WHILE i < TG_NARGS LOOP
    IF n -> TG_ARGV[i] IS DISTINCT FROM o -> TG_ARGV[i] AND NOT (n -> TG_ARGV[i + 1] IS DISTINCT FROM o -> TG_ARGV[i + 1]) THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[i + 1], NULL));
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END $$;

-- Row ids for the `ad` (decision 4). The unique index is on the id alone: a client-chosen id that any club already uses must clash (409 `id_taken`), so no row of another club is ever found by it.
ALTER TABLE attendance_group ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE attendance_leader ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE js_course_function ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE setting ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

ALTER TABLE training ADD COLUMN name_ct bytea;
ALTER TABLE training_group ADD COLUMN name_ct bytea, ADD COLUMN level_ct bytea;
ALTER TABLE facility ADD COLUMN name_ct bytea;
ALTER TABLE calendar_entry ADD COLUMN label_ct bytea;
ALTER TABLE person ADD COLUMN first_name_ct bytea, ADD COLUMN last_name_ct bytea, ADD COLUMN coach_function_ct bytea, ADD COLUMN js_number_ct bytea, ADD COLUMN js_number_bidx bytea;
ALTER TABLE attendance_group ADD COLUMN present_ct bytea, ADD COLUMN present_count integer NOT NULL DEFAULT 0 CHECK (present_count >= 0);
ALTER TABLE attendance_leader ADD COLUMN function_ct bytea;
ALTER TABLE js_course_function ADD COLUMN function_ct bytea;
ALTER TABLE js_course ADD COLUMN name_ct bytea, ADD COLUMN nds_number_ct bytea, ADD COLUMN place_ct bytea;
ALTER TABLE setting ADD COLUMN value_ct bytea;

-- Each column holds an envelope of its field's scope (club 1, people 2, js 3): a second wall against a ciphertext in the wrong scope.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('training', 'name_ct', 1), ('training_group', 'name_ct', 1), ('training_group', 'level_ct', 1), ('facility', 'name_ct', 1), ('calendar_entry', 'label_ct', 1),
    ('person', 'first_name_ct', 2), ('person', 'last_name_ct', 2), ('person', 'coach_function_ct', 2), ('attendance_group', 'present_ct', 2), ('attendance_leader', 'function_ct', 2), ('js_course_function', 'function_ct', 2),
    ('person', 'js_number_ct', 3), ('js_course', 'name_ct', 3), ('js_course', 'nds_number_ct', 3), ('js_course', 'place_ct', 3), ('setting', 'value_ct', 3)
  ) AS v(t, c, s) LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I IS NULL OR (octet_length(%I) >= 78 AND get_byte(%I, 0) = 1 AND get_byte(%I, 1) = %s))', f.t, f.t || '_' || f.c || '_scope', f.c, f.c, f.c, f.c, f.s);
  END LOOP;
END $$;
ALTER TABLE setting ADD CONSTRAINT setting_value_ct_key CHECK (value_ct IS NULL OR key = 'payRates');
-- The blind index (crypto spec §5.1) is 32 bytes and exists with its ciphertext only; it is unique per club and replaces the plaintext index of migration 022 at the contract release.
ALTER TABLE person ADD CONSTRAINT person_js_number_bidx_len CHECK ((js_number_ct IS NULL) = (js_number_bidx IS NULL) AND (js_number_bidx IS NULL OR octet_length(js_number_bidx) = 32));
CREATE UNIQUE INDEX person_club_js_number_bidx ON person (club_id, js_number_bidx) WHERE js_number_bidx IS NOT NULL;

-- What is present is still read from `attendance` until the contract release; the count is structure (threat model §7) and stays in step with it.
UPDATE attendance_group g SET present_count = (SELECT count(*) FROM attendance a WHERE a.club_id = g.club_id AND a.date = g.date AND a.group_id = g.group_id AND a.session_id IS NOT DISTINCT FROM g.session_id);

CREATE FUNCTION attendance_present_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT x.date, x.group_id, x.session_id FROM (
    SELECT OLD.date, OLD.group_id, OLD.session_id WHERE TG_OP <> 'INSERT'
    UNION SELECT NEW.date, NEW.group_id, NEW.session_id WHERE TG_OP <> 'DELETE') x LOOP
    UPDATE attendance_group g SET present_ct = NULL, present_count = (SELECT count(*) FROM attendance a WHERE a.date = r.date AND a.group_id = r.group_id AND a.session_id IS NOT DISTINCT FROM r.session_id)
     WHERE g.date = r.date AND g.group_id = r.group_id AND g.session_id IS NOT DISTINCT FROM r.session_id;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER attendance_present_changed AFTER INSERT OR UPDATE OR DELETE ON attendance FOR EACH ROW EXECUTE FUNCTION attendance_present_changed();

CREATE TRIGGER training_seal BEFORE UPDATE ON training FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('name', 'name_ct');
CREATE TRIGGER training_group_seal BEFORE UPDATE ON training_group FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('name', 'name_ct', 'level', 'level_ct');
CREATE TRIGGER facility_seal BEFORE UPDATE ON facility FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('name', 'name_ct');
CREATE TRIGGER calendar_entry_seal BEFORE UPDATE ON calendar_entry FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('label', 'label_ct');
-- Named to run after `person_split_name` (triggers of one kind fire in name order), which sets first and last name from a v1 `name`.
CREATE TRIGGER person_split_name_seal BEFORE UPDATE ON person FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('first_name', 'first_name_ct', 'last_name', 'last_name_ct', 'coach_function', 'coach_function_ct', 'js_number', 'js_number_ct', 'js_number', 'js_number_bidx');
CREATE TRIGGER attendance_leader_seal BEFORE UPDATE ON attendance_leader FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('function', 'function_ct');
CREATE TRIGGER js_course_function_seal BEFORE UPDATE ON js_course_function FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('function', 'function_ct');
CREATE TRIGGER js_course_seal BEFORE UPDATE ON js_course FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('name', 'name_ct', 'nds_number', 'nds_number_ct', 'place', 'place_ct');
CREATE TRIGGER setting_seal BEFORE UPDATE ON setting FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('value', 'value_ct');

COMMENT ON COLUMN training.name_ct IS 'class: club_words';
COMMENT ON COLUMN training_group.name_ct IS 'class: club_words';
COMMENT ON COLUMN training_group.level_ct IS 'class: club_words';
COMMENT ON COLUMN facility.name_ct IS 'class: club_words';
COMMENT ON COLUMN calendar_entry.label_ct IS 'class: club_words';
COMMENT ON COLUMN person.first_name_ct IS 'class: personal';
COMMENT ON COLUMN person.last_name_ct IS 'class: personal';
COMMENT ON COLUMN attendance_group.present_ct IS 'class: personal';
COMMENT ON COLUMN person.coach_function_ct IS 'class: personal';
COMMENT ON COLUMN attendance_leader.function_ct IS 'class: personal';
COMMENT ON COLUMN js_course_function.function_ct IS 'class: personal';
COMMENT ON COLUMN person.js_number_ct IS 'class: js';
COMMENT ON COLUMN js_course.name_ct IS 'class: js';
COMMENT ON COLUMN js_course.nds_number_ct IS 'class: js';
COMMENT ON COLUMN js_course.place_ct IS 'class: js';
COMMENT ON COLUMN setting.value_ct IS 'class: js';
COMMENT ON COLUMN person.js_number_bidx IS 'class: structure';
COMMENT ON COLUMN attendance_group.present_count IS 'class: structure';
COMMENT ON COLUMN attendance_group.id IS 'class: structure';
COMMENT ON COLUMN attendance_leader.id IS 'class: structure';
COMMENT ON COLUMN js_course_function.id IS 'class: structure';
COMMENT ON COLUMN setting.id IS 'class: structure';

-- Who led and who drove stay plaintext by member id, like the slot they held (docs/adr/0020-encryption-schema.md «Reclassified»); the plaintext of the sealed function stays until the contract release.
COMMENT ON COLUMN js_course_function.person_id IS 'class: structure';
COMMENT ON COLUMN attendance_leader.person_id IS 'class: structure';
COMMENT ON COLUMN attendance_driver.person_id IS 'class: structure';

-- A group row the previous image inserts after its attendance rows gets the right count (the AFTER trigger above only follows later changes).
CREATE FUNCTION attendance_group_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.present_count := (SELECT count(*) FROM attendance a WHERE a.club_id = NEW.club_id AND a.date = NEW.date AND a.group_id = NEW.group_id AND a.session_id IS NOT DISTINCT FROM NEW.session_id);
  RETURN NEW;
END $$;
CREATE TRIGGER attendance_group_count BEFORE INSERT ON attendance_group FOR EACH ROW EXECUTE FUNCTION attendance_group_count();
