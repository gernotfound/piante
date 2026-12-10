-- Only active owner sessions are registered. No bearer token or owner identity is stored.
CREATE TABLE owner_sessions (
  session_hash TEXT PRIMARY KEY NOT NULL
    CHECK (length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  expires_at INTEGER NOT NULL CHECK (typeof(expires_at) = 'integer' AND expires_at > 0)
);
CREATE INDEX idx_owner_sessions_expiry ON owner_sessions(expires_at);
