-- Morning notice for groups without a coach: setting (default on, 07:00) and the day it was last sent.
ALTER TABLE person_pref
  ADD COLUMN notify_open_slots boolean NOT NULL DEFAULT true,
  ADD COLUMN notify_open_hour smallint NOT NULL DEFAULT 7 CHECK (notify_open_hour BETWEEN 0 AND 23),
  ADD COLUMN open_sent_on date;
