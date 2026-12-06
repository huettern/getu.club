-- The STV element catalogue becomes part of the GeTu packet (ADR 0014 decision 2): the eight element tables get the prefix packet_getu_,
-- and the stored apparatus codes become upper case (ADR 0001 decision 9). The v1 wire keeps its spelling through the route code.

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

ALTER TABLE element DROP CONSTRAINT IF EXISTS element_apparatus_check;
ALTER TABLE element_list DROP CONSTRAINT IF EXISTS element_list_apparatus_check;

DO $$
DECLARE
  t text;
  r record;
BEGIN
  FOR r IN
    SELECT 'element' AS tbl, club_id || '/' || id AS id, apparatus FROM element
    UNION ALL SELECT 'element_list', club_id || '/' || id, apparatus FROM element_list
  LOOP
    IF r.apparatus IS NOT NULL AND upper(r.apparatus) NOT IN ('BA', 'RE', 'BO', 'SSB', 'SR', 'SP') THEN
      RAISE EXCEPTION '% % has the apparatus "%", which is not a GeTu code', r.tbl, r.id, r.apparatus;
    END IF;
  END LOOP;
  UPDATE element SET apparatus = upper(apparatus);
  UPDATE element_list SET apparatus = upper(apparatus);

  -- Renaming a table leaves its constraints and indexes with the old names, so each gets the prefix too (policies are named per table and keep club_isolation).
  FOREACH t IN ARRAY ARRAY['element', 'element_abbreviation', 'element_hint', 'element_import', 'element_list', 'element_list_assignee', 'element_list_item', 'element_pictogram'] LOOP
    EXECUTE format('ALTER TABLE %I RENAME TO %I', t, 'packet_getu_' || t);
    FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = ('packet_getu_' || t)::regclass AND left(conname, length(t)) = t LOOP
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', 'packet_getu_' || t, r.conname, 'packet_getu_' || r.conname);
    END LOOP;
    FOR r IN SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'packet_getu_' || t AND left(indexname, length(t)) = t LOOP
      EXECUTE format('ALTER INDEX %I RENAME TO %I', r.indexname, 'packet_getu_' || r.indexname);
    END LOOP;
  END LOOP;
END $$;

ALTER TABLE packet_getu_element ADD CONSTRAINT packet_getu_element_apparatus_check CHECK (apparatus IN ('BA', 'RE', 'BO', 'SSB', 'SR', 'SP'));
ALTER TABLE packet_getu_element_list ADD CONSTRAINT packet_getu_element_list_apparatus_check CHECK (apparatus IN ('BA', 'RE', 'BO', 'SSB', 'SR', 'SP'));

-- The catalogue is licensed STV content kept per club in plaintext (data inventory); only the import record and ids are structure.
COMMENT ON COLUMN packet_getu_element.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element.id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element.title IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element.apparatus IS 'class: structure';
COMMENT ON COLUMN packet_getu_element.difficulty IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element.levels IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element.groups IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element.criteria IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element.pictogram IS 'class: structure';
COMMENT ON COLUMN packet_getu_element.withdrawn_at IS 'class: structure';
COMMENT ON COLUMN packet_getu_element.updated_at IS 'class: structure';

COMMENT ON COLUMN packet_getu_element_abbreviation.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_abbreviation.abbr IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_abbreviation.expansion IS 'class: club_words';

COMMENT ON COLUMN packet_getu_element_hint.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_hint.id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_hint.element_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_hint.author_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_hint.body IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_hint.created_at IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_hint.updated_at IS 'class: structure';

COMMENT ON COLUMN packet_getu_element_import.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_import.id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_import.created_at IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_import.person_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_import.file_sha256 IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_import.summary IS 'class: structure';

COMMENT ON COLUMN packet_getu_element_list.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.kind IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.name IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_list.apparatus IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.category IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.updated_at IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list.updated_by IS 'class: structure';

COMMENT ON COLUMN packet_getu_element_list_assignee.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_assignee.list_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_assignee.person_id IS 'class: personal';
COMMENT ON COLUMN packet_getu_element_list_assignee.group_id IS 'class: personal';

COMMENT ON COLUMN packet_getu_element_list_item.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_item.list_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_item.position IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_item.element_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_list_item.note IS 'class: club_words';

COMMENT ON COLUMN packet_getu_element_pictogram.club_id IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_pictogram.sha256 IS 'class: structure';
COMMENT ON COLUMN packet_getu_element_pictogram.png IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_pictogram.thumb IS 'class: club_words';
COMMENT ON COLUMN packet_getu_element_pictogram.bytes IS 'class: structure';
