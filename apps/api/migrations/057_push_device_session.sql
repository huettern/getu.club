-- A push token ends with the login that registered it. NULL (rows from before, and the old server still running): kept until the app registers again.
ALTER TABLE push_device ADD COLUMN session_hash text REFERENCES login_session ON DELETE CASCADE;
COMMENT ON COLUMN push_device.session_hash IS 'class: meta';
CREATE INDEX push_device_session ON push_device (session_hash);
