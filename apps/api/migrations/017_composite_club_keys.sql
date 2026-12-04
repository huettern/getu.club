-- A row cannot reference another club's row. Every single-column foreign key between two club tables becomes (club_id, column),
-- with a unique (club_id, id) on the target. Expand (unique index, composite key; adding it checks every existing row and fails if one
-- references another club) -> constrain (drop the old key). Rollback = restore the backup taken before this migration.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT c.conname, c.conrelid::regclass::text AS tbl, r.relname AS tname, c.confrelid::regclass::text AS ref, rr.relname AS rname,
           a.attname AS col, ra.attname AS refcol, c.confdeltype AS del
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid AND r.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
    JOIN pg_class rr ON rr.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'club_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'club_id' AND NOT x.attisdropped)
      AND rr.relname NOT IN ('club', 'account')
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %s (club_id, %I)', f.rname || '_club_' || f.refcol, f.ref, f.refcol);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (club_id, %I) REFERENCES %s (club_id, %I) %s',
      f.tbl, f.tname || '_' || f.col || '_club_fkey', f.col, f.ref, f.refcol,
      CASE f.del WHEN 'c' THEN 'ON DELETE CASCADE' WHEN 'n' THEN format('ON DELETE SET NULL (%I)', f.col) WHEN 'r' THEN 'ON DELETE RESTRICT' ELSE '' END);
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', f.tbl, f.conname);
  END LOOP;
END $$;
