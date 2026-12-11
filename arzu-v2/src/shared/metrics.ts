// The single definition of every dashboard number. Runs on the server only;
// the browser receives the result and draws it.
//
// Rules:
//  * only approved reports count;
//  * a day without an approved report is "unknown" (null), never zero;
//  * "no activity" on an approved report is a known zero;
//  * flows (output, money in/out) are summed; the cash balance is a stock and is
//    carried forward from a dated opening balance, never summed.

import { daysInRange } from './dates';
import type {
  CashBalance, Coverage, FinanceDay, FinanceMetrics, MaterialStock, PlanItemProgress, ProductionDay, ProductionMetrics, RawCheck, SalesByItem,
  SalesDay, SalesMetrics, StockDiscrepancy, WarehouseDay, WarehouseMetrics,
} from './types';

export interface ProductionRow {
  date: string;
  noActivity: boolean;
  defectPieces: number | null;
  rawUsedG: number | null;
  pieces: number;
  weightMg: number;
  piecesWithoutWeight: number;
}

export interface FinanceRow {
  date: string;
  noActivity: boolean;
  inflowTiyn: number;
  outflowTiyn: number;
  opexTiyn: number;
  transferTiyn: number;
}

export interface PlanRow { effectiveFrom: string; dailyPieces: number | null }
export interface PlanLineRow { effectiveFrom: string; itemId: string; label: string; photo: string | null; dailyPieces: number }
export interface ItemFactRow { date: string; itemId: string; pieces: number }
export interface OpeningRow { date: string; amountTiyn: number }

function coverage(days: string[], reported: Set<string>): Coverage {
  const missingDates = days.filter(d => !reported.has(d));
  return { expected: days.length, approved: days.length - missingDates.length, missingDates };
}

/** Plan in force on a date: the latest entry whose effectiveFrom ≤ date. */
function planRowOn(plans: PlanRow[], date: string): PlanRow | null {
  let found: PlanRow | null = null;
  for (const p of plans) if (p.effectiveFrom <= date && (!found || p.effectiveFrom > found.effectiveFrom)) found = p;
  return found;
}

export function planOn(plans: PlanRow[], date: string): number | null {
  const found = planRowOn(plans, date);
  return found ? found.dailyPieces : null;
}

const sumOrNull = (values: Array<number | null>, anyReported: boolean) =>
  anyReported ? values.reduce<number>((s, v) => s + (v ?? 0), 0) : null;

export function productionMetrics(from: string, to: string, rows: ProductionRow[], plans: PlanRow[]): ProductionMetrics {
  const days = daysInRange(from, to);
  const byDate = new Map(rows.map(r => [r.date, r]));
  const out: ProductionDay[] = days.map(date => {
    const r = byDate.get(date);
    const plan = planOn(plans, date);
    if (!r) return { date, reported: false, produced: null, defect: null, rawUsedG: null, weightMg: null, plan };
    return {
      date,
      reported: true,
      produced: r.noActivity ? 0 : r.pieces,
      defect: r.noActivity ? 0 : r.defectPieces,
      rawUsedG: r.noActivity ? 0 : r.rawUsedG,
      weightMg: r.noActivity ? 0 : r.weightMg,
      plan,
    };
  });
  const reported = out.filter(d => d.reported);
  const any = reported.length > 0;
  const produced = sumOrNull(reported.map(d => d.produced), any);
  const defect = sumOrNull(reported.map(d => d.defect), any);
  const piecesWithoutWeight = rows.reduce((s, r) => s + (r.noActivity ? 0 : r.piecesWithoutWeight), 0);

  const planned = out.filter(d => d.plan !== null);
  const planAllDays = planned.length ? planned.reduce((s, d) => s + (d.plan ?? 0), 0) : null;
  const plannedReported = reported.filter(d => d.plan !== null);
  const planReportedDays = plannedReported.length ? plannedReported.reduce((s, d) => s + (d.plan ?? 0), 0) : null;
  const factOnPlannedDays = plannedReported.reduce((s, d) => s + (d.produced ?? 0), 0);

  return {
    coverage: coverage(days, new Set(reported.map(d => d.date))),
    produced,
    defect,
    defectRatePct: produced && defect !== null ? Math.round((defect / produced) * 1000) / 10 : null,
    rawUsedG: sumOrNull(reported.map(d => d.rawUsedG), any),
    weightKnownMg: sumOrNull(reported.map(d => d.weightMg), any),
    piecesWithoutWeight,
    planAllDays,
    planReportedDays,
    planFactPct: planReportedDays ? Math.round((factOnPlannedDays / planReportedDays) * 1000) / 10 : null,
    planByItem: [],
    days: out,
  };
}

