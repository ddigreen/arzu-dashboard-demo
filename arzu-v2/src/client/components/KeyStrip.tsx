// The four main numbers at the very top of «Сводка»: output, revenue, money and what customers owe.
// A tap opens a few lines with the exact sums and the way to the whole section.
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { type Dept, type Grant, can } from '../../shared/depts';
import { addDays, formatDateShort, formatWeekday } from '../../shared/dates';
import { usualValue } from '../../shared/overview';
import type { FinanceMetrics, ProductionMetrics, Receivable, SalesMetrics } from '../../shared/types';
import { api } from '../api';
import { change, days, pct, pieces, plural, roundTiyn, shortTiyn } from '../metricsView';
import { useSession } from '../session';
import { Icon } from './Icon';
import type { Range } from './Period';
import { Rolling } from './Rolling';

interface Figure {
  key: string; label: string; value: number | null; format: (v: number) => string;
  sub: ReactNode;
  /** Money and debts have no day and no product of their own. */
  off?: boolean;
  rows: Array<[string, ReactNode]>; note?: ReactNode;
  href: string; link: string;
}

/** What customers owe at the end of a day: `undefined` while loading, `null` when it did not load or is not for this person. */
function useDebts(asOf: string): { mayView: boolean; rows: Receivable[] | null | undefined } {
  const { me, dataVersion } = useSession();
  const [rows, setRows] = useState<Receivable[] | null | undefined>(undefined);
  const mayView = seesDebts(me.grants);
  useEffect(() => {
    if (!mayView) return;
    let live = true;
    api.get<Receivable[]>(`/accounting/receivables?asOf=${asOf}`).then(r => { if (live) setRows(r); }, () => { if (live) setRows(null); });
    return () => { live = false; };
  }, [mayView, asOf, dataVersion]);
  return { mayView, rows };
}

const SHOWN_DEBTORS = 3;

const seesDebts = (grants: readonly Grant[]) => can(grants, 'view', 'accounting') || can(grants, 'enter', 'accounting'); // as the server decides
/** One number already has its own panel below, so the strip starts from two. */
export const stripSize = (grants: readonly Grant[]) => {
  const n = (['production', 'sales', 'finance'] as const).filter(d => can(grants, 'view', d)).length + (seesDebts(grants) ? 1 : 0);
  return n < 2 ? 0 : n;
};

/** The section whose colour a figure wears; customers' debts belong to accounting, which has none. */
const SECTION_OF: Partial<Record<string, Dept>> = { made: 'production', revenue: 'sales', money: 'finance' };

