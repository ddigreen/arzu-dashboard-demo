import { type DayFacts, checkReport } from '../shared/checks';
import { DAILY_DEPTS, can, type Dept } from '../shared/depts';
import { addDays } from '../shared/dates';
import type { ReportChecks } from '../shared/types';
import type { SessionUser } from './core';
import { warehouseLedger } from './metrics';

const SPAN_DAYS = 60;

/** Waiting and approved reports of one department as the numbers that are compared. */
const FACTS: Partial<Record<Dept, string>> = {
  production: `r.defect_pieces AS defect, r.raw_used_g AS rawG, (SELECT SUM(pieces) FROM production_lines WHERE report_id = r.id) AS pieces`,
  sales: `(SELECT SUM(pieces) FROM sales_lines WHERE report_id = r.id) AS pieces, (SELECT SUM(amount_tiyn) FROM sales_lines WHERE report_id = r.id) AS revenueTiyn,
    (SELECT CAST(SUM(amount_tiyn) AS REAL) / NULLIF(SUM(pieces), 0) FROM sales_lines WHERE report_id = r.id AND amount_tiyn IS NOT NULL AND pieces IS NOT NULL) AS priceTiyn`,
  finance: `(SELECT COALESCE(SUM(amount_tiyn), 0) FROM cash_operations WHERE report_id = r.id AND direction = 'in') AS inflowTiyn,
    (SELECT COALESCE(SUM(amount_tiyn), 0) FROM cash_operations WHERE report_id = r.id AND direction = 'out') AS outflowTiyn`,
  warehouse: `(SELECT SUM(issued_g) FROM warehouse_lines WHERE report_id = r.id) AS issuedG`,
};
type Row = Omit<DayFacts, 'noActivity'> & { status: string; noActivity: number };

async function facts(db: D1Database, dept: Dept, from: string, to: string) {
  const { results } = await db.prepare(
    `SELECT r.id, r.date, r.status, r.no_activity AS noActivity, ${FACTS[dept]} FROM reports r
     WHERE r.dept = ? AND r.status IN ('approved', 'submitted') AND r.date BETWEEN ? AND ? ORDER BY r.date`,
  ).bind(dept, from, to).all<Row>();
  return results.map(r => ({ ...r, noActivity: r.noActivity === 1 }));
}

/**
 * Stock at the end of the day if this warehouse report is approved. It is known after a physical count,
 * and for the earliest waiting report also from the book: for later ones a day before them is not approved yet.
 */
async function lowStock(db: D1Database, waiting: Array<{ id: string; date: string }>) {
  const low = new Map<string, Array<{ label: string; stockG: number; minG: number }>>();
  if (!waiting.length) return low;
  const first = waiting[0];
  const [{ results }, ledger] = await Promise.all([
    db.prepare(`SELECT l.report_id AS id, l.item_id AS itemId, l.received_g AS receivedG, l.issued_g AS issuedG, l.counted_g AS countedG,
        i.name, i.variant, i.min_stock_g AS minG
      FROM warehouse_lines l JOIN reports r ON r.id = l.report_id JOIN items i ON i.id = l.item_id
      WHERE r.dept = 'warehouse' AND r.status = 'submitted' AND i.min_stock_g IS NOT NULL`)
      .all<{ id: string; itemId: string; receivedG: number | null; issuedG: number | null; countedG: number | null; name: string; variant: string | null; minG: number }>(),
    warehouseLedger(db, addDays(first.date, -1), addDays(first.date, -1)),
  ]);
  const before = new Map(ledger.materials.map(m => [m.itemId, m.stockG]));
  for (const l of results) {
    const book = l.id === first.id ? before.get(l.itemId) ?? null : null;
    const stockG = l.countedG ?? (book === null ? null : book + (l.receivedG ?? 0) - (l.issuedG ?? 0));
    if (stockG === null || stockG >= l.minG) continue;
    low.set(l.id, [...(low.get(l.id) ?? []), { label: l.variant ? `${l.name} · ${l.variant}` : l.name, stockG, minG: l.minG }]);
  }
  return low;
}

/** Every waiting report this person reviews, compared with the department's usual day. */
export async function reviewChecks(db: D1Database, user: SessionUser): Promise<ReportChecks[]> {
  const depts = DAILY_DEPTS.filter(d => can(user.grants, 'review', d));
  if (!depts.length) return [];
  const { results: waiting } = await db.prepare(
    `SELECT id, dept, date FROM reports WHERE status = 'submitted' AND dept IN (${depts.map(() => '?').join(', ')}) ORDER BY date, submitted_at LIMIT 200`,
  ).bind(...depts).all<{ id: string; dept: Dept; date: string }>();
  if (!waiting.length) return [];
  const from = addDays(waiting[0].date, -SPAN_DAYS);
  const to = addDays(waiting.at(-1)!.date, SPAN_DAYS);
  const has = (d: Dept) => waiting.some(r => r.dept === d);
  const raw = has('production') || has('warehouse');
  const need = DAILY_DEPTS.filter(d => has(d) || (raw && (d === 'production' || d === 'warehouse')));
  const rows = new Map(await Promise.all(need.map(async d => [d, await facts(db, d, from, to)] as const)));
  const low = await lowStock(db, waiting.filter(r => r.dept === 'warehouse'));
  // The neighbouring department's raw material for a date: the newest version, sent or approved.
  const rawOn = (dept: 'production' | 'warehouse', date: string) => {
    const same = (rows.get(dept) ?? []).filter(r => r.date === date && !r.noActivity);
    const r = same.find(x => x.status === 'submitted') ?? same[0];
    return (dept === 'production' ? r?.rawG : r?.issuedG) ?? null;
  };
  return waiting.flatMap(w => {
    const all = rows.get(w.dept) ?? [];
    const report = all.find(r => r.id === w.id);
    if (!report) return [];
    const near = (r: { date: string }) => r.date >= addDays(w.date, -SPAN_DAYS) && r.date <= addDays(w.date, SPAN_DAYS);
    const other = w.dept === 'production' ? rawOn('warehouse', w.date) : w.dept === 'warehouse' ? rawOn('production', w.date) : null;
    return [checkReport(w.dept, report, all.filter(r => r.status === 'approved' && near(r)), other, low.get(w.id) ?? [])];
  });
}
