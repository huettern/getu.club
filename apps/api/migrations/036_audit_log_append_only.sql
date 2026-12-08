-- The logs are append-only for the API's connection (threat model T20); club deletion and the schema owner are not bound by this.
DO $$
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE ON %I.audit_log, %I.attendance_log FROM getu_app', current_schema(), current_schema());
END $$;
