-- ARZU v2: initial schema.
-- Each business fact has its own table. Lines are rows, not JSON inside a report,
-- so the server can aggregate them with SQL. Every mutable record carries its own
-- version; there is no global workspace revision.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  auth_version INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Permission x scope instead of "one role, one department".
-- enter  = fills in the department's daily report
-- review = approves / returns the department's reports
-- view   = sees the department's metrics and registry
-- admin  = manages users, catalog and settings (dept must be '*')
CREATE TABLE grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('enter', 'review', 'view', 'admin')),
  dept TEXT NOT NULL CHECK (dept IN ('production', 'warehouse', 'sales', 'finance', '*')),
  PRIMARY KEY (user_id, permission, dept)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auth_version INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Catalog. One row = one sellable/countable variant (e.g. "Печенье овсяное · 300 г").
-- The base unit is one piece of that variant.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('finished', 'material')),
  name TEXT NOT NULL,
  variant TEXT,
  sku TEXT,
  mg_per_piece INTEGER CHECK (mg_per_piece IS NULL OR mg_per_piece > 0),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX items_sku_unique ON items(kind, sku) WHERE sku IS NOT NULL;

-- Units an operator may type in: "кор." = 20 pieces, "уп." = 5 pieces, "шт." = 1 piece.
CREATE TABLE item_units (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  unit TEXT NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit BETWEEN 1 AND 1000000),
  PRIMARY KEY (item_id, unit)
);

-- A report is the "closing of the day" for one department.
-- revision_no 1 is the original; 2+ are corrections of an approved report.
-- Approved reports are never edited: a correction is a new row that supersedes them.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  dept TEXT NOT NULL CHECK (dept IN ('production', 'warehouse', 'sales', 'finance')),
  date TEXT NOT NULL,
  revision_no INTEGER NOT NULL DEFAULT 1,
  supersedes_id TEXT REFERENCES reports(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'returned', 'approved', 'superseded')),
  version INTEGER NOT NULL DEFAULT 1,
  mutation_token TEXT,
  last_client_mutation TEXT,
  no_activity INTEGER NOT NULL DEFAULT 0 CHECK (no_activity IN (0, 1)),
  note TEXT,
  defect_pieces INTEGER CHECK (defect_pieces IS NULL OR defect_pieces >= 0),
  raw_used_g INTEGER CHECK (raw_used_g IS NULL OR raw_used_g >= 0),
  correction_reason TEXT,
  return_reason TEXT,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_by TEXT,
  submitted_at TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  UNIQUE (dept, date, revision_no)
);
CREATE INDEX reports_dept_date ON reports(dept, date);
CREATE INDEX reports_status_date ON reports(status, date);
-- At most one approved and at most one open report per department and day.
CREATE UNIQUE INDEX reports_one_approved ON reports(dept, date) WHERE status = 'approved';
CREATE UNIQUE INDEX reports_one_open ON reports(dept, date) WHERE status IN ('draft', 'submitted', 'returned');

-- Production output lines. Name, unit factor and weight are snapshotted when the
-- line is added, so later catalog edits never rewrite history.
CREATE TABLE production_lines (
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
  created_by TEXT NOT NULL,
  PRIMARY KEY (report_id, id)
);

-- Money movements. Amounts are integer tiyn.
CREATE TABLE cash_operations (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'transfer')),
  amount_tiyn INTEGER CHECK (amount_tiyn IS NULL OR amount_tiyn > 0),
  purpose TEXT NOT NULL DEFAULT '',
  counterparty TEXT,
  is_opex INTEGER NOT NULL DEFAULT 0 CHECK (is_opex IN (0, 1)),
  created_by TEXT NOT NULL,
  PRIMARY KEY (report_id, id)
);

-- Dated production plan: changing the plan does not rewrite past periods.
CREATE TABLE plans (
  effective_from TEXT PRIMARY KEY,
  daily_pieces INTEGER CHECK (daily_pieces IS NULL OR daily_pieces >= 0),
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL
);

-- Cash on hand at the START of the given date.
CREATE TABLE cash_openings (
  date TEXT PRIMARY KEY,
  amount_tiyn INTEGER NOT NULL,
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX events_entity ON events(entity, entity_id);
CREATE INDEX events_at ON events(at);

-- Never holds rows. Inserting NULL here aborts a D1 batch (a transaction) when an
-- optimistic-lock precondition failed, so no partial write can happen.
CREATE TABLE _guard (ok INTEGER NOT NULL);
