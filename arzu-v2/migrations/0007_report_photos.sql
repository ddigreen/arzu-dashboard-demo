-- Photos attached to a daily report (an invoice, a delivery note). The phone shrinks each photo
-- before upload; a correction copies the photos of the approved version.
CREATE TABLE report_photos (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX report_photos_report ON report_photos(report_id, position);
