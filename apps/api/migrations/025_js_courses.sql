-- J+S courses: a name, the NDS course number, a period and the groups it covers. Archived, never deleted.
CREATE TABLE js_course (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  nds_number text,
  date_from date NOT NULL,
  date_to date NOT NULL CHECK (date_to >= date_from),
  archived boolean NOT NULL DEFAULT false,
  PRIMARY KEY (id),
  UNIQUE (club_id, id)
);
CREATE TABLE js_course_group (
  club_id uuid NOT NULL DEFAULT nullif(current_setting('app.club_id', true), '')::uuid REFERENCES club,
  course_id uuid NOT NULL,
  group_id uuid NOT NULL,
  PRIMARY KEY (course_id, group_id),
  FOREIGN KEY (club_id, course_id) REFERENCES js_course (club_id, id),
  FOREIGN KEY (club_id, group_id) REFERENCES training_group (club_id, id)
);
CREATE INDEX js_course_club ON js_course (club_id);
CREATE INDEX js_course_group_club ON js_course_group (club_id);
ALTER TABLE js_course ENABLE ROW LEVEL SECURITY;
ALTER TABLE js_course FORCE ROW LEVEL SECURITY;
ALTER TABLE js_course_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE js_course_group FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON js_course USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
CREATE POLICY club_isolation ON js_course_group USING (club_id = nullif(current_setting('app.club_id', true), '')::uuid) WITH CHECK (club_id = nullif(current_setting('app.club_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON js_course, js_course_group TO getu_app;
