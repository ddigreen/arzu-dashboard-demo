// «Сводка» for one product: the same days, with output and sales of that product only.
import { MIN_USUAL_DAYS, USUAL_DAYS } from './checks';
import type { ItemDays, Metrics, PlanEntry } from './types';

/** Pieces per day planned for one product on a date; null when the plan of that day does not name it. */
function planFor(plans: PlanEntry[], itemId: string, date: string): number | null {
  let current: PlanEntry | null = null;
  for (const p of plans) if (p.effectiveFrom <= date && (!current || p.effectiveFrom > current.effectiveFrom)) current = p;
  return current?.lines.find(l => l.itemId === itemId)?.dailyPieces ?? null;
}

/**
 * Days without an approved report stay gaps; a reported day without this product is a real zero.
 * Money and raw material are not kept per product, so those two departments are left as they are.
 */
export function metricsOfItem(m: Metrics, items: ItemDays, itemId: string, plans: PlanEntry[]): Metrics {
  const made = new Map(items.production.filter(r => r.itemId === itemId).map(r => [r.date, r.pieces]));
  const sold = new Map(items.sales.filter(r => r.itemId === itemId).map(r => [r.date, r]));
  const production = m.production && (() => {
    const days = m.production.days.map(d => ({
      ...d, produced: d.reported ? made.get(d.date) ?? 0 : null, defect: null, rawUsedG: null, weightMg: null, plan: planFor(plans, itemId, d.date),
    }));
    const reported = days.filter(d => d.reported);
    const planned = reported.reduce((s, d) => s + (d.plan ?? 0), 0);
    const produced = reported.length ? reported.reduce((s, d) => s + (d.produced ?? 0), 0) : null;
    return {
      ...m.production, days, produced, defect: null, defectRatePct: null, rawUsedG: null,
      planFactPct: planned > 0 && produced !== null ? (produced / planned) * 100 : null,
    };
  })();
  const sales = m.sales && (() => {
    const days = m.sales.days.map(d => {
      const r = sold.get(d.date);
      // Sold, but the sum was written for the whole day (days moved from v17): the money of one product is unknown.
      return { ...d, soldPieces: d.reported ? r?.pieces ?? 0 : null, revenueTiyn: !d.reported ? null : r ? r.revenueTiyn : 0 };
    });
    const reported = days.filter(d => d.reported);
    return {
      ...m.sales, days,
      soldPieces: reported.length ? reported.reduce((s, d) => s + (d.soldPieces ?? 0), 0) : null,
      revenueTiyn: reported.length && reported.every(d => d.revenueTiyn !== null) ? reported.reduce((s, d) => s + (d.revenueTiyn ?? 0), 0) : null,
    };
  })();
  return { ...m, production, sales };
}

/**
 * A usual day around `date`: the middle value of the nearest working days, the day itself excluded.
 * Null while there are too few of them to compare with.
 */
export function usualValue(date: string, days: Array<{ date: string; value: number | null }>): number | null {
  const away = (d: string) => Math.abs(Date.parse(d) - Date.parse(date));
  const s = days.filter((d): d is { date: string; value: number } => d.value !== null && d.value > 0 && d.date !== date)
    .sort((a, b) => away(a.date) - away(b.date)).slice(0, USUAL_DAYS).map(d => d.value).sort((a, b) => a - b);
  return s.length < MIN_USUAL_DAYS ? null : s[Math.floor(s.length / 2)];
}
