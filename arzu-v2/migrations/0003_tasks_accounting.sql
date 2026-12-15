-- ARZU v2: production/sales tasks, accounting (monthly report), articles, counterparties.
--
-- Accounting becomes a fifth "department" with a monthly report, so it reuses the
-- same draft → submit → review → correction workflow. SQLite cannot change a CHECK
-- constraint, so `reports`, its line tables and `grants` are rebuilt with the new
-- department allowed. Child tables are copied and dropped before the parent, so no
-- ON DELETE CASCADE can fire; renaming the new parent rewrites the children's
-- foreign keys to point at it.

PRAGMA defer_foreign_keys = on;

-- ---------- reports ----------
CREATE TABLE reports_v3 (
  id TEXT PRIMARY KEY,
  dept TEXT NOT NULL CHECK (dept IN ('production', 'warehouse', 'sales', 'finance', 'accounting')),
  date TEXT NOT NULL,
  revision_no INTEGER NOT NULL DEFAULT 1,
  supersedes_id TEXT REFERENCES reports_v3(id),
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
INSERT INTO reports_v3 (id, dept, date, revision_no, supersedes_id, status, version, mutation_token, last_client_mutation,
  no_activity, note, defect_pieces, raw_used_g, correction_reason, return_reason, created_by, updated_by, created_at,
  updated_at, submitted_by, submitted_at, reviewed_by, reviewed_at)
SELECT id, dept, date, revision_no, supersedes_id, status, version, mutation_token, last_client_mutation,
  no_activity, note, defect_pieces, raw_used_g, correction_reason, return_reason, created_by, updated_by, created_at,
  updated_at, submitted_by, submitted_at, reviewed_by, reviewed_at
FROM reports;

CREATE TABLE production_lines_v3 (
  report_id TEXT NOT NULL REFERENCES reports_v3(id) ON DELETE CASCADE,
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
INSERT INTO production_lines_v3 (report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty,
  pieces, mg_per_piece, weight_mg, created_by)
SELECT report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces, mg_per_piece,
  weight_mg, created_by FROM production_lines;
DROP TABLE production_lines;

-- Cash operations gain an optional article (expense/income category).
CREATE TABLE cash_operations_v3 (
  report_id TEXT NOT NULL REFERENCES reports_v3(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'transfer')),
  amount_tiyn INTEGER CHECK (amount_tiyn IS NULL OR amount_tiyn > 0),
  purpose TEXT NOT NULL DEFAULT '',
  counterparty TEXT,
  is_opex INTEGER NOT NULL DEFAULT 0 CHECK (is_opex IN (0, 1)),
  created_by TEXT NOT NULL,
  article_id TEXT,
  PRIMARY KEY (report_id, id)
);
INSERT INTO cash_operations_v3 (report_id, id, position, direction, amount_tiyn, purpose, counterparty, is_opex, created_by)
SELECT report_id, id, position, direction, amount_tiyn, purpose, counterparty, is_opex, created_by FROM cash_operations;
DROP TABLE cash_operations;

CREATE TABLE warehouse_lines_v3 (
  report_id TEXT NOT NULL REFERENCES reports_v3(id) ON DELETE CASCADE,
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
INSERT INTO warehouse_lines_v3 (report_id, id, position, item_id, item_name, item_variant, received_g, issued_g, counted_g, created_by)
SELECT report_id, id, position, item_id, item_name, item_variant, received_g, issued_g, counted_g, created_by FROM warehouse_lines;
DROP TABLE warehouse_lines;

CREATE TABLE sales_lines_v3 (
  report_id TEXT NOT NULL REFERENCES reports_v3(id) ON DELETE CASCADE,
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
INSERT INTO sales_lines_v3 (report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces,
  mg_per_piece, weight_mg, amount_tiyn, customer, created_by)
SELECT report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces, mg_per_piece,
  weight_mg, amount_tiyn, customer, created_by FROM sales_lines;
DROP TABLE sales_lines;

DROP TABLE reports;
ALTER TABLE reports_v3 RENAME TO reports;
ALTER TABLE production_lines_v3 RENAME TO production_lines;
ALTER TABLE cash_operations_v3 RENAME TO cash_operations;
ALTER TABLE warehouse_lines_v3 RENAME TO warehouse_lines;
ALTER TABLE sales_lines_v3 RENAME TO sales_lines;

CREATE INDEX reports_dept_date ON reports(dept, date);
CREATE INDEX reports_status_date ON reports(status, date);
CREATE UNIQUE INDEX reports_one_approved ON reports(dept, date) WHERE status = 'approved';
CREATE UNIQUE INDEX reports_one_open ON reports(dept, date) WHERE status IN ('draft', 'submitted', 'returned');
CREATE UNIQUE INDEX warehouse_lines_one_item ON warehouse_lines(report_id, item_id);
CREATE INDEX warehouse_lines_item ON warehouse_lines(item_id);
CREATE INDEX sales_lines_item ON sales_lines(item_id);
CREATE INDEX production_lines_item ON production_lines(item_id);
CREATE INDEX cash_operations_article ON cash_operations(article_id);

-- ---------- grants: allow the accounting scope ----------
CREATE TABLE grants_v3 (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('enter', 'review', 'view', 'admin')),
  dept TEXT NOT NULL CHECK (dept IN ('production', 'warehouse', 'sales', 'finance', 'accounting', '*')),
  PRIMARY KEY (user_id, permission, dept)
);
INSERT INTO grants_v3 (user_id, permission, dept) SELECT user_id, permission, dept FROM grants;
DROP TABLE grants;
ALTER TABLE grants_v3 RENAME TO grants;

-- ---------- accounting ----------
-- Expense and income categories ("статьи").
CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  position INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX articles_name ON articles(kind, name);

INSERT INTO articles (id, name, kind, status, position, created_at, updated_at) VALUES
  ('ar_raw', 'Сырьё и материалы', 'expense', 'active', 10, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_pack', 'Упаковка', 'expense', 'active', 20, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_salary', 'Зарплата', 'expense', 'active', 30, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_tax', 'Налоги и взносы', 'expense', 'active', 40, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_rent', 'Аренда', 'expense', 'active', 50, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_utility', 'Коммунальные услуги', 'expense', 'active', 60, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_transport', 'Транспорт и доставка', 'expense', 'active', 70, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_repair', 'Ремонт и обслуживание', 'expense', 'active', 80, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_bank', 'Банковские комиссии', 'expense', 'active', 90, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_other_exp', 'Прочие расходы', 'expense', 'active', 100, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_sales_in', 'Оплата от покупателей', 'income', 'active', 10, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z'),
  ('ar_other_inc', 'Прочие доходы', 'income', 'active', 20, '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z');

-- Lines of the monthly accounting report: expenses (and other income) of the month.
CREATE TABLE accounting_lines (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  article_id TEXT NOT NULL,
  article_name TEXT NOT NULL,
  article_kind TEXT NOT NULL CHECK (article_kind IN ('expense', 'income')),
  amount_tiyn INTEGER CHECK (amount_tiyn IS NULL OR amount_tiyn > 0),
  comment TEXT,
  created_by TEXT NOT NULL,
  PRIMARY KEY (report_id, id)
);

-- Customers and suppliers. Sales and payments are matched to them by name.
CREATE TABLE counterparties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bin TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'supplier', 'both')),
  opening_debt_tiyn INTEGER NOT NULL DEFAULT 0,
  opening_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX counterparties_name ON counterparties(name COLLATE NOCASE);

-- ---------- tasks ----------
-- A task for a department: optional item lines with planned quantities.
-- Progress is computed from ordinary daily reports, so reports never depend on tasks.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  dept TEXT NOT NULL CHECK (dept IN ('production', 'warehouse', 'sales', 'finance', 'accounting')),
  title TEXT NOT NULL,
  note TEXT,
  start_date TEXT NOT NULL,
  due_date TEXT,
  assignee_id TEXT REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'done', 'cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  closed_at TEXT,
  closed_by TEXT
);
CREATE INDEX tasks_dept_status ON tasks(dept, status);

CREATE TABLE task_lines (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_variant TEXT,
  unit TEXT NOT NULL,
  pieces_per_unit INTEGER NOT NULL CHECK (pieces_per_unit >= 1),
  qty INTEGER NOT NULL CHECK (qty > 0),
  pieces INTEGER NOT NULL,
  PRIMARY KEY (task_id, id)
);

PRAGMA defer_foreign_keys = off;
