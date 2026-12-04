-- Hall becomes an entity with resources; training times lose their validity range; trainings get a colour key.
CREATE TABLE hall (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  resources jsonb NOT NULL DEFAULT '{"Ba":1,"Re":1,"Bo":1,"Ri":1,"Sp":1}',
  archived boolean NOT NULL DEFAULT false
);

-- one hall per distinct text (trimmed, case-insensitive), one of every discipline
INSERT INTO hall (name)
  SELECT DISTINCT ON (lower(trim(h))) trim(h) FROM (SELECT hall AS h FROM training_time UNION ALL SELECT hall FROM session) x
  ORDER BY lower(trim(h)), trim(h);

ALTER TABLE training_time ADD COLUMN hall_id uuid REFERENCES hall;
UPDATE training_time SET hall_id = (SELECT id FROM hall WHERE lower(name) = lower(trim(training_time.hall)));
ALTER TABLE training_time ALTER COLUMN hall_id SET NOT NULL, DROP COLUMN hall, DROP COLUMN valid_from, DROP COLUMN valid_to; -- drops the validity CHECK too

ALTER TABLE session ADD COLUMN hall_id uuid REFERENCES hall;
UPDATE session SET hall_id = (SELECT id FROM hall WHERE lower(name) = lower(trim(session.hall)));
ALTER TABLE session ALTER COLUMN hall_id SET NOT NULL, DROP COLUMN hall;

ALTER TABLE training ADD COLUMN color text NOT NULL DEFAULT 'petrol' CHECK (color IN ('petrol', 'slate', 'plum'));
