-- The owner stamps closed_at, because getu_app cannot UPDATE privacy_acceptance.
-- search_path is pinned so the SECURITY DEFINER body cannot be redirected to another table.
ALTER TABLE privacy_acceptance ADD COLUMN closed_at timestamptz;
-- Rows of accounts closed before this migration count their 3 years from the migration.
UPDATE privacy_acceptance p SET closed_at = now() WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.id = p.account_id);

CREATE FUNCTION privacy_acceptance_close() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE privacy_acceptance SET closed_at = now() WHERE account_id = OLD.id;
  RETURN OLD;
END $$;
ALTER FUNCTION privacy_acceptance_close() SET search_path FROM CURRENT;
REVOKE ALL ON FUNCTION privacy_acceptance_close() FROM PUBLIC;
CREATE TRIGGER account_closed AFTER DELETE ON account FOR EACH ROW EXECUTE FUNCTION privacy_acceptance_close();
COMMENT ON COLUMN privacy_acceptance.closed_at IS 'class: meta';
