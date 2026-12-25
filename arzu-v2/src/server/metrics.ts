import { DEPTS, can, canReadReports, isAdmin, isCompanyReviewer, type Dept } from '../shared/depts';
import { MIN_DATE, addDays, isIsoDate } from '../shared/dates';
import type { z } from 'zod';
import {
  type FinanceRow, type ItemFactRow, type MaterialInfo, type OpeningRow, type PlanLineRow, type PlanRow, type ProductionRow, type SalesRow,
  type WarehouseMove, financeMetrics, planByItem, productionMetrics, rawMaterialCheck, salesMetrics, warehouseMetrics,
} from '../shared/metrics';
import type { planBodySchema } from '../shared/schemas';
import type { CashOpening, DayContext, ItemDays, Metrics, PlanEntry, PlanLine, SalesByItem, WarehouseMetrics } from '../shared/types';
import { getItems } from './catalog';
import { type SessionUser, badRequest, eventStatement, forbidden, notFound, nowIso } from './core';

const MAX_RANGE_DAYS = 400;

export async function loadPlans(db: D1Database, upTo: string): Promise<PlanRow[]> {
  const { results } = await db.prepare('SELECT effective_from AS effectiveFrom, daily_pieces AS dailyPieces FROM plans WHERE effective_from <= ?')
    .bind(upTo).all<PlanRow>();
  return results;
}

const PLAN_LINES_SQL = `SELECT pl.effective_from AS effectiveFrom, pl.item_id AS itemId, pl.daily_pieces AS dailyPieces,
    i.name, i.variant, i.mg_per_piece AS mgPerPiece, (SELECT updated_at FROM item_photos WHERE item_id = i.id) AS photo
  FROM plan_lines pl JOIN items i ON i.id = pl.item_id`;
type PlanLineDbRow = { effectiveFrom: string; itemId: string; dailyPieces: number; name: string; variant: string | null; mgPerPiece: number | null; photo: string | null };
const lineLabel = (r: { name: string; variant: string | null }) => (r.variant ? `${r.name} · ${r.variant}` : r.name);

async function loadPlanLines(db: D1Database, upTo: string): Promise<PlanLineRow[]> {
  const { results } = await db.prepare(`${PLAN_LINES_SQL} WHERE pl.effective_from <= ? ORDER BY pl.effective_from, pl.position`)
    .bind(upTo).all<PlanLineDbRow>();
  return results.map(r => ({ effectiveFrom: r.effectiveFrom, itemId: r.itemId, label: lineLabel(r), photo: r.photo, dailyPieces: r.dailyPieces }));
}

/** Approved output per day and product, for plan-by-product. */
async function itemFacts(db: D1Database, from: string, to: string): Promise<ItemFactRow[]> {
  const { results } = await db.prepare(
    `SELECT r.date, l.item_id AS itemId, SUM(l.pieces) AS pieces
     FROM reports r JOIN production_lines l ON l.report_id = r.id
     WHERE r.dept = 'production' AND r.status = 'approved' AND r.date BETWEEN ? AND ? AND l.pieces IS NOT NULL
     GROUP BY r.date, l.item_id`,
  ).bind(from, to).all<ItemFactRow>();
  return results;
}

export async function loadOpenings(db: D1Database, upTo: string): Promise<OpeningRow[]> {
  const { results } = await db.prepare('SELECT date, amount_tiyn AS amountTiyn FROM cash_openings WHERE date <= ?')
    .bind(upTo).all<OpeningRow>();
  return results;
}

async function productionRows(db: D1Database, from: string, to: string): Promise<ProductionRow[]> {
  const { results } = await db.prepare(
    `SELECT r.date, r.no_activity, r.defect_pieces, r.raw_used_g,
       COALESCE(SUM(l.pieces), 0) AS pieces,
       COALESCE(SUM(l.weight_mg), 0) AS weight_mg,
       COALESCE(SUM(CASE WHEN l.weight_mg IS NULL THEN l.pieces ELSE 0 END), 0) AS pww
     FROM reports r LEFT JOIN production_lines l ON l.report_id = r.id
     WHERE r.dept = 'production' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
     GROUP BY r.id ORDER BY r.date`,
  ).bind(from, to).all<Record<string, number | string | null>>();
  return results.map(r => ({
    date: r.date as string, noActivity: r.no_activity === 1, defectPieces: r.defect_pieces as number | null,
    rawUsedG: r.raw_used_g as number | null, pieces: r.pieces as number, weightMg: r.weight_mg as number,
    piecesWithoutWeight: r.pww as number,
  }));
}

