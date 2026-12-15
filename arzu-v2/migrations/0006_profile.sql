-- Profile photos (small, resized on the phone before upload) and "Забыли пароль?" requests
-- that the director or the administrator answers with a one-time link.
CREATE TABLE avatars (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE password_requests (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  requested_at TEXT NOT NULL
);
