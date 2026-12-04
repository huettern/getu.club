-- a gymnast is a person with role 'gymnast' and a group; archiving keeps past attendance
ALTER TABLE person
  ADD COLUMN gymnast_group_id uuid REFERENCES training_group(id),
  ADD COLUMN gymnast_archived boolean NOT NULL DEFAULT false;
