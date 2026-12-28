-- A link that a club admin has seen proves no mailbox, and is dead for an account that is not only that club's.
ALTER TABLE invite ADD COLUMN by_club boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN invite.by_club IS 'class: meta';
-- Who made an open link is not recorded, so each counts as a club's: the safe side.
UPDATE invite SET by_club = true WHERE used_at IS NULL AND purpose <> 'verify_email';
