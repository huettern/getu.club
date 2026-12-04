-- Schulstufenbarren (SSB) becomes a discipline right after Boden; halls start with none. An empty database gets its disciplines from the seed.
UPDATE discipline SET pos = pos + 1 WHERE pos > (SELECT pos FROM discipline WHERE code = 'Bo') AND NOT EXISTS (SELECT 1 FROM discipline WHERE code = 'SSB');
INSERT INTO discipline (code, name, pos) SELECT 'SSB', 'Schulstufenbarren', pos + 1 FROM discipline WHERE code = 'Bo' ON CONFLICT (code) DO NOTHING;
UPDATE hall SET resources = jsonb_build_object('SSB', 0) || resources;
ALTER TABLE hall ALTER COLUMN resources SET DEFAULT '{"Ba":1,"Re":1,"Bo":1,"SSB":0,"SR":1,"Sp":1}';
