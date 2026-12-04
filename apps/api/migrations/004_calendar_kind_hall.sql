ALTER TABLE calendar_entry
  ADD COLUMN kind text NOT NULL DEFAULT 'event' CHECK (kind IN ('school_holidays', 'public_holiday', 'hall_closed', 'competition', 'event')),
  ADD COLUMN hall_id uuid REFERENCES hall,
  ADD CONSTRAINT calendar_entry_one_scope CHECK (training_id IS NULL OR hall_id IS NULL);
