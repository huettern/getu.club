-- Group membership moves out of person into participation (ADR 0014 decision 6, ADR 0001 decision 2), and the role gymnast becomes participant.
-- The v1 wire keeps gymnast and one groupId through the route code; a participant has at most one group while v1 is served (API rule).

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

CREATE TABLE participation (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  person_id uuid NOT NULL,
  group_id uuid NOT NULL,
  PRIMARY KEY (club_id, person_id, group_id),
  FOREIGN KEY (club_id, person_id) REFERENCES person (club_id, id) ON DELETE CASCADE,
  FOREIGN KEY (club_id, group_id) REFERENCES training_group (club_id, id) ON DELETE CASCADE
);
-- One group per participant while v1 is served (a second row would break v1's single groupId); dropped in the v1 contract step.
CREATE UNIQUE INDEX participation_one_group ON participation (club_id, person_id);
CREATE INDEX participation_group ON participation (club_id, group_id);

-- Every group id is copied, whatever the person's roles and archive flag.
INSERT INTO participation (club_id, person_id, group_id) SELECT club_id, id, gymnast_group_id FROM person WHERE gymnast_group_id IS NOT NULL;

ALTER TABLE participation ENABLE ROW LEVEL SECURITY;
ALTER TABLE participation FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON participation USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON participation TO getu_app;

COMMENT ON COLUMN participation.club_id IS 'class: structure';
COMMENT ON COLUMN participation.person_id IS 'class: structure';
COMMENT ON COLUMN participation.group_id IS 'class: structure';

ALTER TABLE person DROP COLUMN gymnast_group_id;
ALTER TABLE person RENAME COLUMN gymnast_archived TO participant_archived;
COMMENT ON COLUMN person.participant_archived IS 'class: structure';

UPDATE person SET roles = array_replace(roles, 'gymnast', 'participant') WHERE 'gymnast' = ANY(roles);