/**
 * Plan by product over a period. Each day counts the products of the plan in force that day; output is
 * compared only on days with an approved report (a day without a report is unknown, not zero).
 */
export function planByItem(
  from: string, to: string, plans: PlanRow[], lines: PlanLineRow[], reported: ReadonlySet<string>, facts: ItemFactRow[],
): PlanItemProgress[] {
  const fact = new Map<string, number>();
  for (const f of facts) fact.set(`${f.date}|${f.itemId}`, (fact.get(`${f.date}|${f.itemId}`) ?? 0) + f.pieces);
  const byVersion = new Map<string, PlanLineRow[]>();
  for (const l of lines) byVersion.set(l.effectiveFrom, [...(byVersion.get(l.effectiveFrom) ?? []), l]);
  const out = new Map<string, PlanItemProgress>();
  for (const date of daysInRange(from, to)) {
    const version = planRowOn(plans, date);
    if (!version) continue;
    for (const l of byVersion.get(version.effectiveFrom) ?? []) {
      const row = out.get(l.itemId) ?? { itemId: l.itemId, label: l.label, photo: l.photo, plannedAllDays: 0, plannedReportedDays: 0, produced: 0, pct: null };
      row.plannedAllDays += l.dailyPieces;
      if (reported.has(date)) {
        row.plannedReportedDays += l.dailyPieces;
        row.produced += fact.get(`${date}|${l.itemId}`) ?? 0;
      }
      out.set(l.itemId, row);
    }
  }
  return [...out.values()].map(r => ({ ...r, pct: r.plannedReportedDays ? Math.round((r.produced / r.plannedReportedDays) * 1000) / 10 : null }));
}

/**
 * Balance at the end of `asOf` = opening (start of its date) + Σ(in − out) for every
 * day from the opening date to `asOf`. Unknown if any of those days lacks an
 * approved finance report. Internal transfers do not change the company total.
 */
export function cashBalance(asOf: string, rows: FinanceRow[], openings: OpeningRow[]): {
  balance: CashBalance; byDate: Map<string, number>;
} {
  const byDate = new Map<string, number>();
  const opening = openings
    .filter(o => o.date <= asOf)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!opening) {
    return {
      balance: { valueTiyn: null, asOf, openingDate: null, reason: 'Не задан начальный остаток денег.', lastKnownTiyn: null, lastKnownDate: null },
      byDate,
    };
  }
  const rowsByDate = new Map(rows.map(r => [r.date, r]));
  let running = opening.amountTiyn;
  let missing = 0;
  let lastKnownDate: string | null = null;
  for (const date of daysInRange(opening.date, asOf)) {
    const r = rowsByDate.get(date);
    if (!r) { missing += 1; continue; }
    if (missing) continue;
    running += r.noActivity ? 0 : r.inflowTiyn - r.outflowTiyn;
    byDate.set(date, running);
    lastKnownDate = date;
  }
  const lastKnownTiyn = lastKnownDate ? running : null;
  if (missing) {
    return {
      balance: {
        valueTiyn: null, asOf, openingDate: opening.date,
        reason: `Нет подтверждённых финансовых отчётов за ${missing} дн. после начального остатка.`,
        lastKnownTiyn, lastKnownDate,
      },
      byDate,
    };
  }
  return { balance: { valueTiyn: running, asOf, openingDate: opening.date, reason: null, lastKnownTiyn, lastKnownDate }, byDate };
}