async function financeRows(db: D1Database, from: string, to: string): Promise<FinanceRow[]> {
  const { results } = await db.prepare(
    `SELECT r.date, r.no_activity,
       COALESCE(SUM(CASE WHEN o.direction = 'in' THEN o.amount_tiyn END), 0) AS inflow,
       COALESCE(SUM(CASE WHEN o.direction = 'out' THEN o.amount_tiyn END), 0) AS outflow,
       COALESCE(SUM(CASE WHEN o.direction = 'out' AND o.is_opex = 1 THEN o.amount_tiyn END), 0) AS opex,
       COALESCE(SUM(CASE WHEN o.direction = 'transfer' THEN o.amount_tiyn END), 0) AS transfer
     FROM reports r LEFT JOIN cash_operations o ON o.report_id = r.id
     WHERE r.dept = 'finance' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
     GROUP BY r.id ORDER BY r.date`,
  ).bind(from, to).all<Record<string, number | string>>();
  return results.map(r => ({
    date: r.date as string, noActivity: r.no_activity === 1, inflowTiyn: r.inflow as number,
    outflowTiyn: r.outflow as number, opexTiyn: r.opex as number, transferTiyn: r.transfer as number,
  }));
}

async function salesRows(db: D1Database, from: string, to: string): Promise<SalesRow[]> {
  const { results } = await db.prepare(
    `SELECT r.date, r.no_activity,
       COALESCE(SUM(l.pieces), 0) AS pieces,
       COALESCE(SUM(l.weight_mg), 0) AS weight_mg,
       COALESCE(SUM(CASE WHEN l.weight_mg IS NULL THEN l.pieces ELSE 0 END), 0) AS pww,
       COALESCE(SUM(l.amount_tiyn), 0) AS revenue
     FROM reports r LEFT JOIN sales_lines l ON l.report_id = r.id
     WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
     GROUP BY r.id ORDER BY r.date`,
  ).bind(from, to).all<Record<string, number | string>>();
  return results.map(r => ({
    date: r.date as string, noActivity: r.no_activity === 1, pieces: r.pieces as number, weightMg: r.weight_mg as number,
    piecesWithoutWeight: r.pww as number, revenueTiyn: r.revenue as number,
  }));
}

async function salesByItem(db: D1Database, from: string, to: string): Promise<SalesByItem[]> {
  const { results } = await db.prepare(
    `SELECT l.item_id, MAX(l.item_name) AS name, MAX(l.item_variant) AS variant, SUM(l.pieces) AS pieces,
       CASE WHEN SUM(CASE WHEN l.weight_mg IS NULL THEN 1 ELSE 0 END) = 0 THEN SUM(l.weight_mg) END AS weight_mg,
       SUM(l.amount_tiyn) AS revenue,
       -- Price per piece only from lines that have both a quantity and a sum (days moved from v17
       -- had one revenue sum per day, so their product lines carry no amount).
       SUM(CASE WHEN l.amount_tiyn IS NOT NULL THEN l.pieces END) AS priced_pieces,
       SUM(CASE WHEN l.pieces IS NOT NULL THEN l.amount_tiyn END) AS priced_revenue,
       SUM(CASE WHEN l.amount_tiyn IS NULL THEN l.pieces END) AS unpriced_pieces,
       (SELECT updated_at FROM item_photos WHERE item_id = l.item_id) AS photo
     FROM sales_lines l JOIN reports r ON r.id = l.report_id
     WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
     GROUP BY l.item_id ORDER BY revenue DESC LIMIT 12`,
  ).bind(from, to).all<Record<string, number | string | null>>();
  return results.map(r => {
    const pricedPieces = (r.priced_pieces as number | null) ?? 0;
    return {
      itemId: r.item_id as string, label: r.variant ? `${r.name} · ${r.variant}` : (r.name as string),
      pieces: (r.pieces as number) ?? 0, weightMg: (r.weight_mg as number | null) ?? null, revenueTiyn: (r.revenue as number) ?? 0,
      unpricedPieces: (r.unpriced_pieces as number | null) ?? 0,
      priceTiyn: pricedPieces > 0 ? Math.round(((r.priced_revenue as number | null) ?? 0) / pricedPieces) : null,
      photo: (r.photo as string | null) ?? null,
    };
  });
}

