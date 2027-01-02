-- Keep unfinished production rows without assigning them a real packaging factor.
ALTER TABLE production_lines ADD COLUMN packing_incomplete INTEGER NOT NULL DEFAULT 0 CHECK (packing_incomplete IN (0, 1));
