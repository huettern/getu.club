-- Coach pay: rate changes are logged in the area `pay`.
ALTER TABLE audit_log DROP CONSTRAINT audit_log_area_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_area_check CHECK (area IN ('plan', 'calendar', 'people', 'system', 'auth', 'mail', 'elements', 'settings', 'pay'));
