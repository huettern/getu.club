-- Schaukelringe: discipline and apparatus code Ri becomes SR. Every statement is a no-op once nothing is left to rename.
UPDATE discipline SET code = 'SR' WHERE code = 'Ri';
UPDATE training_group SET rotation = array_replace(rotation, 'Ri', 'SR') WHERE 'Ri' = ANY(rotation);
UPDATE group_session SET disciplines = array_replace(disciplines, 'Ri', 'SR') WHERE 'Ri' = ANY(disciplines);
UPDATE hall SET resources = (resources - 'Ri') || jsonb_build_object('SR', resources -> 'Ri') WHERE resources ? 'Ri';
ALTER TABLE hall ALTER COLUMN resources SET DEFAULT '{"Ba":1,"Re":1,"Bo":1,"SR":1,"Sp":1}';

ALTER TABLE element DROP CONSTRAINT IF EXISTS element_apparatus_check;
ALTER TABLE element_list DROP CONSTRAINT IF EXISTS element_list_apparatus_check;
UPDATE element SET apparatus = 'SR' WHERE apparatus = 'Ri';
UPDATE element_list SET apparatus = 'SR' WHERE apparatus = 'Ri';
ALTER TABLE element ADD CONSTRAINT element_apparatus_check CHECK (apparatus IN ('Bo', 'Re', 'Ba', 'SSB', 'SR', 'Sp'));
ALTER TABLE element_list ADD CONSTRAINT element_list_apparatus_check CHECK (apparatus IN ('Bo', 'Re', 'Ba', 'SSB', 'SR', 'Sp'));