export function financeMetrics(from: string, to: string, rows: FinanceRow[], openings: OpeningRow[]): FinanceMetrics {
  const days = daysInRange(from, to);
  const byDate = new Map(rows.map(r => [r.date, r]));
  const { balance, byDate: balances } = cashBalance(to, rows, openings);
  const out: FinanceDay[] = days.map(date => {
    const r = byDate.get(date);
    const bal = balances.get(date) ?? null;
    if (!r) return { date, reported: false, inflow: null, outflow: null, balance: bal };
    return {
      date, reported: true,
      inflow: r.noActivity ? 0 : r.inflowTiyn,
      outflow: r.noActivity ? 0 : r.outflowTiyn,
      balance: bal,
    };
  });
  const inRange = rows.filter(r => r.date >= from && r.date <= to);
  const any = inRange.length > 0;
  const total = (pick: (r: FinanceRow) => number) =>
    any ? inRange.reduce((s, r) => s + (r.noActivity ? 0 : pick(r)), 0) : null;
  const inflowTiyn = total(r => r.inflowTiyn);
  const outflowTiyn = total(r => r.outflowTiyn);
  return {
    coverage: coverage(days, new Set(inRange.map(r => r.date))),
    inflowTiyn,
    outflowTiyn,
    opexTiyn: total(r => r.opexTiyn),
    transferTiyn: total(r => r.transferTiyn),
    netTiyn: inflowTiyn !== null && outflowTiyn !== null ? inflowTiyn - outflowTiyn : null,
    balance,
    days: out,
  };
}

// ---------------- sales ----------------

export interface SalesRow {
  date: string;
  noActivity: boolean;
  pieces: number;
  weightMg: number;
  piecesWithoutWeight: number;
  revenueTiyn: number;
}

/** Revenue is what was sold (sales report); money received is a separate figure (finance). */
export function salesMetrics(from: string, to: string, rows: SalesRow[], byItem: SalesByItem[]): SalesMetrics {
  const days = daysInRange(from, to);
  const byDate = new Map(rows.map(r => [r.date, r]));
  const out: SalesDay[] = days.map(date => {
    const r = byDate.get(date);
    if (!r) return { date, reported: false, soldPieces: null, revenueTiyn: null };
    return { date, reported: true, soldPieces: r.noActivity ? 0 : r.pieces, revenueTiyn: r.noActivity ? 0 : r.revenueTiyn };
  });
  const inRange = rows.filter(r => r.date >= from && r.date <= to);
  const any = inRange.length > 0;
  const total = (pick: (r: SalesRow) => number) => (any ? inRange.reduce((s, r) => s + (r.noActivity ? 0 : pick(r)), 0) : null);
  return {
    coverage: coverage(days, new Set(inRange.map(r => r.date))),
    soldPieces: total(r => r.pieces),
    soldWeightMg: total(r => r.weightMg),
    piecesWithoutWeight: inRange.reduce((s, r) => s + (r.noActivity ? 0 : r.piecesWithoutWeight), 0),
    revenueTiyn: total(r => r.revenueTiyn),
    days: out,
    byItem,
  };
}

// ---------------- warehouse ----------------

/** One approved warehouse report line (itemId null = report without lines, e.g. "no activity"). */
export interface WarehouseMove {
  date: string;
  itemId: string | null;
  receivedG: number | null;
  issuedG: number | null;
  countedG: number | null;
}

export interface MaterialInfo { itemId: string; label: string; minStockG: number | null }

/**
 * Book stock per material is a ledger, not a typed number:
 *   end of day = previous end + received − issued;
 *   a physical count replaces the book value, and the difference is a discrepancy.
 * The book is unknown until the first count, and becomes unknown again after any day
 * without an approved warehouse report, until the next count.
 * `start` must be on or before the latest count before `from` so baselines are found.
 */
