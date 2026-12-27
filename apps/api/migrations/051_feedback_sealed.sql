-- Feedback sealed to the platform's feedback sealing key (ADR 0024 decision 5, crypto spec §9). It adds columns and relaxes two constraints, so a previous tag runs on it: that tag reads a sealed text as null and stores plaintext, which the next start seals.
ALTER TABLE feedback
  ADD COLUMN text_sealed bytea,
  ADD COLUMN screenshot_sealed bytea,
  ALTER COLUMN text DROP NOT NULL,
  ADD CONSTRAINT feedback_text_chk CHECK (text IS NOT NULL OR text_sealed IS NOT NULL),
  -- the type stays in plaintext beside a sealed screenshot
  DROP CONSTRAINT feedback_screenshot_chk,
  ADD CONSTRAINT feedback_screenshot_chk CHECK (
    (screenshot IS NULL AND screenshot_sealed IS NULL AND screenshot_type IS NULL)
    OR ((screenshot IS NOT NULL OR screenshot_sealed IS NOT NULL) AND screenshot_type IS NOT NULL AND screenshot_type IN ('image/jpeg', 'image/png')));
COMMENT ON COLUMN feedback.text_sealed IS 'class: personal';
COMMENT ON COLUMN feedback.screenshot_sealed IS 'class: personal';
