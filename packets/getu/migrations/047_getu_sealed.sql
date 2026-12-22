-- Sealed columns of the GeTu packet tables (ADR 0020 decisions 4 and 5, pull request 7); `sealed_epoch` and `seal_null_on_change` come from migration 046. It only adds.
SELECT set_config('row_security', 'off', true);

ALTER TABLE packet_getu_element_hint ADD COLUMN body_ct bytea;
ALTER TABLE packet_getu_element_list ADD COLUMN name_ct bytea, ADD COLUMN assignees_ct bytea;
-- The item gets an id for the `ad`; unique on the id alone, so a client-chosen id that any club uses clashes (409 `id_taken`).
ALTER TABLE packet_getu_element_list_item ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, ADD COLUMN note_ct bytea;

ALTER TABLE packet_getu_element_hint ADD CONSTRAINT packet_getu_element_hint_body_ct_scope CHECK (body_ct IS NULL OR (octet_length(body_ct) >= 78 AND get_byte(body_ct, 0) = 1 AND get_byte(body_ct, 1) = 1));
ALTER TABLE packet_getu_element_list ADD CONSTRAINT packet_getu_element_list_name_ct_scope CHECK (name_ct IS NULL OR (octet_length(name_ct) >= 78 AND get_byte(name_ct, 0) = 1 AND get_byte(name_ct, 1) = 1));
ALTER TABLE packet_getu_element_list ADD CONSTRAINT packet_getu_element_list_assignees_ct_scope CHECK (assignees_ct IS NULL OR (octet_length(assignees_ct) >= 78 AND get_byte(assignees_ct, 0) = 1 AND get_byte(assignees_ct, 1) = 2));
ALTER TABLE packet_getu_element_list_item ADD CONSTRAINT packet_getu_element_list_item_note_ct_scope CHECK (note_ct IS NULL OR (octet_length(note_ct) >= 78 AND get_byte(note_ct, 0) = 1 AND get_byte(note_ct, 1) = 1));

CREATE TRIGGER packet_getu_element_hint_seal BEFORE UPDATE ON packet_getu_element_hint FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('body', 'body_ct');
CREATE TRIGGER packet_getu_element_list_seal BEFORE UPDATE ON packet_getu_element_list FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('name', 'name_ct');
CREATE TRIGGER packet_getu_element_list_item_seal BEFORE UPDATE ON packet_getu_element_list_item FOR EACH ROW EXECUTE FUNCTION seal_null_on_change('note', 'note_ct');

-- The assignees are rows of their own table, read until the contract release: a change of them nulls the sealed copy, and the write that sends a new one stores it after the rows.
CREATE FUNCTION packet_getu_assignees_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE packet_getu_element_list SET assignees_ct = NULL WHERE id IN (COALESCE(NEW.list_id, OLD.list_id), COALESCE(OLD.list_id, NEW.list_id));
  RETURN NULL;
END $$;
CREATE TRIGGER packet_getu_assignees_changed AFTER INSERT OR UPDATE OR DELETE ON packet_getu_element_list_assignee FOR EACH ROW EXECUTE FUNCTION packet_getu_assignees_changed();

COMMENT ON COLUMN packet_getu_element_hint.body_ct IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_list.name_ct IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_list_item.note_ct IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_list.assignees_ct IS 'class: personal';
COMMENT ON COLUMN packet_getu_element_list_item.id IS 'class: structure';

-- The licensed catalogue is served to every club alike and is no club's words (ADR 0020 decision 4).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT c.table_name, c.column_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.table_name IN ('packet_getu_element', 'packet_getu_element_abbreviation', 'packet_getu_element_pictogram')
      AND col_description(format('%I.%I', c.table_schema, c.table_name)::regclass, c.ordinal_position) = 'class: club_words' LOOP
    EXECUTE format('COMMENT ON COLUMN %I.%I IS %L', r.table_name, r.column_name, 'class: structure');
  END LOOP;
END $$;
