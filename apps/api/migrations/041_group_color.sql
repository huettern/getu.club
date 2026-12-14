-- Colour per group (ADR 0017): a key or a free colour. Nullable without default: existing groups, and groups the previous release creates, have none.
-- The value ends up in style attributes, so the CHECK admits nothing but this pattern.
ALTER TABLE training_group ADD COLUMN color text CHECK (color ~ '^(violet|olive|stone|wood|#[0-9a-f]{6})$');
COMMENT ON COLUMN training_group.color IS 'class: structure';
