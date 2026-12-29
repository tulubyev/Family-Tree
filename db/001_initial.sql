-- Apply once to a dedicated database, inside a transaction.
BEGIN;

CREATE TABLE IF NOT EXISTS accounts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email text NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT accounts_email_nonempty CHECK (length(trim(email)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_lower_unique ON accounts (lower(email));

CREATE TABLE IF NOT EXISTS archives (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT archives_name_nonempty CHECK (length(trim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS archive_members (
    archive_id bigint NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    account_id bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (archive_id, account_id)
);
CREATE INDEX IF NOT EXISTS archive_members_account_idx ON archive_members(account_id);

CREATE TABLE IF NOT EXISTS people (
    archive_id bigint NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    id text NOT NULL,
    name text NOT NULL,
    birth text NOT NULL DEFAULT '',
    death text NOT NULL DEFAULT '',
    birthplace text NOT NULL DEFAULT '',
    story text NOT NULL DEFAULT '',
    father_id text,
    mother_id text,
    spouse_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (archive_id, id),
    CONSTRAINT people_id_nonempty CHECK (length(trim(id)) > 0),
    CONSTRAINT people_name_nonempty CHECK (length(trim(name)) > 0),
    CONSTRAINT people_no_self_relationship CHECK (id IS DISTINCT FROM father_id AND id IS DISTINCT FROM mother_id AND id IS DISTINCT FROM spouse_id),
    CONSTRAINT people_distinct_parents CHECK (father_id IS NULL OR mother_id IS NULL OR father_id <> mother_id),
    CONSTRAINT people_father_fk FOREIGN KEY (archive_id, father_id) REFERENCES people(archive_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT people_mother_fk FOREIGN KEY (archive_id, mother_id) REFERENCES people(archive_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT people_spouse_fk FOREIGN KEY (archive_id, spouse_id) REFERENCES people(archive_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS people_father_idx ON people (archive_id, father_id);
CREATE INDEX IF NOT EXISTS people_mother_idx ON people (archive_id, mother_id);

COMMIT;
