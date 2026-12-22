-- A session may act with a lower role than the person holds (ADR 0022). Nullable without default: existing sessions and sessions of the previous release act with their held roles.
ALTER TABLE login_session ADD COLUMN acting_role text CHECK (acting_role IN ('coach', 'head_coach'));
COMMENT ON COLUMN login_session.acting_role IS 'class: meta';
