-- One-time links to set a password: a new employee gets one instead of a password chosen by
-- someone else, and anyone who forgot a password gets a fresh one. Only the token's SHA-256 is
-- stored; a new link for the same person replaces the old one.
CREATE TABLE access_links (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX access_links_user ON access_links(user_id);
