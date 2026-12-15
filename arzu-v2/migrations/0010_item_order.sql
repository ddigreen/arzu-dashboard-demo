-- Order of products in «Номенклатура» and in the plan: as on arzu.com.kz — жайма, лапша, макароны, and flour last.
-- Items without an order (added by hand) go between the pasta and the flour.
ALTER TABLE items ADD COLUMN sort_order INTEGER;
