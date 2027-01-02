// «Как обычно или нет»: a report waiting for review next to this department's own approved days.
// It never says that a number is wrong — only that it differs from what is usual, and by how much.
import type { Dept } from './depts';
import type { ReportCheck, ReportChecks } from './types';

/** Fewer approved working days than this say nothing about a usual day. */
export const MIN_USUAL_DAYS = 7;
/** The usual level is taken from this many nearest approved working days. */
export const USUAL_DAYS = 30;
/** Issued by the warehouse and used by production may differ by this share without a remark. */
const RAW_TOLERANCE = 0.05;

export interface DayFacts {
  id: string;
  date: string;
  noActivity: boolean;
  pieces?: number | null;
  defect?: number | null;
  rawG?: number | null;
  revenueTiyn?: number | null;
  priceTiyn?: number | null;
  inflowTiyn?: number | null;
  outflowTiyn?: number | null;
  issuedG?: number | null;
}

/** Between the 10th and the 90th percentile: one strange day does not widen what is usual. */
export function usualRange(values: number[]): { low: number; high: number } | null {
  if (values.length < MIN_USUAL_DAYS) return null;
  const s = [...values].sort((a, b) => a - b);
  return { low: s[Math.floor((s.length - 1) * 0.1)], high: s[Math.ceil((s.length - 1) * 0.9)] };
}

interface Rule {
  key: string;
  label: string;
  kind: ReportCheck['kind'];
  of: (d: DayFacts) => number | null | undefined;
  /** How far outside the usual range is worth a look: a share of the border. */
  over: number | null;
  under: number | null;
  /** …and at least this much, so that 0,2% instead of 0,1% is not a remark. */
  least?: number;
}

const defectPct = (d: DayFacts) => (d.defect == null || !d.pieces ? null : (d.defect / d.pieces) * 100);

const RULES: Partial<Record<Dept, Rule[]>> = {
  production: [
    { key: 'pieces', label: 'Выпуск', kind: 'pieces', of: d => d.pieces, over: 0.15, under: 0.15 },
    { key: 'defect', label: 'Брак', kind: 'pct', of: defectPct, over: 0.15, under: null, least: 0.5 },
    { key: 'raw', label: 'Сырьё в работу', kind: 'kg', of: d => d.rawG, over: 0.15, under: 0.15 },
  ],
  sales: [
    { key: 'revenue', label: 'Выручка', kind: 'money', of: d => d.revenueTiyn, over: 0.15, under: 0.15 },
    { key: 'pieces', label: 'Продано', kind: 'pieces', of: d => d.pieces, over: 0.15, under: 0.15 },
    { key: 'price', label: 'Средняя цена за штуку', kind: 'money', of: d => d.priceTiyn, over: 0.15, under: 0.15 },
  ],
  // Payments are uneven by nature: only a sum far above the usual one is worth a look (an extra zero, a big bill).
  finance: [
    { key: 'inflow', label: 'Поступило', kind: 'money', of: d => d.inflowTiyn, over: 0.5, under: null },
    { key: 'outflow', label: 'Выплачено', kind: 'money', of: d => d.outflowTiyn, over: 0.5, under: null },
  ],
  warehouse: [
    { key: 'issued', label: 'Выдано в цех', kind: 'kg', of: d => d.issuedG, over: 0.15, under: 0.15 },
  ],
};

/** The nearest approved working days around the report, its own date excluded. */
function neighbours(date: string, approved: DayFacts[]): DayFacts[] {
  const at = Date.parse(date);
  return approved.filter(d => !d.noActivity && d.date !== date)
    .sort((a, b) => Math.abs(Date.parse(a.date) - at) - Math.abs(Date.parse(b.date) - at) || (a.date < b.date ? -1 : 1))
    .slice(0, USUAL_DAYS);
}

/**
 * `otherRawG` — the same raw material seen by the neighbouring department that day: issued by the warehouse
 * for a production report, used by production for a warehouse report.
 */
export function checkReport(dept: Dept, report: DayFacts, approved: DayFacts[], otherRawG: number | null, low: Array<{ label: string; stockG: number; minG: number }>): ReportChecks {
  const near = neighbours(report.date, approved);
  const enough = near.length >= MIN_USUAL_DAYS;
  const checks: ReportCheck[] = [];
  if (!report.noActivity) {
    for (const rule of RULES[dept] ?? []) {
      const value = rule.of(report);
      if (value == null) continue;
      const usual = usualRange(near.map(rule.of).filter((v): v is number => v != null));
      const far = (diff: number) => diff > (rule.least ?? 0);
      const state = !usual ? 'unknown'
        : rule.over !== null && value > usual.high * (1 + rule.over) && far(value - usual.high) ? 'high'
          : rule.under !== null && value < usual.low * (1 - rule.under) && far(usual.low - value) ? 'low' : 'ok';
      checks.push({ key: rule.key, label: rule.label, kind: rule.kind, value, low: usual?.low ?? null, high: usual?.high ?? null, state, otherG: null });
    }
    const raw = checks.find(c => c.key === (dept === 'production' ? 'raw' : 'issued'));
    if (raw && (dept === 'production' || dept === 'warehouse') && otherRawG !== null
      && Math.abs(raw.value - otherRawG) > Math.max(raw.value, otherRawG) * RAW_TOLERANCE) {
      raw.otherG = otherRawG;
    }
  }
  for (const m of low) {
    checks.push({ key: `stock:${m.label}`, label: `Остаток: ${m.label}`, kind: 'kg', value: m.stockG, low: m.minG, high: null, state: 'min', otherG: null });
  }
  return { id: report.id, days: near.length, enough, checks, flags: checks.filter(isFlag).length };
}

export const isFlag = (c: ReportCheck) => c.state === 'high' || c.state === 'low' || c.state === 'min' || c.otherG !== null;
