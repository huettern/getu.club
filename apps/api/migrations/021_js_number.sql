-- J+S person number for the NDS attendance export; digits only, checked by the API (not unique: a duplicate is a warning on export).
ALTER TABLE person ADD COLUMN js_number text;
