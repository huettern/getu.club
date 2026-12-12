-- First and last name next to the display name (ADR 0016 decision 3). person.name stays and from now on holds the derived display name.

-- An owner without BYPASSRLS would read zero rows through FORCE ROW LEVEL SECURITY, so a filtered read must raise instead.
SELECT set_config('row_security', 'off', true);

-- The defaults stay until the contract step, so the previous tag can still create people (the row trigger below fills the parts).
ALTER TABLE person ADD COLUMN first_name text NOT NULL DEFAULT '';
ALTER TABLE person ADD COLUMN last_name text NOT NULL DEFAULT '';
COMMENT ON COLUMN person.first_name IS 'class: personal';
COMMENT ON COLUMN person.last_name IS 'class: personal';

-- Backfill: trim, split on any run of whitespace; the first word is the first name, the rest the last name.
DO $$
DECLARE multi int; single int;
BEGIN
  UPDATE person SET first_name = split_part(t.s, ' ', 1), last_name = substr(t.s, length(split_part(t.s, ' ', 1)) + 2)
    FROM (SELECT id, regexp_replace(regexp_replace(name, '^[\s ]+|[\s ]+$', '', 'g'), '[\s ]+', ' ', 'g') AS s FROM person) t
    WHERE person.id = t.id;
  SELECT count(*) FILTER (WHERE last_name <> ''), count(*) FILTER (WHERE last_name = '') INTO multi, single FROM person;
  RAISE NOTICE 'person names split: % with a last name, % single-word', multi, single;
END $$;

-- shortcut: every statement that writes a name recomputes the whole club (quadratic per first-name group, a few hundred people at most); upgrade to a per-first-name recompute when a club passes a few thousand people.
-- The shown prefix is cut from the NFKC form, so that it has the length the comparison used (NFKC can change lengths).
-- Rewrites the display names of one club. SECURITY INVOKER with an explicit club filter: it cannot touch another club, whatever role runs it.
-- The flag tells the triggers below that this update writes display names only, so a direct call is as safe as the statement trigger's.
CREATE FUNCTION person_display_names(club uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF club IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('person_names:' || club));
  PERFORM set_config('getu.names_sync', 'on', true);
  UPDATE person p SET name = d.n
    FROM (
      SELECT k.id, CASE
        WHEN o.cnt = 0 OR k.l = '' THEN k.first_name -- a first name nobody shares; an empty last name shows the first name alone
        WHEN o.m + 1 >= length(k.l) THEN k.first_name || ' ' || k.l -- the prefix reaches the whole last name: no dot (identical full names land here too)
        ELSE k.first_name || ' ' || left(k.l, o.m + 1) || '.' END AS n
      FROM (SELECT id, first_name, normalize(btrim(last_name), NFKC) AS l, lower(normalize(btrim(first_name), NFKC)) AS fk FROM person WHERE club_id = club) k
      CROSS JOIN LATERAL (
        SELECT count(*) AS cnt, coalesce(max(x.lcp), 0) AS m
        FROM (SELECT id, normalize(btrim(last_name), NFKC) AS l FROM person WHERE club_id = club AND id <> k.id AND lower(normalize(btrim(first_name), NFKC)) = k.fk) o2
        CROSS JOIN LATERAL (SELECT coalesce(max(i), 0) AS lcp FROM generate_series(1, least(length(k.l), length(o2.l))) i WHERE lower(left(k.l, i)) = lower(left(o2.l, i))) x
      ) o
    ) d
    WHERE p.club_id = club AND p.id = d.id AND p.name IS DISTINCT FROM d.n;
  PERFORM set_config('getu.names_sync', 'off', true);
END $$;

-- One run per club, with the club set the way the app sets it.
DO $$
DECLARE c uuid; prev text := coalesce(current_setting('app.club_id', true), '');
BEGIN
  FOR c IN SELECT id FROM club LOOP
    PERFORM set_config('app.club_id', c::text, true);
    PERFORM person_display_names(c);
  END LOOP;
  PERFORM set_config('app.club_id', prev, true);
END $$;

-- Created last: the backfill and the first run above cannot fire them, whatever the flag does.
-- Splits a name written without parts: an insert of the previous tag (first_name left ''), or a rename that changed only name. The display-name update (flag on) passes unchanged, never NULL.
CREATE FUNCTION person_split_name() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  IF current_setting('getu.names_sync', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.first_name = '' OR (TG_OP = 'UPDATE' AND NEW.name IS DISTINCT FROM OLD.name AND NEW.first_name = OLD.first_name AND NEW.last_name = OLD.last_name) THEN
    s := regexp_replace(regexp_replace(NEW.name, '^[\s ]+|[\s ]+$', '', 'g'), '[\s ]+', ' ', 'g');
    NEW.first_name := split_part(s, ' ', 1);
    NEW.last_name := substr(s, length(NEW.first_name) + 2);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER person_split_name BEFORE INSERT OR UPDATE OF name ON person FOR EACH ROW EXECUTE FUNCTION person_split_name();

-- Takes the club's lock before the statement locks any row, so two writers of one club queue here and cannot deadlock on rows the other's recompute needs.
CREATE FUNCTION person_names_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE club uuid := nullif(current_setting('app.club_id', true), '')::uuid;
BEGIN
  IF club IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext('person_names:' || club)); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER person_names_lock BEFORE INSERT OR DELETE OR UPDATE OF name, first_name, last_name ON person FOR EACH STATEMENT EXECUTE FUNCTION person_names_lock();

CREATE FUNCTION person_names_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('getu.names_sync', true) IS DISTINCT FROM 'on' THEN PERFORM person_display_names(nullif(current_setting('app.club_id', true), '')::uuid); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER person_names_sync AFTER INSERT OR DELETE OR UPDATE OF name, first_name, last_name ON person FOR EACH STATEMENT EXECUTE FUNCTION person_names_sync();
