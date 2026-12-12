-- «Nicht erfasst» (ADR 0016 decision 4): the training took place, who was present is not recorded. The previous release does not know the column.
SELECT set_config('row_security', 'off', true);

ALTER TABLE attendance_group ADD COLUMN skipped boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN attendance_group.skipped IS 'class: structure';

-- No CHECK: a save from the previous release writes `empty` and must win without failing.
CREATE FUNCTION attendance_group_empty_wins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.empty THEN NEW.skipped := false; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attendance_group_empty_wins BEFORE INSERT OR UPDATE ON attendance_group
  FOR EACH ROW EXECUTE FUNCTION attendance_group_empty_wins();
