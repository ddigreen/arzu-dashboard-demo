-- Users moved from ARZU v17 keep their password hash. v17 hashed differently
-- (HMAC hex string as PBKDF2 key), so each user row says which way to check it.
--   v2   — this application's own hash
--   v17  — hash brought from v17; replaced by a v2 hash on the first successful login
--   none — no password yet (the administrator sets one)
ALTER TABLE users ADD COLUMN password_scheme TEXT NOT NULL DEFAULT 'v2' CHECK (password_scheme IN ('v2', 'v17', 'none'));
