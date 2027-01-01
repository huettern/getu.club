-- Subscribed calendars (ADR 0032): a link whose events become calendar entries. Additive: the server before it keeps working.
CREATE TABLE calendar_feed (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  name text NOT NULL,
  url text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('school_holidays', 'public_holiday', 'hall_closed', 'competition', 'event')),
  no_training boolean NOT NULL,
  review_new boolean NOT NULL,
  last_checked_at timestamptz,
  last_synced_at timestamptz,
  last_error text
);
CREATE UNIQUE INDEX calendar_feed_club_id ON calendar_feed (club_id, id);

-- The keys of deleted feed entries, which no sync brings back.
CREATE TABLE calendar_feed_skip (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  feed_id uuid NOT NULL,
  feed_key text NOT NULL,
  PRIMARY KEY (club_id, feed_id, feed_key),
  FOREIGN KEY (club_id, feed_id) REFERENCES calendar_feed (club_id, id) ON DELETE CASCADE
);

-- An entry without a feed was made by hand. The feed_ values are those of the last import: an entry that differs from them was changed here.
ALTER TABLE calendar_entry
  ADD COLUMN feed_id uuid,
  ADD COLUMN feed_key text,
  ADD COLUMN feed_label text,
  ADD COLUMN feed_from date,
  ADD COLUMN feed_to date,
  ADD COLUMN feed_gone boolean NOT NULL DEFAULT false,
  ADD COLUMN hidden boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT calendar_entry_feed_all CHECK (num_nonnulls(feed_id, feed_key, feed_label, feed_from, feed_to) IN (0, 5)),
  ADD CONSTRAINT calendar_entry_feed_only CHECK (feed_id IS NOT NULL OR NOT (hidden OR feed_gone)),
  ADD CONSTRAINT calendar_entry_club_id_feed_id_fkey FOREIGN KEY (club_id, feed_id) REFERENCES calendar_feed (club_id, id);
CREATE UNIQUE INDEX calendar_entry_feed_key ON calendar_entry (club_id, feed_id, feed_key);

ALTER TABLE calendar_feed ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_feed FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON calendar_feed USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_feed TO getu_app;
ALTER TABLE calendar_feed_skip ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_feed_skip FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON calendar_feed_skip USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_feed_skip TO getu_app;

COMMENT ON COLUMN calendar_feed.id IS 'class: structure';
COMMENT ON COLUMN calendar_feed.club_id IS 'class: structure';
COMMENT ON COLUMN calendar_feed.name IS 'class: meta';
COMMENT ON COLUMN calendar_feed.url IS 'class: meta';
COMMENT ON COLUMN calendar_feed.kind IS 'class: structure';
COMMENT ON COLUMN calendar_feed.no_training IS 'class: structure';
COMMENT ON COLUMN calendar_feed.review_new IS 'class: structure';
COMMENT ON COLUMN calendar_feed.last_checked_at IS 'class: meta';
COMMENT ON COLUMN calendar_feed.last_synced_at IS 'class: meta';
COMMENT ON COLUMN calendar_feed.last_error IS 'class: meta';
COMMENT ON COLUMN calendar_feed_skip.club_id IS 'class: structure';
COMMENT ON COLUMN calendar_feed_skip.feed_id IS 'class: structure';
COMMENT ON COLUMN calendar_feed_skip.feed_key IS 'class: structure';
COMMENT ON COLUMN calendar_entry.feed_id IS 'class: structure';
COMMENT ON COLUMN calendar_entry.feed_key IS 'class: structure';
COMMENT ON COLUMN calendar_entry.feed_label IS 'class: club_words';
COMMENT ON COLUMN calendar_entry.feed_from IS 'class: structure';
COMMENT ON COLUMN calendar_entry.feed_to IS 'class: structure';
COMMENT ON COLUMN calendar_entry.feed_gone IS 'class: structure';
COMMENT ON COLUMN calendar_entry.hidden IS 'class: structure';
