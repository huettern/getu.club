-- A session may act as another person of the club for 12 hours (ADR 0025). No foreign key: the table is global, `person` belongs to a club.
ALTER TABLE login_session ADD COLUMN acting_person_id uuid, ADD COLUMN acting_until timestamptz;
ALTER TABLE login_session DROP CONSTRAINT login_session_acting_role_check;
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_role_check CHECK (acting_role IN ('coach', 'head_coach', 'js_coach'));
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_one CHECK (acting_role IS NULL OR acting_person_id IS NULL);
ALTER TABLE login_session ADD CONSTRAINT login_session_acting_until CHECK ((acting_person_id IS NULL) = (acting_until IS NULL));
COMMENT ON COLUMN login_session.acting_person_id IS 'class: meta';
COMMENT ON COLUMN login_session.acting_until IS 'class: meta';
