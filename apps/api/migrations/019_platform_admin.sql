-- Per-club status and features, and the platform's own change log.
-- Existing clubs stay active and keep all four features (the column defaults backfill them).
ALTER TABLE club
  ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  ADD COLUMN status_reason text,
  ADD COLUMN status_changed_at timestamptz,
  ADD COLUMN features text[] NOT NULL DEFAULT '{trainingsplan,attendance,elements,lists}',
  ADD CONSTRAINT club_features_valid CHECK (
    features <@ ARRAY['trainingsplan', 'attendance', 'elements', 'lists']::text[]
    AND ('attendance' <> ALL (features) OR 'trainingsplan' = ANY (features))
    AND ('lists' <> ALL (features) OR 'elements' = ANY (features))
  );

-- Global (no club_id, no RLS): written by platform admins only; the API role may add and read, never change or delete.
CREATE TABLE platform_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  account_id uuid REFERENCES account ON DELETE SET NULL,
  actor text NOT NULL,
  target_club_id uuid REFERENCES club ON DELETE SET NULL, -- not club_id: that name marks the isolated club tables
  area text NOT NULL CHECK (area IN ('clubs', 'members', 'features', 'admins', 'system', 'backup')),
  action text NOT NULL,
  text text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX platform_audit_club ON platform_audit (target_club_id);
REVOKE UPDATE, DELETE ON platform_audit FROM getu_app;