/** Warehouse ledger up to `to`, starting early enough to include each material's last count before `from`. */
export async function warehouseLedger(db: D1Database, from: string, to: string): Promise<WarehouseMetrics> {
  const baseline = await db.prepare(
    `SELECT MIN(last) AS start FROM (
       SELECT MAX(r.date) AS last FROM warehouse_lines l JOIN reports r ON r.id = l.report_id
       WHERE r.dept = 'warehouse' AND r.status = 'approved' AND l.counted_g IS NOT NULL AND r.date < ?
       GROUP BY l.item_id)`,
  ).bind(from).first<{ start: string | null }>();
  const start = baseline?.start && baseline.start < from ? baseline.start : from;
  const [moves, materials] = await db.batch([
    db.prepare(
      `SELECT r.date, l.item_id, l.received_g, l.issued_g, l.counted_g
       FROM reports r LEFT JOIN warehouse_lines l ON l.report_id = r.id
       WHERE r.dept = 'warehouse' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
       ORDER BY r.date`,
    ).bind(start, to),
    db.prepare(
      `SELECT id, name, variant, min_stock_g FROM items WHERE kind = 'material'
       AND (status = 'active' OR id IN (SELECT item_id FROM warehouse_lines))`,
    ),
  ]);
  const list: MaterialInfo[] = (materials.results as Array<Record<string, unknown>>).map(m => ({
    itemId: m.id as string, label: m.variant ? `${m.name} · ${m.variant}` : (m.name as string),
    minStockG: (m.min_stock_g as number | null) ?? null,
  }));
  const rows: WarehouseMove[] = (moves.results as Array<Record<string, unknown>>).map(m => ({
    date: m.date as string, itemId: (m.item_id as string | null) ?? null, receivedG: (m.received_g as number | null) ?? null,
    issuedG: (m.issued_g as number | null) ?? null, countedG: (m.counted_g as number | null) ?? null,
  }));
  return warehouseMetrics(from, to, start, rows, list);
}

/** Book stock at the end of the day before `date`, for the warehouse form. */
export async function stockBefore(db: D1Database, user: SessionUser, date: string) {
  if (!can(user.grants, 'enter', 'warehouse') && !can(user.grants, 'view', 'warehouse')) throw forbidden();
  if (!isIsoDate(date)) throw badRequest('Некорректная дата.');
  const previous = addDays(date, -1);
  const [ledger, days, issued] = await Promise.all([
    warehouseLedger(db, previous, previous),
    db.prepare("SELECT COUNT(*) AS n FROM reports WHERE dept = 'warehouse' AND status = 'approved' AND date BETWEEN ? AND ?")
      .bind(addDays(previous, -29), previous).first<{ n: number }>(),
    db.prepare(`SELECT l.item_id AS itemId, SUM(l.issued_g) AS grams FROM warehouse_lines l JOIN reports r ON r.id = l.report_id
      WHERE r.dept = 'warehouse' AND r.status = 'approved' AND r.date BETWEEN ? AND ? GROUP BY l.item_id`)
      .bind(addDays(previous, -29), previous).all<{ itemId: string; grams: number | null }>(),
  ]);
  // The pace of the last month; with fewer than a week of reports it would be a guess.
  const pace = new Map((days?.n ?? 0) >= 7 ? issued.results.map(r => [r.itemId, (r.grams ?? 0) / days!.n]) : []);
  return {
    asOf: previous,
    materials: ledger.materials.map(m => {
      const perDay = pace.get(m.itemId) ?? 0;
      const stock = m.stockG ?? m.lastKnownG;
      return { ...m, daysLeft: perDay > 0 && stock !== null ? Math.floor(stock / perDay) : null };
    }),
  };
}

