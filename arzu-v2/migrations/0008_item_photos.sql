-- A product photo for each catalog item (the pack as it looks on the shelf), so people pick the right
-- position in reports. Small, resized before upload; one photo per item.
CREATE TABLE item_photos (
  item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
