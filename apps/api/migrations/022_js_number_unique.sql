-- A J+S number belongs to one person per club. Fails (and rolls back) if a club still holds a duplicate: fix those first (dev and test only; production does not have 021 yet).
DO $$
DECLARE
  d record;
BEGIN
  FOR d IN SELECT club_id, js_number, count(*) AS n FROM person WHERE js_number IS NOT NULL GROUP BY club_id, js_number HAVING count(*) > 1 LOOP
    RAISE EXCEPTION 'J+S number % is held by % people in one club: remove the duplicates before migrating', d.js_number, d.n;
  END LOOP;
END $$;
CREATE UNIQUE INDEX person_club_js_number ON person (club_id, js_number) WHERE js_number IS NOT NULL;
