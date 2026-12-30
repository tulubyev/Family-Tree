BEGIN;
ALTER TABLE accounts ALTER COLUMN email DROP NOT NULL;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;
UPDATE accounts SET email_verified_at=created_at WHERE email IS NOT NULL AND email_verified_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_phone_unique ON accounts(phone) WHERE phone IS NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='accounts_contact_required' AND conrelid='accounts'::regclass) THEN
  ALTER TABLE accounts ADD CONSTRAINT accounts_contact_required CHECK (email IS NOT NULL OR phone IS NOT NULL);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS registration_challenges (
  token_hash text PRIMARY KEY,
  method text NOT NULL CHECK (method IN ('email','phone')),
  contact text NOT NULL,
  password_hash text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS registration_challenges_expiry_idx ON registration_challenges(expires_at);
CREATE TABLE IF NOT EXISTS registration_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  method text NOT NULL CHECK (method IN ('email','phone')),
  contact_hash text NOT NULL,
  peer_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS registration_attempts_created_idx ON registration_attempts(created_at);
CREATE INDEX IF NOT EXISTS registration_attempts_contact_idx ON registration_attempts(contact_hash,created_at);
CREATE INDEX IF NOT EXISTS registration_attempts_peer_idx ON registration_attempts(peer_hash,created_at);
COMMIT;