/**
 * Hints for the daily form. Production sees the plan in force that day and how much raw material the
 * warehouse issued to it; the warehouse sees how much production says it used. Only sent or approved
 * reports are quoted: a colleague's unfinished draft would be a wrong hint.
 */
export async function dayContext(db: D1Database, user: SessionUser, dept: string, date: string): Promise<DayContext> {
  if (!(DEPTS as readonly string[]).includes(dept)) throw notFound('Участок не найден.');
  if (!canReadReports(user.grants, dept as Dept)) throw forbidden();
  if (!isIsoDate(date)) throw badRequest('Некорректная дата.');
  const empty: DayContext = { plan: null, issued: null, used: null };
  if (dept === 'production') {
    const [plans, lines, issued] = await db.batch([
      db.prepare('SELECT effective_from AS effectiveFrom, daily_pieces AS dailyPieces FROM plans WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1').bind(date),
      db.prepare(`${PLAN_LINES_SQL} WHERE pl.effective_from = (SELECT MAX(effective_from) FROM plans WHERE effective_from <= ?) ORDER BY pl.position`).bind(date),
      db.prepare(`SELECT r.status, SUM(l.issued_g) AS grams FROM reports r JOIN warehouse_lines l ON l.report_id = r.id
        WHERE r.dept = 'warehouse' AND r.date = ? AND r.status IN ('submitted', 'approved') AND l.issued_g IS NOT NULL
        GROUP BY r.id ORDER BY CASE r.status WHEN 'approved' THEN 0 ELSE 1 END LIMIT 1`).bind(date),
    ]);
    const plan = plans.results[0] as unknown as PlanRow | undefined;
    const wh = issued.results[0] as unknown as { status: string; grams: number } | undefined;
    return {
      ...empty,
      plan: plan?.dailyPieces ? {
        dailyPieces: plan.dailyPieces,
        lines: (lines.results as unknown as PlanLineDbRow[]).map(r => ({
          itemId: r.itemId, label: lineLabel(r), dailyPieces: r.dailyPieces, mgPerPiece: r.mgPerPiece, photo: r.photo,
        })),
      } : null,
      issued: wh ? { grams: wh.grams, approved: wh.status === 'approved' } : null,
    };
  }
  if (dept === 'warehouse') {
    const row = await db.prepare(
      `SELECT status, raw_used_g AS grams FROM reports WHERE dept = 'production' AND date = ? AND status IN ('submitted', 'approved')
         AND no_activity = 0 AND raw_used_g IS NOT NULL ORDER BY CASE status WHEN 'approved' THEN 0 ELSE 1 END LIMIT 1`,
    ).bind(date).first<{ status: string; grams: number }>();
    return { ...empty, used: row ? { grams: row.grams, approved: row.status === 'approved' } : null };
  }
  return empty;
}

export function checkRange(from: string, to: string) {
  if (!isIsoDate(from) || !isIsoDate(to) || from > to || from < MIN_DATE) throw badRequest('Некорректный период.');
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days > MAX_RANGE_DAYS) throw badRequest(`Период не длиннее ${MAX_RANGE_DAYS} дней.`);
}

