-- ARZU v2: warehouse and sales slices.

-- Minimum stock for a raw material, kg stored as grams. NULL = no threshold.
ALTER TABLE items ADD COLUMN min_stock_g INTEGER CHECK (min_stock_g IS NULL OR min_stock_g >= 0);

-- Warehouse: one line per material per day.
-- received / issued are movements; counted is a physical count at the end of the day
-- (NULL = not counted that day). The book stock is derived, never typed in.
CREATE TABLE warehouse_lines (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_variant TEXT,
  received_g INTEGER CHECK (received_g IS NULL OR received_g >= 0),
  issued_g INTEGER CHECK (issued_g IS NULL OR issued_g >= 0),
  counted_g INTEGER CHECK (counted_g IS NULL OR counted_g >= 0),
  created_by TEXT NOT NULL,
  PRIMARY KEY (report_id, id)
);
CREATE UNIQUE INDEX warehouse_lines_one_item ON warehouse_lines(report_id, item_id);
CREATE INDEX warehouse_lines_item ON warehouse_lines(item_id);

-- Sales: quantity per finished item (same packaging snapshot as production)
-- plus the sale amount of the line. Payment is recorded separately in finance.
CREATE TABLE sales_lines (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_variant TEXT,
  unit TEXT NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit >= 1),
  qty INTEGER CHECK (qty IS NULL OR qty > 0),
  pieces INTEGER,
  mg_per_piece INTEGER,
  weight_mg INTEGER,
  amount_tiyn INTEGER CHECK (amount_tiyn IS NULL OR amount_tiyn > 0),
  customer TEXT,
  created_by TEXT NOT NULL,
  PRIMARY KEY (report_id, id)
);
CREATE INDEX sales_lines_item ON sales_lines(item_id);
