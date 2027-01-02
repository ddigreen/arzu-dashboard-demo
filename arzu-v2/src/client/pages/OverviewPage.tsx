import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, can, isCompanyReviewer, type Dept } from '../../shared/depts';
import { addDays, formatDateShort, formatDayTitle, formatWeekday } from '../../shared/dates';
import { formatCount } from '../../shared/numbers';
import { metricsOfItem, usualValue } from '../../shared/overview';
import { type Pending, pendingReports } from '../../shared/pending';
import type { ItemDays, Metrics } from '../../shared/types';
import { api } from '../api';
import { Attention } from '../components/Attention';
import { Chart, type Linked, tone } from '../components/Chart';
import { ChartModal, PhoneFold, SalesTable, StockTable, ViewSwitch, useChartView } from '../components/Detail';
import { EmptyChart } from '../components/EmptyChart';
import { Icon, type IconName } from '../components/Icon';
import { ItemThumb } from '../components/ItemThumb';
import { KeyStrip, stripSize } from '../components/KeyStrip';
import { DEPT_ROUTE } from '../components/Nav';
import { PeriodPicker, type Range, rangeTitle, spanDays, usePeriod } from '../components/Period';
import { PlanCard, PlanDialog, usePlans } from '../components/PlanCard';
import { type CellStatus, ReportCalendar, useCalendar } from '../components/ReportCalendar';
import { MoreStats } from '../components/MoreStats';
import { DayDialog } from '../components/ReportView';
import { useReviews } from '../components/Review';
import { Rolling } from '../components/Rolling';
import { Banner, Help, Segmented, Skeleton } from '../components/ui';
import { type ChartView, belowMin, change, chartViews, days, lastStock, pct, pieces, plural, roundKg, roundTiyn, shortTiyn, useMetrics } from '../metricsView';
import { useNarrow } from '../narrow';
import { useLinkParams } from '../router';
import { useSession } from '../session';
import { useTheme } from '../theme';

const SHOWN_ITEMS = 6;

/** The headline of a panel: a number that rolls to its next value, or words when there is none. */
interface Headline { value: number | null; format: (v: number) => string; none?: string; sub: ReactNode }