export async function metrics(db: D1Database, user: SessionUser, from: string, to: string): Promise<Metrics> {
  checkRange(from, to);
  const showProduction = can(user.grants, 'view', 'production');
  const showFinance = can(user.grants, 'view', 'finance');
  const showSales = can(user.grants, 'view', 'sales');
  const showWarehouse = can(user.grants, 'view', 'warehouse');
  if (!showProduction && !showFinance && !showSales && !showWarehouse) throw forbidden('У вас нет доступа к показателям.');
  let production = null;
  let finance = null;
  let sales = null;
  let warehouse = null;
  if (showProduction) {
    const [rows, plans, lines] = await Promise.all([productionRows(db, from, to), loadPlans(db, to), loadPlanLines(db, to)]);
    production = productionMetrics(from, to, rows, plans);
    if (lines.length) {
      const reported = new Set(production.days.filter(d => d.reported).map(d => d.date));
      production.planByItem = planByItem(from, to, plans, lines, reported, await itemFacts(db, from, to));
    }
  }
  if (showFinance) {
    const openings = await loadOpenings(db, to);
    const latest = openings.reduce<string | null>((m, o) => (m === null || o.date > m ? o.date : m), null);
    // The balance needs every day since the opening date, not only the visible period.
    const start = latest && latest < from ? latest : from;
    finance = financeMetrics(from, to, await financeRows(db, start, to), openings);
  }
  if (showSales) {
    const [rows, byItem] = await Promise.all([salesRows(db, from, to), salesByItem(db, from, to)]);
    sales = salesMetrics(from, to, rows, byItem);
  }
  if (showWarehouse) warehouse = await warehouseLedger(db, from, to);
  const rawCheck = production && warehouse ? rawMaterialCheck(production.days, warehouse.days) : null;
  return { from, to, production, finance, sales, warehouse, rawCheck };
}

/** Output and sales per product and day; each part only for people who see that department's numbers. */
export async function itemDays(db: D1Database, user: SessionUser, from: string, to: string): Promise<ItemDays> {
  checkRange(from, to);
  const showProduction = can(user.grants, 'view', 'production');
  const showSales = can(user.grants, 'view', 'sales');
  if (!showProduction && !showSales) throw forbidden('У вас нет доступа к показателям.');
  const production = showProduction ? await itemFacts(db, from, to) : [];
  const sales = showSales ? (await db.prepare(
    `SELECT r.date, l.item_id AS itemId, COALESCE(SUM(l.pieces), 0) AS pieces,
       CASE WHEN SUM(CASE WHEN l.amount_tiyn IS NULL THEN 1 ELSE 0 END) = 0 THEN SUM(l.amount_tiyn) END AS revenueTiyn
     FROM reports r JOIN sales_lines l ON l.report_id = r.id
     WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date BETWEEN ? AND ?
     GROUP BY r.date, l.item_id`,
  ).bind(from, to).all<ItemDays['sales'][number]>()).results : [];
  const used = new Set([...production, ...sales].map(r => r.itemId));
  const { results } = await db.prepare(
    `SELECT i.id AS itemId, i.name, i.variant, (SELECT updated_at FROM item_photos WHERE item_id = i.id) AS photo FROM items i WHERE i.kind = 'finished'`,
  ).all<{ itemId: string; name: string; variant: string | null; photo: string | null }>();
  return {
    items: results.filter(r => used.has(r.itemId)).map(r => ({ itemId: r.itemId, label: lineLabel(r), photo: r.photo })),
    production, sales,
  };
}

// ---------- settings ----------

export const mayPlan = (u: SessionUser) => isAdmin(u.grants) || isCompanyReviewer(u.grants);
export const mayOpening = (u: SessionUser) => mayPlan(u) || can(u.grants, 'review', 'finance');

/** The plan is for everyone; opening cash balances only for people who may see the company's money. */
export async function listSettings(db: D1Database, user: SessionUser) {
  const [plans, lines, openings] = await db.batch([
    db.prepare(`SELECT p.effective_from AS effectiveFrom, p.daily_pieces AS dailyPieces, u.name AS setByName, p.set_at AS setAt
      FROM plans p LEFT JOIN users u ON u.id = p.set_by ORDER BY p.effective_from DESC`),
    db.prepare(`${PLAN_LINES_SQL} ORDER BY pl.effective_from, pl.position`),
    db.prepare(`SELECT c.date, c.amount_tiyn AS amountTiyn, u.name AS setByName, c.set_at AS setAt
      FROM cash_openings c LEFT JOIN users u ON u.id = c.set_by ORDER BY c.date DESC`),
  ]);
  const byVersion = new Map<string, PlanLine[]>();
  for (const r of lines.results as unknown as PlanLineDbRow[]) {
    byVersion.set(r.effectiveFrom, [...(byVersion.get(r.effectiveFrom) ?? []),
      { itemId: r.itemId, label: lineLabel(r), dailyPieces: r.dailyPieces, mgPerPiece: r.mgPerPiece, photo: r.photo }]);
  }
  return {
    plans: (plans.results as unknown as Omit<PlanEntry, 'lines'>[]).map(p => ({ ...p, lines: byVersion.get(p.effectiveFrom) ?? [] })) as PlanEntry[],
    openings: mayOpening(user) || can(user.grants, 'view', 'finance') ? openings.results as unknown as CashOpening[] : [],
  };
}

