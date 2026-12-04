-- privacyUrl is a platform setting now (shown on the public login page). The club's old login-page texts
-- (loginNotice, loginContact) are no longer read but kept, so no entered text is lost.
INSERT INTO platform_setting (key, value) SELECT key, value FROM setting WHERE key = 'privacyUrl' LIMIT 1 ON CONFLICT (key) DO NOTHING;
DELETE FROM setting WHERE key = 'privacyUrl';
