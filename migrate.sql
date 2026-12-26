ALTER TABLE businesses ADD COLUMN IF NOT EXISTS email text UNIQUE, ADD COLUMN IF NOT EXISTS password text;
CREATE TABLE IF NOT EXISTS settings(k text PRIMARY KEY, v text NOT NULL);
INSERT INTO settings VALUES('secret', gen_random_uuid()::text || gen_random_uuid()::text) ON CONFLICT DO NOTHING;
