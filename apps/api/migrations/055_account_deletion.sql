-- Deleting one's own account (ADR 0027).
ALTER TABLE club ADD COLUMN delete_after timestamptz;
COMMENT ON COLUMN club.delete_after IS 'class: meta';

-- The platform log names accounts by address: a deleted account's address is replaced, whatever path deletes it.
-- BEFORE, because the foreign key sets account_id to null. The owner runs it: getu_app cannot UPDATE platform_audit.
-- search_path is pinned so the SECURITY DEFINER body cannot be redirected to another table.
CREATE FUNCTION platform_audit_forget() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  UPDATE platform_audit SET actor = CASE WHEN account_id = OLD.id THEN 'Gelöschtes Konto' ELSE actor END,
    text = CASE WHEN OLD.email IS NULL THEN text ELSE replace(text, ' ' || OLD.email || ' ', ' Gelöschtes Konto ') END
  WHERE account_id = OLD.id OR strpos(text, ' ' || OLD.email || ' ') > 0;
  RETURN OLD;
END $$;
ALTER FUNCTION platform_audit_forget() SET search_path FROM CURRENT;
REVOKE ALL ON FUNCTION platform_audit_forget() FROM PUBLIC;
CREATE TRIGGER account_forget BEFORE DELETE ON account FOR EACH ROW EXECUTE FUNCTION platform_audit_forget();
