-- The production plan can name products: "Arzu Жайма · 300 г — 600 шт. в день, Астау · 980 г — 400 шт.".
-- plans.daily_pieces stays the day's total (the sum of these lines), so output is still compared with one number;
-- a plan without lines is a total without a breakdown (as before, and as moved from v17).
CREATE TABLE plan_lines (
  effective_from TEXT NOT NULL REFERENCES plans(effective_from) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  daily_pieces INTEGER NOT NULL CHECK (daily_pieces > 0),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (effective_from, item_id)
);
