-- Requests per day, prefix, route pattern and client build (ADR 0014 decision 3), to decide when v1 can be retired. No person, club, session or address is stored, so there is no row-level security.
CREATE TABLE request_count_day (
  day date NOT NULL,
  prefix text NOT NULL,
  route text NOT NULL,
  client text NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (day, prefix, route, client)
);

-- The API's connection only upserts: it reads the count to add one, and never deletes.
REVOKE ALL ON request_count_day FROM getu_app;
GRANT SELECT, INSERT, UPDATE ON request_count_day TO getu_app;

COMMENT ON COLUMN request_count_day.day IS 'class: meta';
COMMENT ON COLUMN request_count_day.prefix IS 'class: meta';
COMMENT ON COLUMN request_count_day.route IS 'class: meta';
COMMENT ON COLUMN request_count_day.client IS 'class: meta';
COMMENT ON COLUMN request_count_day.count IS 'class: meta';
