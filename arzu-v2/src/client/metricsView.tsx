// Shared by «Сводка» and the department pages: how numbers are written, compared and drawn.
// Every chart has one scale; the second measure of a department (stock, balance, pieces) is a
// separate view of the same chart, not a second axis.
import { useCallback, useEffect, useState } from 'react';
import type { Dept } from '../shared/depts';
import { addDays, formatDateLong, formatDateShort } from '../shared/dates';
import { formatCount, formatMgAsKg } from '../shared/numbers';
import type { Coverage, Metrics } from '../shared/types';
import { api, errorText } from './api';
import { COLORS, SECTION } from './components/Chart';
import { type Range, spanDays } from './components/Period';
import { kg, pct, pieces, roundKg, roundTiyn, shortTiyn, tiyn } from './format';

export * from './format';

const covered = (c: Coverage | undefined) => !!c && c.expected > 0 && c.approved / c.expected >= 0.8;

/**
 * Change against the previous period of the same length. Shown only when both periods are at least
 * 80% covered by approved reports: otherwise "+500%" would only mean "fewer reports back then".
 */
export function change(cur: number | null | undefined, prev: number | null | undefined, covCur?: Coverage, covPrev?: Coverage): { text: string; up: boolean } | null {
  if ((covCur || covPrev) && !(covered(covCur) && covered(covPrev))) return null;
  if (cur === null || cur === undefined || prev === null || prev === undefined || prev === 0) return null;
  const v = ((cur - prev) / Math.abs(prev)) * 100;
  if (!Number.isFinite(v)) return null;
  const rounded = Math.round(v);
  return { text: `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}%`, up: rounded >= 0 };
}

/** The numbers of the period and of the same number of days just before it. */
export function useMetrics(range: Range, dataVersion: number) {
  const [state, setState] = useState<{ cur: Metrics | null; prev: Metrics | null; error: string | null }>({ cur: null, prev: null, error: null });
  const load = useCallback(async () => {
    const n = spanDays(range.from, range.to);
    const prevTo = addDays(range.from, -1);
    try {
      const [cur, prev] = await Promise.all([
        api.get<Metrics>(`/metrics?from=${range.from}&to=${range.to}`),
        api.get<Metrics>(`/metrics?from=${addDays(prevTo, -(n - 1))}&to=${prevTo}`).catch(() => null),
      ]);
      setState({ cur, prev, error: null });
    } catch (e) { setState(s => ({ ...s, error: errorText(e) })); }
  }, [range.from, range.to]);
  useEffect(() => { void load(); }, [load, dataVersion]);
  return { ...state, reload: () => void load() };
}

// ---------------- charts ----------------

export interface ChartView {
  key: string;
  label: string;
  /** The label where the department is already named and the room is small. */
  short?: string;
  /** Read out by screen readers. */
  description: string;
  /** `at` is the short value of one day for the legend, null when that day has none. */
  series: Array<{ key: string; label: string; color: string; line?: boolean; at: (index: number) => string | null }>;
  /** One more fact about the day next to the legend: pieces next to money. */
  note?: (index: number) => string | null;
  /** `hidden` series are left out; `compact` is the small chart of «Сводка». */
  option: (hidden: ReadonlySet<string>, compact: boolean) => Record<string, unknown>;
}

const count = (v: number) => Math.abs(v).toLocaleString('ru-RU');
const kgAxis = (g: number) => Math.abs(Math.round(g / 1000)).toLocaleString('ru-RU');
const moneyAxis = (v: number) => {
  const t = Math.abs(v) / 100;
  return t >= 1e6 ? `${(t / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн` : t >= 1e3 ? `${Math.round(t / 1e3)} тыс` : String(Math.round(t));
};
const NO_REPORT = 'Нет подтверждённого отчёта';
const PICK = '<span style="opacity:.65">Нажмите, чтобы открыть отчёт</span>';

function base(dates: string[], tip: (i: number) => string[], axis: (v: number) => string, compact: boolean, unit: string) {
  return {
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true,
      formatter: (items: Array<{ dataIndex: number }>) => {
        const i = items[0]?.dataIndex ?? 0;
        return dates[i] ? [`<b>${formatDateLong(dates[i])}</b>`, ...tip(i), PICK].join('<br>') : '';
      },
    },
    legend: { show: false },
    grid: { left: 52, right: compact ? 8 : 16, top: compact ? 12 : 28, bottom: 24 },
    xAxis: {
      type: 'category', data: dates.map(formatDateShort), axisTick: { show: false },
      axisLine: { onZero: true, lineStyle: { color: COLORS.axis } }, axisLabel: { color: COLORS.muted, fontSize: 12, hideOverlap: true },
    },
    yAxis: {
      type: 'value', splitNumber: compact ? 3 : 5, name: compact ? undefined : unit, nameTextStyle: { color: COLORS.muted, align: 'right' },
      splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted, fontSize: 12, formatter: axis },
    },
  };
}
const up = [4, 4, 0, 0];
const down = [0, 0, 4, 4];
const bars = (name: string, color: string, data: Array<number | null>, extra: object = {}) => ({
  name, type: 'bar', data, barMaxWidth: 22, barCategoryGap: '30%', itemStyle: { color, borderRadius: up }, ...extra,
});
const line = (name: string, color: string, data: Array<number | null>) => ({
  name, type: 'line', data, showSymbol: data.filter(v => v !== null).length < 3, symbolSize: 8, connectNulls: false, lineStyle: { color: color, width: 2 }, itemStyle: { color: color },
});
const minus = (v: number | null) => (v === null ? null : v === 0 ? 0 : -v);

