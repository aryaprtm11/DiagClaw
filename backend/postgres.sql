CREATE TABLE IF NOT EXISTS diagclaw_migrations (
    name TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS diagclaw_accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    salt BYTEA NOT NULL,
    password_hash BYTEA NOT NULL
);

ALTER TABLE diagclaw_accounts ADD COLUMN IF NOT EXISTS reset_hash TEXT;
ALTER TABLE diagclaw_accounts ADD COLUMN IF NOT EXISTS reset_expires TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS diagclaw_reset_hash ON diagclaw_accounts (reset_hash) WHERE reset_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS diagclaw_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES diagclaw_accounts (id),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS diagclaw_sessions_expiry ON diagclaw_sessions (expires_at);

CREATE TABLE IF NOT EXISTS diagclaw_rooms (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES diagclaw_accounts (id),
    invite_hash TEXT NOT NULL,
    members JSONB NOT NULL,
    board JSONB NOT NULL,
    revision BIGINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    clients JSONB NOT NULL,
    generation BIGINT NOT NULL DEFAULT 1
);

ALTER TABLE diagclaw_rooms ADD COLUMN IF NOT EXISTS extras JSONB NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS diagclaw_rooms_members ON diagclaw_rooms USING GIN (members jsonb_path_ops);

CREATE TABLE IF NOT EXISTS diagclaw_snapshots (
    id TEXT PRIMARY KEY,
    revision BIGINT NOT NULL,
    diagram JSONB NOT NULL,
    archived BOOLEAN NOT NULL,
    history JSONB NOT NULL
);