export function warehouseMetrics(
  from: string, to: string, start: string, moves: WarehouseMove[], materials: MaterialInfo[],
): WarehouseMetrics {
  const reported = new Set(moves.map(m => m.date));
  const byDay = new Map<string, Map<string, WarehouseMove>>();
  const seen = new Map<string, MaterialInfo>(materials.map(m => [m.itemId, m]));
  for (const m of moves) {
    if (!m.itemId) continue;
    if (!byDay.has(m.date)) byDay.set(m.date, new Map());
    byDay.get(m.date)!.set(m.itemId, m);
  }
  const ledgerDays = daysInRange(start < from ? start : from, to);
  const discrepancies: StockDiscrepancy[] = [];
  const stockByDay = new Map<string, Map<string, number | null>>();
  const result: MaterialStock[] = [];

  for (const info of seen.values()) {
    let book: number | null = null;
    let lastKnownG: number | null = null;
    let lastKnownDate: string | null = null;
    let everCounted = false;
    let gapDays = 0;
    for (const date of ledgerDays) {
      if (!reported.has(date)) {
        if (book !== null || everCounted) gapDays += 1;
        book = null;
      } else {
        const mv = byDay.get(date)?.get(info.itemId);
        if (book !== null) book += (mv?.receivedG ?? 0) - (mv?.issuedG ?? 0);
        if (mv?.countedG !== null && mv?.countedG !== undefined) {
          if (book !== null && date >= from) {
            discrepancies.push({ date, itemId: info.itemId, label: info.label, bookG: book, countedG: mv.countedG, diffG: mv.countedG - book });
          }
          book = mv.countedG;
          everCounted = true;
          gapDays = 0;
        }
        if (book !== null) { lastKnownG = book; lastKnownDate = date; }
      }
      if (date >= from) {
        if (!stockByDay.has(date)) stockByDay.set(date, new Map());
        stockByDay.get(date)!.set(info.itemId, book);
      }
    }
    result.push({
      itemId: info.itemId, label: info.label, stockG: book, lastKnownG, lastKnownDate, minStockG: info.minStockG,
      belowMin: book !== null && info.minStockG !== null ? book < info.minStockG : null,
      reason: book !== null ? null
        : !everCounted ? 'Ещё не было пересчёта — остаток неизвестен.'
          : `Нет подтверждённого отчёта склада за ${gapDays} дн. после пересчёта.`,
    });
  }

  // Materials that have ever been counted make up the total; it is known only if all of them are.
  const tracked = result.filter(m => m.lastKnownDate !== null || m.stockG !== null);
  const days = daysInRange(from, to);
  const out: WarehouseDay[] = days.map(date => {
    const dayMoves = moves.filter(m => m.date === date);
    const isReported = reported.has(date);
    const stocks = tracked.map(m => stockByDay.get(date)?.get(m.itemId) ?? null);
    return {
      date, reported: isReported,
      receivedG: isReported ? dayMoves.reduce((s, m) => s + (m.receivedG ?? 0), 0) : null,
      issuedG: isReported ? dayMoves.reduce((s, m) => s + (m.issuedG ?? 0), 0) : null,
      stockG: tracked.length && stocks.every(v => v !== null) ? stocks.reduce<number>((s, v) => s + (v ?? 0), 0) : null,
    };
  });
  const reportedInRange = out.filter(d => d.reported);
  const any = reportedInRange.length > 0;
  const inPeriod = discrepancies;
  return {
    coverage: coverage(days, new Set(reportedInRange.map(d => d.date))),
    receivedG: any ? reportedInRange.reduce((s, d) => s + (d.receivedG ?? 0), 0) : null,
    issuedG: any ? reportedInRange.reduce((s, d) => s + (d.issuedG ?? 0), 0) : null,
    discrepancyG: inPeriod.length ? inPeriod.reduce((s, d) => s + d.diffG, 0) : null,
    discrepancies: inPeriod,
    materials: result.sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    totalStockG: tracked.length && tracked.every(m => m.stockG !== null) ? tracked.reduce((s, m) => s + (m.stockG ?? 0), 0) : null,
    days: out,
  };
}

/** Compare raw material issued by the warehouse with what production reports it used, on days both reported. */
export function rawMaterialCheck(production: ProductionDay[], warehouse: WarehouseDay[]): RawCheck | null {
  const wh = new Map(warehouse.filter(d => d.reported).map(d => [d.date, d.issuedG ?? 0]));
  let days = 0;
  let issuedG = 0;
  let usedG = 0;
  for (const p of production) {
    if (!p.reported || p.rawUsedG === null || !wh.has(p.date)) continue;
    days += 1;
    issuedG += wh.get(p.date)!;
    usedG += p.rawUsedG;
  }
  return days ? { days, issuedG, usedG, diffG: issuedG - usedG } : null;
}