/** The views of one department's chart, the main one first. */
export function chartViews(dept: Dept, m: Metrics): ChartView[] {
  if (dept === 'production' && m.production) {
    const d = m.production.days;
    const dates = d.map(x => x.date);
    const tip = (i: number) => [
      ...(d[i].reported ? [`Выпуск: <b>${pieces(d[i].produced)}</b>`, ...(d[i].weightMg ? [`Вес: ${formatMgAsKg(d[i].weightMg!)}`] : []), `Брак: ${pieces(d[i].defect)}`] : [NO_REPORT]),
      ...(d[i].plan !== null ? [`План: ${pieces(d[i].plan)}`] : []),
    ];
    const hasPlan = d.some(x => x.plan !== null);
    const lastPlan = [...d].reverse().find(x => x.plan !== null)?.plan ?? null;
    return [
      {
        key: 'output', label: 'Выпуск', description: 'График выпуска по дням',
        series: [
          { key: 'produced', label: 'Выпуск', color: SECTION.production.main, at: i => (d[i].reported ? pieces(d[i].produced) : null) },
          ...(hasPlan ? [{
            key: 'plan', label: 'План', color: COLORS.muted, line: true,
            at: (i: number) => (!d[i].plan ? null : d[i].reported ? `${pct(Math.round(((d[i].produced ?? 0) / d[i].plan!) * 100))} плана` : `план ${pieces(d[i].plan)}`),
          }] : []),
        ],
        option: (hidden, compact) => ({
          ...base(dates, tip, count, compact, 'шт.'),
          series: [
            !hidden.has('produced') && bars('Выпуск', SECTION.production.main, d.map(x => x.produced)),
            hasPlan && !hidden.has('plan') && {
              name: 'План', type: 'line', step: 'middle', data: d.map(x => x.plan), showSymbol: false, lineStyle: { color: COLORS.muted, type: 'dashed', width: 1.5 }, itemStyle: { color: COLORS.muted },
              endLabel: compact || lastPlan === null ? undefined : { show: true, formatter: `План ${formatCount(lastPlan)}`, color: COLORS.muted, offset: [-70, -10] },
            },
          ].filter(Boolean),
        }),
      },
      {
        key: 'defect', label: 'Брак', description: 'График брака по дням', series: [{ key: 'defect', label: 'Брак', color: SECTION.production.main, at: i => (d[i].reported ? pieces(d[i].defect) : null) }],
        option: (_hidden, compact) => ({ ...base(dates, tip, count, compact, 'шт.'), series: [bars('Брак', SECTION.production.main, d.map(x => x.defect))] }),
      },
      {
        key: 'raw', label: 'Сырьё в работу', description: 'График расхода сырья по дням', series: [{ key: 'raw', label: 'Сырьё в работу', color: SECTION.production.main, at: i => (d[i].reported ? kg(d[i].rawUsedG) : null) }],
        option: (_hidden, compact) => ({
          ...base(dates, i => (d[i].reported ? [`Сырьё в работу: <b>${kg(d[i].rawUsedG)}</b>`] : [NO_REPORT]), kgAxis, compact, 'кг'),
          series: [bars('Сырьё в работу', SECTION.production.main, d.map(x => x.rawUsedG))],
        }),
      },
    ];
  }
  if (dept === 'sales' && m.sales) {
    const d = m.sales.days;
    const dates = d.map(x => x.date);
    const tip = (i: number) => (d[i].reported ? [`Выручка: <b>${tiyn(d[i].revenueTiyn)}</b>`, `Продано: <b>${pieces(d[i].soldPieces)}</b>`] : [NO_REPORT]);
    return [
      {
        key: 'revenue', label: 'Выручка', description: 'График выручки по дням', series: [{ key: 'revenue', label: 'Выручка по дням', color: SECTION.sales.main, at: i => (!d[i].reported ? null : d[i].revenueTiyn === null ? 'сумма не указана' : roundTiyn(d[i].revenueTiyn)) }],
        note: i => (d[i].reported ? pieces(d[i].soldPieces) : null),
        option: (_hidden, compact) => ({ ...base(dates, tip, moneyAxis, compact, '₸'), series: [bars('Выручка', SECTION.sales.main, d.map(x => x.revenueTiyn))] }),
      },
      {
        key: 'sold', label: 'Штуки', description: 'График проданных штук по дням', series: [{ key: 'sold', label: 'Продано, шт.', color: SECTION.sales.main, at: i => (d[i].reported ? pieces(d[i].soldPieces) : null) }],
        option: (_hidden, compact) => ({ ...base(dates, tip, count, compact, 'шт.'), series: [bars('Продано', SECTION.sales.main, d.map(x => x.soldPieces))] }),
      },
    ];
  }
  if (dept === 'finance' && m.finance) {
    const d = m.finance.days;
    const dates = d.map(x => x.date);
    const tip = (i: number) => [
      ...(d[i].reported ? [`Поступило: <b>${tiyn(d[i].inflow)}</b>`, `Выплачено: <b>${tiyn(d[i].outflow)}</b>`] : [NO_REPORT]),
      `Остаток на конец дня: ${d[i].balance === null ? 'неизвестен' : tiyn(d[i].balance)}`,
    ];
    return [
      {
        key: 'flow', label: 'Поступило и выплачено', description: 'График поступлений и выплат по дням',
        series: [
          { key: 'in', label: 'Поступило', color: SECTION.finance.main, at: i => (d[i].reported ? `+${shortTiyn(d[i].inflow)}` : null) },
          { key: 'out', label: 'Выплачено', color: SECTION.finance.light, at: i => (d[i].reported ? `−${shortTiyn(d[i].outflow)}` : null) },
        ],
        option: (hidden, compact) => ({
          ...base(dates, tip, moneyAxis, compact, '₸'),
          series: [
            !hidden.has('in') && bars('Поступило', SECTION.finance.main, d.map(x => x.inflow), { stack: 'flow' }),
            !hidden.has('out') && bars('Выплачено', SECTION.finance.light, d.map(x => minus(x.outflow)), { stack: 'flow', itemStyle: { color: SECTION.finance.light, borderRadius: down } }),
          ].filter(Boolean),
        }),
      },
      {
        key: 'balance', label: 'Остаток денег', short: 'Остаток', description: 'График остатка денег по дням', series: [{ key: 'balance', label: 'Остаток на конец дня', color: SECTION.finance.main, at: i => (d[i].balance === null ? null : roundTiyn(d[i].balance)) }],
        option: (_hidden, compact) => ({ ...base(dates, tip, moneyAxis, compact, '₸'), series: [line('Остаток', SECTION.finance.main, d.map(x => x.balance))] }),
      },
    ];
  }
  if (dept === 'warehouse' && m.warehouse) {
    const d = m.warehouse.days;
    const dates = d.map(x => x.date);
    const tip = (i: number) => [
      ...(d[i].reported ? [`Приход: <b>${kg(d[i].receivedG)}</b>`, `Выдано в цех: <b>${kg(d[i].issuedG)}</b>`] : [NO_REPORT]),
      `Остаток на конец дня: ${d[i].stockG === null ? 'неизвестен' : kg(d[i].stockG)}`,
    ];
    return [
      {
        key: 'moves', label: 'Приход и выдача', description: 'График прихода и выдачи сырья по дням',
        series: [
          { key: 'in', label: 'Приход', color: SECTION.warehouse.main, at: i => (d[i].reported ? `+${roundKg(d[i].receivedG)}` : null) },
          { key: 'out', label: 'Выдано в цех', color: SECTION.warehouse.light, at: i => (d[i].reported ? `−${roundKg(d[i].issuedG)}` : null) },
        ],
        option: (hidden, compact) => ({
          ...base(dates, tip, kgAxis, compact, 'кг'),
          series: [
            !hidden.has('in') && bars('Приход', SECTION.warehouse.main, d.map(x => x.receivedG), { stack: 'moves' }),
            !hidden.has('out') && bars('Выдано в цех', SECTION.warehouse.light, d.map(x => minus(x.issuedG)), { stack: 'moves', itemStyle: { color: SECTION.warehouse.light, borderRadius: down } }),
          ].filter(Boolean),
        }),
      },
      {
        key: 'stock', label: 'Остаток сырья', short: 'Остаток', description: 'График остатка сырья по дням', series: [{ key: 'stock', label: 'Остаток на конец дня', color: SECTION.warehouse.main, at: i => (d[i].stockG === null ? null : roundKg(d[i].stockG)) }],
        option: (_hidden, compact) => ({ ...base(dates, tip, kgAxis, compact, 'кг'), series: [line('Остаток', SECTION.warehouse.main, d.map(x => x.stockG))] }),
      },
    ];
  }
  return [];
}

/** The last stock backed by reports: the sum when all materials share a day, otherwise null. */
export function lastStock(w: NonNullable<Metrics['warehouse']>): { grams: number; date: string } | null {
  const tracked = w.materials.filter(m => m.lastKnownDate !== null);
  if (!tracked.length || tracked.some(m => m.lastKnownDate !== tracked[0].lastKnownDate)) return null;
  return { grams: tracked.reduce((s, m) => s + (m.lastKnownG ?? 0), 0), date: tracked[0].lastKnownDate! };
}
/** Below the minimum now, or at the last day the stock was known. */
export const belowMin = (m: { stockG: number | null; lastKnownG: number | null; minStockG: number | null }) => {
  const v = m.stockG ?? m.lastKnownG;
  return v !== null && m.minStockG !== null && v < m.minStockG;
};