/** One department on «Сводка»: the main number, what it means and a small chart of the days. */
function DeptPanel({ dept, icon, title, head, views, extra, none, dates, coverage, pending, linked, onPick, onReport, onReview, onEarlier, off }: {
  dept: Dept; icon: IconName; title: string; head: Headline; views: ChartView[];
  /** Sums of the period next to the names in the legend. */
  extra?: Record<string, string>;
  /** Why a day has no numbers. */
  none: (date: string) => string;
  dates: string[]; coverage: { approved: number; expected: number }; linked: Linked;
  /** What keeps the period without approved reports, and the two ways out of it. */
  pending: Pending; onReview?: (date: string) => void; onEarlier?: () => void;
  onPick: (index: number) => void; onReport: (date: string) => void;
  /** This department has no numbers per product. */
  off: boolean;
}) {
  const theme = useTheme();
  const choice = useChartView(views);
  const { view, hidden, toggle } = choice;
  const [full, setFull] = useState(false);
  const close = useCallback(() => setFull(false), []);
  const option = useMemo(() => view?.option(hidden, true), [view, hidden]);
  const drawn = !!option && linked.count > 1 && coverage.approved > 0;
  const day = linked.selected === null ? null : dates[linked.selected];
  const when = day && `${formatWeekday(day)}, ${formatDateShort(day)}`;

  // Under the pointer, or on the chosen day, the legend turns into that day's numbers.
  const point = linked.hover !== null && linked.hover < linked.count ? linked.hover : linked.selected;
  const legend = () => {
    const series = view!.series;
    const texts = series.map(x => (point === null ? `${x.label}${extra?.[x.key] ? ` ${extra[x.key]}` : ''}` : x.at(point)));
    const note = point === null ? null : view!.note?.(point);
    return (
      <>
        {point !== null && <span>{formatWeekday(dates[point])}, {formatDateShort(dates[point])}</span>}
        {point !== null && texts[0] === null && <b>{none(dates[point])}</b>}
        {series.map((x, i) => {
          if (texts[i] === null) return null;
          const mark = x.line ? <i className="key-line" /> : <i className="key" style={{ background: tone(x.color, theme) }} />;
          const text = point === null || x.line ? texts[i] : <b>{texts[i]}</b>;
          return series.length > 1
            ? <button key={x.key} type="button" className={`key-toggle${hidden.has(x.key) ? ' off' : ''}`} aria-pressed={!hidden.has(x.key)} title={`${hidden.has(x.key) ? 'Показать' : 'Скрыть'}: ${x.label}`} onClick={() => toggle(x.key)}>{mark}{text}</button>
            : <span key={x.key}>{mark}{text}</span>;
        })}
        {note && <span>{note}</span>}
      </>
    );
  };

  return (
    <article data-dept={dept} className={`card panel${off ? ' panel-off' : ''}`}>
      <div className="panel-head">
        <Icon name={icon} /><h2>{title}{when && <span className="muted">{when}</span>}</h2>
        {off ? <span className="muted small">по одному товару не считается</span>
          : day ? <button type="button" className="panel-link" onClick={() => onReport(day)}>Отчёт <span className="sr-only">{title}, {when}</span><span aria-hidden="true">→</span></button>
            : <a href={`#/${DEPT_ROUTE[dept as Exclude<Dept, 'accounting'>]}`}>Открыть <span className="sr-only">{title}</span><span aria-hidden="true">→</span></a>}
      </div>
      {/* Without a single approved report a dash says nothing: the words below explain it instead. */}
      {(head.value !== null || coverage.approved > 0) && <p className="panel-num"><strong className={head.value === null && head.none ? 'panel-none' : ''}>{head.value === null ? head.none ?? '—' : <Rolling value={head.value} format={head.format} />}</strong><span>{head.sub}</span></p>}
      {drawn ? (
        <>
          <div className="panel-tools">
            <ViewSwitch views={views} choice={choice} compact />
            <button type="button" className="icon-button" onClick={() => setFull(true)} aria-label={`Развернуть график: ${title}`} title="Развернуть график"><Icon name="expand" /></button>
          </div>
          <div className="keys">{legend()}</div>
          <Chart option={option!} height={170} label={view!.description} onPick={onPick} linked={linked} />
        </>
      ) : coverage.approved === 0 ? <EmptyChart dept={dept as Exclude<Dept, 'accounting'>} pending={pending} onReview={onReview} onEarlier={onEarlier} />
        : <p className="panel-empty">График появится, когда в периоде будет больше одного дня.</p>}
      {full && <ChartModal title={title} views={views} choice={choice} onClose={close} onPick={i => { if (dates[i]) { close(); onReport(dates[i]); } }} />}
    </article>
  );
}

function Delta({ d, title = 'К такому же числу дней до этого периода', note }: { d: ReturnType<typeof change>; title?: string; note?: string }) {
  return d && <span><span className={`delta ${d.up ? 'delta-up' : 'delta-down'}`} title={title}>{d.up ? '▲' : '▼'} {d.text}</span>{note && ` ${note}`}</span>;
}

function useItemDays(range: Range, dataVersion: number): ItemDays | null {
  const [value, setValue] = useState<ItemDays | null>(null);
  useEffect(() => {
    let live = true;
    api.get<ItemDays>(`/metrics/items?from=${range.from}&to=${range.to}`).then(v => { if (live) setValue(v); }, () => { if (live) setValue(null); });
    return () => { live = false; };
  }, [range.from, range.to, dataVersion]);
  return value;
}

