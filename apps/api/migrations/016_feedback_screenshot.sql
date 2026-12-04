ALTER TABLE feedback
  ADD COLUMN screenshot bytea,
  ADD COLUMN screenshot_type text,
  ADD CONSTRAINT feedback_screenshot_chk CHECK (
    (screenshot IS NULL AND screenshot_type IS NULL)
    OR (screenshot IS NOT NULL AND screenshot_type IN ('image/jpeg', 'image/png')));