export function KeyStrip({ p, s, f, prev, range, at, item, none }: {
  /** Output and sales of the chosen product, or all of them. */
  p: ProductionMetrics | null; s: SalesMetrics | null; f: FinanceMetrics | null;
  prev: { production: ProductionMetrics | null; sales: SalesMetrics | null } | null;
  range: Range;
  /** The chosen day's place in the period. */
  at: number | null;
  /** A product is chosen. */
  item: boolean;
  /** Why there are no numbers: on one day, or in the whole period. */
  none: (dept: Dept, date: string | null) => string;
}) {
  const { today } = useSession();
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const asOf = range.to < today ? range.to : today;
  const { mayView, rows: debts } = useDebts(asOf);

  const figures = useMemo(() => {
    const list: Figure[] = [];
    /** The last day with an approved report and a usual working day. */
    const around = (rows: Array<{ date: string; value: number | null }>, format: (v: number) => string): Figure['rows'] => {
      const last = rows.findLast(r => r.value !== null);
      const usual = usualValue(addDays(range.to, 1), rows);
      return [
        ...(last ? [[`Последний отчёт, ${formatDateShort(last.date)}`, format(last.value!)] as [string, ReactNode]] : []),
        ...(usual !== null ? [['В обычный день', format(usual)] as [string, ReactNode]] : []),
      ];
    };
    const on = (date: string) => `${formatWeekday(date)}, ${formatDateShort(date)}`;
    const plan = (v: number) => <b className={v >= 100 ? 'num-good' : v < 80 ? 'num-warn' : ''}>{pct(Math.round(v))} плана</b>;

    if (p) {
      const d = at === null ? null : p.days[at];
      const value = d ? d.produced : p.produced;
      const rows = around(p.days.map(x => ({ date: x.date, value: x.produced })), pieces);
      const defect = d ? d.defect : p.defect;
      list.push({
        key: 'made', label: d ? `Выпуск · ${on(d.date)}` : 'Выпуск', value, format: pieces,
        sub: value === null ? none('production', d?.date ?? null)
          : d ? (d.plan ? plan((value / d.plan) * 100) : 'плана на этот день нет')
            : p.planFactPct !== null ? plan(p.planFactPct) : `${days(p.coverage.approved)} с отчётами`,
        rows: value === null ? [] : [
          ...(d ? [...(d.plan ? [['План на день', pieces(d.plan)] as [string, ReactNode]] : []), ...rows.slice(-1)] : rows),
          ...(defect !== null ? [['Брак', `${pieces(defect)}${value ? ` (${pct(Math.round((defect / value) * 1000) / 10)})` : ''}`] as [string, ReactNode]] : []),
        ],
        href: '#/production', link: 'Открыть «Производство»',
      });
    }
    if (s) {
      const d = at === null ? null : s.days[at];
      const value = d ? d.revenueTiyn : s.revenueTiyn;
      const sold = d ? d.soldPieces : s.soldPieces;
      const delta = d || item ? null : change(s.revenueTiyn, prev?.sales?.revenueTiyn, s.coverage, prev?.sales?.coverage);
      const rows = around(s.days.map(x => ({ date: x.date, value: x.revenueTiyn })), roundTiyn);
      list.push({
        key: 'revenue', label: d ? `Выручка · ${on(d.date)}` : 'Выручка', value, format: shortTiyn,
        sub: value === null ? (sold !== null ? 'сумма по товару указана не везде' : none('sales', d?.date ?? null))
          : delta ? <><b className={delta.up ? 'num-good' : 'num-down'}>{delta.up ? '▲' : '▼'} {delta.text}</b> к прошлому периоду</>
            : d ? `продано ${pieces(sold)}` : `${days(s.coverage.approved)} с отчётами`,
        rows: [
          ...(value !== null ? [['Точная сумма', roundTiyn(value)] as [string, ReactNode], ...(d ? rows.slice(-1) : rows)] : []),
          ...(sold !== null ? [['Продано', pieces(sold)] as [string, ReactNode]] : []),
        ],
        href: '#/sales', link: 'Открыть «Продажи»',
      });
    }
    if (f) {
      const b = f.balance;
      const value = b.valueTiyn ?? b.lastKnownTiyn;
      const date = b.valueTiyn !== null ? b.asOf : b.lastKnownDate;
      list.push({
        key: 'money', label: 'Деньги', value, format: shortTiyn, off: item,
        // An old balance looks like today's one without its date.
        sub: value === null ? (b.openingDate ? 'остаток неизвестен' : 'не задан начальный остаток') : <span className={b.valueTiyn === null ? 'num-warn' : ''}>{b.asOf === today && b.valueTiyn !== null ? 'на сегодня' : `данные на ${formatDateShort(date!)}`}</span>,
        rows: [
          ...(value !== null ? [[`На счетах и в кассе, ${formatDateShort(date!)}`, roundTiyn(value)] as [string, ReactNode]] : []),
          ...(f.inflowTiyn !== null ? [['Поступило за период', roundTiyn(f.inflowTiyn)], ['Выплачено за период', roundTiyn(f.outflowTiyn)]] as Figure['rows'] : []),
        ],
        note: b.valueTiyn === null ? b.reason : undefined,
        href: '#/money', link: 'Открыть «Деньги»',
      });
    }
    if (mayView && !debts) {
      list.push({ key: 'debts', label: 'Нам должны', value: null, format: shortTiyn, sub: debts === undefined ? 'загружаем…' : 'не загрузилось', rows: [], href: '#/accounting?tab=debts', link: 'Открыть долги покупателей' });
    }
    if (debts) {
      const owe = debts.filter(r => r.debtTiyn > 0);
      const total = owe.reduce((sum, r) => sum + r.debtTiyn, 0);
      const rest = owe.slice(SHOWN_DEBTORS);
      list.push({
        key: 'debts', label: 'Нам должны', value: debts.length ? total : null, format: shortTiyn, off: item,
        sub: !debts.length ? 'покупатели не указаны' : !owe.length ? 'никто не должен'
          : `${owe.length} ${plural(owe.length, 'покупатель', 'покупателя', 'покупателей')}${asOf < today ? ` · на ${formatDateShort(asOf)}` : ''}`,
        rows: [
          ...owe.slice(0, SHOWN_DEBTORS).map(r => [r.name, roundTiyn(r.debtTiyn)] as [string, ReactNode]),
          ...(rest.length ? [[`Ещё ${rest.length} ${plural(rest.length, 'покупатель', 'покупателя', 'покупателей')}`, roundTiyn(rest.reduce((sum, r) => sum + r.debtTiyn, 0))] as [string, ReactNode]] : []),
        ],
        note: debts.length ? 'Продажи, где не указан покупатель, сюда не входят.'
          : 'Чтобы видеть долги, в отчёте продаж указывайте покупателя, а в отчёте финансов — кто заплатил. Старый долг можно внести в «Бухгалтерии».',
        href: '#/accounting?tab=debts', link: 'Открыть долги покупателей',
      });
    }
    return list;
  }, [p, s, f, prev, range.to, at, item, mayView, debts, asOf, today, none]);

  if (figures.length < 2) return null;
  const shown = figures.find(x => x.key === open);
  return (
    <section className="key-strip" aria-label="Главные цифры">
      <div className="strip" style={{ ['--n' as string]: figures.length }}>
        {figures.map(x => (
          <button key={x.key} data-dept={SECTION_OF[x.key]} type="button" className={`strip-item${x.off ? ' strip-off' : ''}`} aria-expanded={open === x.key} aria-controls={`${id}-more`} onClick={() => setOpen(o => (o === x.key ? null : x.key))}>
            <span className="strip-label">{x.label}<Icon name="chevron" /></span>
            <strong className={x.value === null ? 'strip-none' : ''}>{x.value === null ? (x.sub === 'загружаем…' ? '…' : 'нет данных') : <Rolling value={x.value} format={x.format} />}</strong>
            <span className="strip-sub">{x.sub}</span>
          </button>
        ))}
      </div>
      <div id={`${id}-more`} aria-live="polite">
        {shown && (
          <div className="strip-more">
            <p className="strip-title">{shown.key === 'debts' ? 'Долги покупателей' : shown.label}</p>
            {shown.rows.length > 0 && <dl>{shown.rows.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>}
            {shown.note && <p className="muted small">{shown.note}</p>}
            <a href={shown.href}>{shown.link} <span aria-hidden="true">→</span></a>
          </div>
        )}
      </div>
    </section>
  );
}
