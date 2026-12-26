CREATE TABLE businesses(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, api_key_hash text NOT NULL,
 required int NOT NULL CHECK (required>0),      -- paid visits before the free one
 reward text NOT NULL, lat float8, lng float8,
 inactive_days int NOT NULL DEFAULT 30);
CREATE TABLE cards(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses,
 name text NOT NULL, phone text NOT NULL, consent boolean NOT NULL,
 stamps int NOT NULL DEFAULT 0, message text NOT NULL DEFAULT 'Welcome!',
 auth_token text NOT NULL DEFAULT replace(gen_random_uuid()::text,'-',''),
 last_visit timestamptz, reminded_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,phone));
CREATE TABLE visits(id bigserial PRIMARY KEY, card_id uuid REFERENCES cards,
 redeemed boolean, at timestamptz DEFAULT now());
CREATE TABLE devices(device_id text, card_id uuid REFERENCES cards,
 push_token text NOT NULL, PRIMARY KEY(device_id,card_id));
