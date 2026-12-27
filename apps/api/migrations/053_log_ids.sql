-- The logs hold ids, codes and counts, and clients build the sentences (ADR 0012). The old rows cannot be converted: their texts, names and amounts are what must go.
-- An owner without BYPASSRLS would see zero rows through FORCE ROW LEVEL SECURITY, so a filtered statement must raise instead.
SELECT set_config('row_security', 'off', true);

DELETE FROM audit_log;
DELETE FROM attendance_log;

-- The server stops writing the text columns; the contract release drops them.
ALTER TABLE audit_log ALTER COLUMN actor SET DEFAULT '', ALTER COLUMN text SET DEFAULT '';
ALTER TABLE attendance_log ALTER COLUMN text SET DEFAULT '';
COMMENT ON COLUMN audit_log.actor IS 'class: structure';
COMMENT ON COLUMN audit_log.text IS 'class: structure';
COMMENT ON COLUMN audit_log.detail IS 'class: structure';
COMMENT ON COLUMN attendance_log.text IS 'class: structure';
COMMENT ON COLUMN attendance_log.detail IS 'class: structure';

-- The platform log stays, without person names: an account is named by its address. Rows of the command line and the system have no account and keep their actor.
UPDATE platform_audit p SET actor = COALESCE(
  (SELECT COALESCE(a.email, a.username) FROM account a WHERE a.id = p.account_id),
  CASE WHEN p.account_id IS NULL AND (p.actor LIKE 'Plattform%' OR p.actor = 'System') THEN p.actor ELSE 'Gelöschtes Konto' END);
UPDATE platform_audit SET text = CASE action WHEN 'member.add' THEN 'Mitglied hinzugefügt' WHEN 'member.update' THEN 'Mitglied geändert' ELSE 'Mitglied entfernt' END
  WHERE action IN ('member.add', 'member.update', 'member.remove');
UPDATE platform_audit SET text = regexp_replace(text, ', erster Admin: .*$', '') WHERE action = 'club.create';