/** Products by the money they bring (by pieces while sums per product are not entered); a tap shows one product everywhere. */
function Products({ data, day, reported, selected, onSelect }: {
  data: ItemDays; day: string | null; reported: { production: boolean; sales: boolean }; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const by = new Map(data.items.map(i => [i.itemId, { ...i, order: 0, unpriced: 0, made: 0, sold: 0, revenue: 0 as number | null, anySale: false, periodSold: 0 }]));
    for (const p of data.production) { const r = by.get(p.itemId); if (r && (!day || p.date === day)) r.made += p.pieces; }
    for (const s of data.sales) {
      const r = by.get(s.itemId);
      if (!r) continue;
      r.periodSold += s.pieces;
      if (s.revenueTiyn === null) r.unpriced += s.pieces; else r.order += s.revenueTiyn;
      if (day && s.date !== day) continue;
      r.sold += s.pieces; r.anySale = true;
      r.revenue = r.revenue === null || s.revenueTiyn === null ? null : r.revenue + s.revenueTiyn;
    }
    const list = [...by.values()];
    const byMoney = list.reduce((s, r) => s + r.unpriced, 0) * 2 < list.reduce((s, r) => s + r.periodSold, 0);
    // The order belongs to the period: choosing a day changes the numbers, not the places.
    const size = (r: (typeof list)[number]) => (byMoney ? r.order : r.periodSold);
    return { byMoney, list: list.sort((a, b) => size(b) - size(a) || b.made - a.made || a.label.localeCompare(b.label, 'ru')) };
  }, [data, day]);
  if (!rows.list.length) return null;
  const bar = (r: (typeof rows.list)[number]) => (rows.byMoney ? r.revenue ?? 0 : r.sold);
  const max = Math.max(1, ...rows.list.map(bar));
  const at = rows.list.findIndex(r => r.itemId === selected);
  const shown = all || at >= SHOWN_ITEMS ? rows.list : rows.list.slice(0, SHOWN_ITEMS);
  return (
    <article className="card">
      <div className="panel-head"><h2>Товары<span className="muted">{rows.byMoney ? 'по выручке' : 'по количеству'}</span></h2><span className="muted small on-wide">нажмите, чтобы увидеть только один</span></div>
      <ul className="products">
        {shown.map(r => (
          <li key={r.itemId}>
            <button type="button" aria-pressed={r.itemId === selected} onClick={() => onSelect(r.itemId === selected ? null : r.itemId)}>
              <ItemThumb item={{ id: r.itemId, photo: r.photo }} size={48} />
              <span className="product-body">
                <span className="product-top"><strong>{r.label}</strong><b>{!reported.sales ? '' : r.revenue === null || !rows.byMoney ? `${formatCount(r.sold)} шт.` : roundTiyn(r.revenue)}</b></span>
                <span className="product-bar" aria-hidden="true"><i style={{ width: `${(bar(r) / max) * 100}%` }} /></span>
                <small>{[data.production.length > 0 ? `выпущено ${reported.production ? formatCount(r.made) : '—'}` : null, data.sales.length > 0 ? `продано ${reported.sales ? formatCount(r.sold) : '—'}` : null].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rows.list.length > shown.length && <button type="button" className="link-button att-more" onClick={() => setAll(true)}>Показать все товары ({rows.list.length})</button>}
    </article>
  );
}

const STATUS_NONE: Record<CellStatus, string> = {
  missing: 'отчёта нет, это не ноль', draft: 'отчёт ещё не отправлен', submitted: 'отчёт ждёт проверки', returned: 'отчёт возвращён на исправление', approved: '',
};

/** Why a whole period has no numbers, in a few words. */
const PERIOD_NONE: Record<Pending['kind'], string> = {
  submitted: 'отчёты ждут проверки', returned: 'отчёты на исправлении', draft: 'отчёты не отправлены', none: 'отчётов ещё нет',
};
const SWITCH: Array<[Dept, string]> = [['production', 'Выпуск'], ['sales', 'Продажи'], ['finance', 'Деньги'], ['warehouse', 'Склад']];

export function OverviewPage() {
  const { me, today, dataVersion } = useSession();
  const { preset, range, update } = usePeriod(today);
  const { cur: whole, prev, error, reload } = useMetrics(range, dataVersion);
  const calendar = useCalendar(range, dataVersion);
  const itemDays = useItemDays(range, dataVersion);
  const [planVersion, setPlanVersion] = useState(0);
  const plan = usePlans(planVersion);
  const [planning, setPlanning] = useState(false);
  const [open, setOpen] = useState<{ dept: Dept; date: string } | null>(null);
  const [chosenDay, setDay] = useState<string | null>(null);
  const [chosenItem, setItem] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const narrow = useNarrow();
  const [shownDept, setShownDept] = useState<Dept | null>(null); // a phone shows one chart at a time
  const [asked, setAsked] = useState<{ id: string; name: string } | null>(null); // the product a search result brought here
  const toPanels = () => requestAnimationFrame(() => document.querySelector('[data-guide="overview-metrics"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const showDay = useCallback((date: string) => { setDay(date); toPanels(); }, []);
  const showItem = useCallback((id: string | null) => {
    setItem(id);
    if (id) setShownDept(d => (d === 'finance' || d === 'warehouse' ? null : d)); // these two are not counted per product
  }, []);
  useLinkParams('overview', ['item', 'name'], ({ item: id, name }) => { if (id) { setAsked({ id, name: name ?? '' }); showItem(id); } });
  const reviewer = DAILY_DEPTS.some(d => can(me.grants, 'review', d));
  const reviews = useReviews(reviewer, showDay);

  // A day outside the period or a product without numbers in it is no longer chosen.
  const dates = useMemo(() => (whole?.production?.days ?? whole?.sales?.days ?? whole?.finance?.days ?? whole?.warehouse?.days ?? []).map(d => d.date), [whole]);
  const day = chosenDay && dates.includes(chosenDay) ? chosenDay : null;
  const item = itemDays?.items.find(i => i.itemId === chosenItem) ?? null;
  const at = day ? dates.indexOf(day) : null;
  const notSold = !!asked && asked.id === chosenItem && !!itemDays && !item; // found by the search, but without numbers here
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => { if (asked && item?.itemId === asked.id && whole && scrolledTo.current !== asked.id) { scrolledTo.current = asked.id; toPanels(); } }, [asked, item, whole]);
  const cur = useMemo<Metrics | null>(() => (whole && item && itemDays ? metricsOfItem(whole, itemDays, item.itemId, plan.plans ?? []) : whole), [whole, item, itemDays, plan.plans]);

  const clear = useCallback(() => { setDay(null); setItem(null); scrolledTo.current = null; }, []);
  useEffect(() => {
    if (!day && !item) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal, .review-panel, .guide-layer, .popover')) clear(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [day, item, clear]);

  const p = cur?.production ?? null;
  const s = cur?.sales ?? null;
  const f = cur?.finance ?? null;
  const w = cur?.warehouse ?? null;
  // Defect and raw material are not kept per product: with one chosen, only the output is drawn.
  const views = useMemo(() => Object.fromEntries(DAILY_DEPTS.map(d => {
    const all = cur ? chartViews(d, cur) : [];
    return [d, d === 'production' && item ? all.slice(0, 1) : all];
  })) as Record<Dept, ChartView[]>, [cur, item]);
  const statusOn = (dept: Dept, date: string): CellStatus => calendar?.depts.find(d => d.dept === dept)?.days.find(d => d.date === date)?.status ?? 'missing';
  const pending = useMemo(() => Object.fromEntries(DAILY_DEPTS.map(d => [d, pendingReports(calendar?.depts.find(x => x.dept === d))])) as Record<Dept, Pending>, [calendar]);
  const noneText = useCallback((dept: Dept, date: string | null) => (date
    ? STATUS_NONE[calendar?.depts.find(d => d.dept === dept)?.days.find(d => d.date === date)?.status ?? 'missing'] || 'отчёт без этих цифр'
    : PERIOD_NONE[pending[dept].kind]), [calendar, pending]);
  const noWork = (dept: Dept, date: string) => calendar?.depts.find(d => d.dept === dept)?.days.find(d => d.date === date)?.noActivity ?? false;

  const director = isCompanyReviewer(me.grants);

  const stock = w ? (w.totalStockG !== null ? { grams: w.totalStockG, date: null as string | null } : lastStock(w)) : null;
  const low = w?.materials.filter(belowMin).length ?? 0;

  /** The chosen day against the middle working day; a product is compared within the period only. */
  const usual = (now: number | null, all: Array<{ date: string; value: number | null }>) => {
    const base = usualValue(day!, all);
    if (base !== null && now !== null && Math.abs(now / base - 1) < 0.01) return <span>как в обычный день</span>;
    return <Delta d={base === null || now === 0 ? null : change(now, base)} title="К обычному рабочему дню" note="к обычному дню" />;
  };
  const dayHead = (dept: Dept, value: number | null, format: Headline['format'], sub: ReactNode): Headline => {
    const date = day!;
    const status = statusOn(dept, date);
    if (value === null) return { value, format, none: 'нет данных', sub: <span>{date === today && status === 'missing' ? 'сегодня отчёт ещё не сдан' : STATUS_NONE[status] || 'отчёт без этих цифр'}</span> };
    return { value, format, sub: noWork(dept, date) ? <span>в этот день не работали</span> : sub };
  };
  const head = (dept: Dept): Headline => {
    if (dept === 'production') {
      const d = at === null ? null : p!.days[at];
      if (d) {
        return dayHead(dept, d.produced, pieces, <>
          {!!d.plan && d.produced !== null && <b className={d.produced >= d.plan ? 'num-good' : d.produced < d.plan * 0.8 ? 'num-warn' : ''}>{pct(Math.round((d.produced / d.plan) * 100))} плана</b>}
          {usual(d.produced, [...(item ? [] : prev?.production?.days ?? []), ...p!.days].map(x => ({ date: x.date, value: x.produced })))}
        </>);
      }
      return { value: p!.produced, format: pieces, sub: <>
        {p!.planFactPct !== null && <b className={p!.planFactPct >= 100 ? 'num-good' : p!.planFactPct < 80 ? 'num-warn' : ''}>{pct(Math.round(p!.planFactPct))} плана</b>}
        {p!.coverage.approved > 0 && <span>за {days(p!.coverage.approved)} с отчётами</span>}
        {!item && <Delta d={change(p!.produced, prev?.production?.produced, p!.coverage, prev?.production?.coverage)} />}
      </> };
    }
    if (dept === 'sales') {
      const d = at === null ? null : s!.days[at];
      if (d) {
        // Sold without a sum of its own (days moved from v17): pieces are shown instead of a wrong zero.
        if (d.reported && d.revenueTiyn === null) return dayHead(dept, d.soldPieces, pieces, <span>сумма по товару не указана</span>);
        return dayHead(dept, d.revenueTiyn, roundTiyn, <><span>продано {pieces(d.soldPieces)}</span>{usual(d.revenueTiyn, [...(item ? [] : prev?.sales?.days ?? []), ...s!.days].map(x => ({ date: x.date, value: x.revenueTiyn })))}</>);
      }
      if (item && s!.revenueTiyn === null && s!.soldPieces !== null) return { value: s!.soldPieces, format: pieces, sub: <span>продано · сумма по товару указана не за все дни</span> };
      return { value: s!.revenueTiyn, format: roundTiyn, sub: <>
        <span>выручка{s!.soldPieces !== null ? ` · продано ${pieces(s!.soldPieces)}` : ''}</span>{!item && <Delta d={change(s!.revenueTiyn, prev?.sales?.revenueTiyn, s!.coverage, prev?.sales?.coverage)} />}
      </> };
    }
    if (dept === 'finance') {
      const d = at === null ? null : f!.days[at];
      if (d) {
        return d.reported && d.balance === null ? dayHead(dept, d.inflow, v => `+${roundTiyn(v)}`, <span>поступило · остаток неизвестен</span>)
          : dayHead(dept, d.reported ? d.balance : null, roundTiyn, <span>на счетах и в кассе на конец дня</span>);
      }
      const b = f!.balance;
      return { value: b.valueTiyn ?? b.lastKnownTiyn, format: roundTiyn, sub: <span>{b.valueTiyn !== null ? `на счетах и в кассе · на ${formatDateShort(b.asOf)}`
        : b.lastKnownDate ? `на счетах и в кассе · последний известный, на ${formatDateShort(b.lastKnownDate)}` : b.reason ?? 'остаток неизвестен'}</span> };
    }
    const d = at === null ? null : w!.days[at];
    if (d) {
      return d.reported && d.stockG === null ? dayHead(dept, d.issuedG, roundKg, <span>выдано в цех · остаток неизвестен</span>)
        : dayHead(dept, d.reported ? d.stockG : null, roundKg, <span>остаток на конец дня</span>);
    }
    return { value: stock?.grams ?? null, format: roundKg, sub: <>
      {low > 0 && <b className="num-warn">{low} {plural(low, 'позиция', 'позиции', 'позиций')} ниже минимума</b>}
      <span>{stock?.date ? `последний известный, на ${formatDateShort(stock.date)}` : stock ? `на ${formatDateShort(range.to)}` : 'остаток известен не по всем материалам'}</span>
    </> };
  };

  const pickIndex = useCallback((i: number) => { setHover(null); setDay(d => (dates[i] ? (d === dates[i] ? null : dates[i]) : d)); }, [dates]);
  const linked: Linked = { count: dates.length, hover, selected: at, onHover: setHover };
  /** A day's report: a waiting one opens for review, any other one for reading. */
  const openReport = (dept: Dept, date: string) => {
    const waiting = reviews.list?.find(r => r.dept === dept && r.date === date);
    if (waiting) reviews.open(waiting.id); else setOpen({ dept, date });
  };
  /** The same number of days just before this period, when this department has numbers there. */
  const earlier = (dept: Dept) => {
    const before = { production: prev?.production, sales: prev?.sales, finance: prev?.finance, warehouse: prev?.warehouse, accounting: null }[dept];
    if (!before?.coverage.approved) return undefined;
    return () => update('custom', { from: addDays(range.from, -spanDays(range.from, range.to)), to: addDays(range.from, -1) });
  };
  const panel = (dept: Dept, icon: IconName, title: string, coverage: { approved: number; expected: number }, extra?: Record<string, string>) => (
    <DeptPanel key={dept} dept={dept} icon={icon} title={title} head={head(dept)} views={views[dept]} extra={extra} none={date => STATUS_NONE[statusOn(dept, date)] || 'нет данных'} dates={dates} coverage={coverage}
      pending={pending[dept]} onReview={date => openReport(dept, date)} onEarlier={earlier(dept)} linked={linked} onPick={pickIndex} onReport={date => openReport(dept, date)} off={!!item && (dept === 'finance' || dept === 'warehouse')} />
  );
  const panels: Array<[Dept, ReactNode]> = [];
  if (p) panels.push(['production', panel('production', 'factory', DEPT_LABEL.production, p.coverage)]);
  if (s) panels.push(['sales', panel('sales', 'cart', DEPT_LABEL.sales, s.coverage)]);
  if (f) panels.push(['finance', panel('finance', 'wallet', 'Деньги', f.coverage, { in: shortTiyn(f.inflowTiyn), out: shortTiyn(f.outflowTiyn) })]);
  if (w) panels.push(['warehouse', panel('warehouse', 'box', 'Склад сырья', w.coverage)]);
  const one = narrow && panels.length > 1 ? panels.find(([d]) => d === shownDept) ?? panels[0] : null;
  const planPct = whole?.production?.planFactPct ?? null;
  const swipe = useRef(0); // on a phone the bar is swiped to the next day
  const step = (by: number) => { if (at !== null && dates[at + by]) setDay(dates[at + by]); };

  return (
    <div className="page page-summary">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatDayTitle(today)}</p>
          <div className="title-row"><h1>{director ? 'Что важно сегодня' : 'Сводка'}</h1><Help>
            <p>Все цифры — только по отчётам, которые подтвердил руководитель. Отправленные, но не проверенные отчёты сюда не попадают.</p>
            <p>Четыре числа вверху — главное за период. Нажмите на число: откроются точная сумма и ссылка на весь раздел.</p>
            <p>Нажмите на день на графике или в календаре: все панели покажут этот день. Стрелки внизу листают дни, «Сбросить» возвращает весь период.</p>
            <p>Нажмите на товар: выпуск и продажи останутся только по нему.</p>
            <p>Кнопки над графиком меняют, что он показывает, а названия под ними включают и выключают линии. Значок со стрелками открывает график на весь экран.</p>
            <p>Пустой день значит «отчёта нет», а не ноль. Если графика нет, на его месте написано, чего не хватает. Период выбирается вверху.</p>
            <p>Лупа в верхней строке находит товар, отчёт по дате и покупателя.</p>
          </Help></div>
        </div>
        <div data-guide="overview-period"><PeriodPicker today={today} preset={preset} range={range} onChange={update} /></div>
      </header>

      {notSold && <Banner action={<span className="btn-row"><a className="btn btn-small" href={`#/catalog?q=${encodeURIComponent(asked!.name)}`}>Открыть карточку</a><button type="button" className="btn btn-small" onClick={() => { setAsked(null); setItem(null); }}>Понятно</button></span>}>
        {asked!.name ? `«${asked!.name}»` : 'Этот товар'}: в выбранном периоде нет ни выпуска, ни продаж в подтверждённых отчётах. Попробуйте период длиннее.</Banner>}
      {cur ? <KeyStrip p={p} s={s} f={f} prev={prev} range={range} at={at} item={!!item} none={noneText} />
        : !error && stripSize(me.grants) > 0 && <div className="strip strip-wait" style={{ ['--n' as string]: stripSize(me.grants) }} aria-hidden="true">{Array.from({ length: stripSize(me.grants) }, (_, i) => <span key={i} className="strip-item" />)}</div>}

      <div className="row-top">
        <Attention plan={plan} reviews={reviews} onOpenDay={(dept, date) => setOpen({ dept, date })} onPlan={() => setPlanning(true)} />
        {calendar && calendar.depts.length > 0 && (
          <article className="card cal-card">
            <div className="panel-head"><h2>Отчёты по дням</h2><span className="muted small on-wide">{rangeTitle(range)}</span></div>
            <ReportCalendar calendar={calendar} today={today} selected={day}
              hint={(status, correction) => ((status === 'submitted' || correction === 'submitted') && reviews.list ? 'Нажмите, чтобы проверить отчёт' : 'Нажмите, чтобы увидеть этот день')}
              onOpen={(dept, date) => {
                const waiting = reviews.list?.find(r => r.dept === dept && r.date === date);
                if (waiting) reviews.open(waiting.id); else setDay(d => (d === date ? null : date));
              }} />
            <p className="cal-hint">{reviewer ? 'Жёлтая клетка открывает проверку, остальные показывают' : 'Нажмите на клетку, чтобы увидеть'} этот день на всех графиках. Пустая клетка значит «отчёта нет», а не ноль.</p>
          </article>
        )}
      </div>

      {error && <Banner tone="error">{error}</Banner>}
      {!cur && !error && <Skeleton kind="overview" />}

      {cur && (
        <>
          <p className="period-note muted small">{day ? `Показатели за ${formatDayTitle(day).toLowerCase()}` : `Показатели за ${rangeTitle(range)}`}{item ? ` · ${item.label}` : ''} · только подтверждённые отчёты</p>
          <div className="panels" data-dept={one?.[0]} data-guide="overview-metrics">
            {one && <Segmented label="Какой график показать" value={one[0]} onChange={setShownDept} options={SWITCH.filter(([d]) => panels.some(x => x[0] === d)).map(([value, label]) => ({ value, label }))} />}
            {one ? one[1] : panels.map(x => x[1])}
          </div>
          <PhoneFold name="more" title="Остальные показатели" hint="брак, деньги">
            <MoreStats whole={whole!} sales={s} at={at} when={day ? `${formatWeekday(day)}, ${formatDateShort(day)}` : rangeTitle(range)} item={!!item}
              none={(dept, date) => STATUS_NONE[statusOn(dept, date)] || 'нет данных'} />
          </PhoneFold>
          <div className={`row-bottom${itemDays?.items.length && p ? '' : ' row-bottom-one'}`}>
            {itemDays && itemDays.items.length > 0 && <PhoneFold name="products" title="Товары" hint={String(itemDays.items.length)}><Products data={itemDays} day={day} selected={item?.itemId ?? null} onSelect={showItem}
              reported={{ production: at === null ? !!p?.coverage.approved : !!p?.days[at].reported, sales: at === null ? !!s?.coverage.approved : !!s?.days[at].reported }} /></PhoneFold>}
            {whole?.production && <PhoneFold name="plan" title="План выпуска" hint={planPct === null ? undefined : pct(Math.round(planPct))}><PlanCard plan={plan} progress={whole.production.planByItem ?? []} onChanged={reload} /></PhoneFold>}
          </div>
          {whole?.sales && <SalesTable sales={whole.sales} fold="sales" title={narrow ? undefined : `Продажи по товарам за ${rangeTitle(range)}`} />}
          {whole?.warehouse && <StockTable w={whole.warehouse} to={range.to} fold="stock" />}
        </>
      )}

      {(day || item) && (
        <div className="pill" role="toolbar" aria-label="Что выбрано на сводке"
          onTouchStart={e => { swipe.current = e.touches[0].clientX; }}
          onTouchEnd={e => { const dx = e.changedTouches[0].clientX - swipe.current; if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1); }}>
          {day && at !== null && <>
            <button type="button" aria-label="День раньше" disabled={at === 0} onClick={() => step(-1)}><Icon name="left" /></button>
            <span className="pill-day" aria-live="polite">{formatWeekday(day)}, {formatDateShort(day)}</span>
            <button type="button" aria-label="День позже" disabled={at === dates.length - 1} onClick={() => step(1)}><Icon name="right" /></button>
          </>}
          {day && item && <i aria-hidden="true" />}
          {item && <button type="button" className={day ? 'pill-item pill-short' : 'pill-item'} onClick={() => setItem(null)} aria-label={`Убрать товар: ${item.label}`} title="Убрать товар"><ItemThumb item={{ id: item.itemId, photo: item.photo }} size={28} /><span>{item.label}</span></button>}
          <i aria-hidden="true" />
          <button type="button" onClick={clear}>Сбросить</button>
        </div>
      )}
      {planning && plan.plans && (
        <PlanDialog plans={plan.plans} current={plan.current} onClose={() => setPlanning(false)} onSaved={() => { setPlanning(false); setPlanVersion(v => v + 1); reload(); }} />
      )}
      {open && <DayDialog dept={open.dept} date={open.date} onClose={() => setOpen(null)} onChanged={() => { reload(); void reviews.reload(); }} />}
      {reviews.ui}
    </div>
  );
}
