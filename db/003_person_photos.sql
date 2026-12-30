BEGIN;
CREATE TABLE IF NOT EXISTS person_photos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  archive_id bigint NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
  person_id text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  content bytea NOT NULL CHECK (octet_length(content) > 0 AND octet_length(content) <= 5242880),
  is_cover boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS person_photos_person_idx ON person_photos(archive_id,person_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS person_photos_one_cover_idx ON person_photos(archive_id,person_id) WHERE is_cover;
COMMIT;