/**
 * A plan from a date: either products with pieces per day (the total is their sum) or, as before, one total.
 * Saving again for the same date replaces that version, products included.
 */
export async function setPlan(db: D1Database, user: SessionUser, input: z.infer<typeof planBodySchema>) {
  if (!mayPlan(user)) throw forbidden('План задаёт руководитель или администратор.');
  const { effectiveFrom } = input;
  if (!isIsoDate(effectiveFrom) || effectiveFrom < MIN_DATE) throw badRequest('Некорректная дата начала действия плана.');
  const lines = input.lines ?? [];
  if (new Set(lines.map(l => l.itemId)).size !== lines.length) throw badRequest('Один и тот же товар указан в плане дважды.');
  const items = await getItems(db, lines.map(l => l.itemId));
  for (const l of lines) {
    const item = items.get(l.itemId);
    if (!item || item.kind !== 'finished') throw badRequest('В план можно включить только готовую продукцию из номенклатуры.');
    if (item.status !== 'active') throw badRequest(`«${item.name}» в архиве — верните позицию из архива или выберите другую.`);
  }
  const total = input.lines ? (lines.length ? lines.reduce((s, l) => s + l.dailyPieces, 0) : null) : (input.dailyPieces ?? null);
  const label = (id: string) => { const i = items.get(id)!; return i.variant ? `${i.name} · ${i.variant}` : i.name; };
  const detail = lines.length
    ? `с ${effectiveFrom}: ${lines.map(l => `${label(l.itemId)} — ${l.dailyPieces} шт.`).join('; ')} (итого ${total} шт./день)`
    : `с ${effectiveFrom}: ${total ?? 'без плана'} шт./день`;
  await db.batch([
    db.prepare(`INSERT INTO plans (effective_from, daily_pieces, set_by, set_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(effective_from) DO UPDATE SET daily_pieces = excluded.daily_pieces, set_by = excluded.set_by, set_at = excluded.set_at`)
      .bind(effectiveFrom, total, user.id, nowIso()),
    db.prepare('DELETE FROM plan_lines WHERE effective_from = ?').bind(effectiveFrom),
    ...lines.map((l, i) => db.prepare('INSERT INTO plan_lines (effective_from, item_id, daily_pieces, position) VALUES (?, ?, ?, ?)')
      .bind(effectiveFrom, l.itemId, l.dailyPieces, i)),
    eventStatement(db, user, 'settings', 'plan', 'План выпуска', detail),
  ]);
}

export async function setOpening(db: D1Database, user: SessionUser, date: string, amountTiyn: number) {
  if (!mayOpening(user)) throw forbidden('Начальный остаток задаёт руководитель, финансовый проверяющий или администратор.');
  if (!isIsoDate(date) || date < MIN_DATE) throw badRequest('Некорректная дата остатка.');
  await db.batch([
    db.prepare(`INSERT INTO cash_openings (date, amount_tiyn, set_by, set_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET amount_tiyn = excluded.amount_tiyn, set_by = excluded.set_by, set_at = excluded.set_at`)
      .bind(date, amountTiyn, user.id, nowIso()),
    eventStatement(db, user, 'settings', 'opening', 'Начальный остаток денег', `на начало ${date}: ${amountTiyn} тиын`),
  ]);
}
