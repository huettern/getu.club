-- inviteDays and webmasterEmail are platform settings now (one value for every club, changed by the platform admin).
-- The first club's values are copied; the club rows stay but are no longer read.
INSERT INTO platform_setting (key, value) SELECT key, value FROM setting WHERE key IN ('inviteDays', 'webmasterEmail') ORDER BY club_id ON CONFLICT (key) DO NOTHING;
