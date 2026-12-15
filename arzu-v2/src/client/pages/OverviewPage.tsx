import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, can, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import { addDays, formatDateLong, formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Coverage, DayStatus, Metrics, PnlMonth, Task } from '../../shared/types';
import { api, errorText } from '../api';
import { COLORS, Chart, tone } from '../components/Chart';
import { useTheme } from '../theme';
import { DayDialog, monthTitle } from '../components/ReportView';
import { Icon } from '../components/Icon';
import { PlanCard } from '../components/PlanCard';
import { StaffHint, assignHref } from '../components/StaffHint';
import { Banner, Help, Modal, Segmented, Skeleton } from '../components/ui';
import { navigate } from '../router';
import { useSession } from '../session';

type Preset = 'today' | '7' | '30' | 'month' | 'prev-month' | 'custom';
const MAX_DAYS = 400; // the server refuses longer periods

/** Quick choices only fill the two dates; the dates themselves are always visible and editable. */
function rangeFor(preset: Exclude<Preset, 'custom'>, today: string) {
  if (preset === 'today') return { from: today, to: today };
  if (preset === '7') return { from: addDays(today, -6), to: today };
  if (preset === '30') return { from: addDays(today, -29), to: today };
  const monthStart = today.slice(0, 8) + '01';
  if (preset === 'month') return { from: monthStart, to: today };
  const prevEnd = addDays(monthStart, -1);
  return { from: prevEnd.slice(0, 8) + '01', to: prevEnd };
}

const spanDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

function CoverageNote({ c, dept }: { c: Coverage; dept: string }) {
  if (c.approved === c.expected) return <p className="kpi-note">{c.expected === 1 ? 'Отчёт за день подтверждён' : `Подтверждены все ${c.expected} дн.`}</p>;
  return (
    <p className="kpi-note kpi-note-warn" title={c.missingDates.map(formatDateShort).join(', ')}>
      {dept}: подтверждено {c.approved} из {c.expected} дн.
    </p>
  );
}

const tiyn = (v: number | null) => (v === null ? '—' : formatTiyn(v));
const pct = (v: number) => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
const tiynAxis = (v: number) => {
  const tenge = v / 100;
  return Math.abs(tenge) >= 1e6 ? `${(tenge / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн` : `${Math.round(tenge / 1000)} тыс`;
};

const covered = (c: Coverage | undefined) => !!c && c.expected > 0 && c.approved / c.expected >= 0.8;

/**
 * Change against the previous period of the same length. Shown only when both periods are at least
 * 80% covered by approved reports: otherwise "+500%" would only mean "fewer reports back then".
 */
function change(cur: number | null | undefined, prev: number | null | undefined, covCur?: Coverage, covPrev?: Coverage): { text: string; up: boolean } | null {
  if ((covCur || covPrev) && !(covered(covCur) && covered(covPrev))) return null;
  if (cur === null || cur === undefined || prev === null || prev === undefined || prev === 0) return null;
  const v = ((cur - prev) / Math.abs(prev)) * 100;
  if (!Number.isFinite(v)) return null;
  const rounded = Math.round(v);
  return { text: `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}%`, up: rounded >= 0 };
}

function KeyStat({ label, value, sub, delta, note }: {
  label: string; value: string; sub?: ReactNode; delta: { text: string; up: boolean } | null; note?: ReactNode;
}) {
  return (
    <article className="key-stat">
      <h2>{label}</h2>
      <p className="key-value">{value}</p>
      {delta && <p className={`key-delta ${delta.up ? 'key-up' : 'key-down'}`}>{delta.text} <span className="muted">к прошлому периоду</span></p>}
      {sub && <p className="kpi-sub">{sub}</p>}
      {note}
    </article>
  );
}

const STATUS_TEXT: Record<DayStatus['depts'][number]['status'], string> = {
  approved: 'Подтверждён', submitted: 'Ждёт проверки', returned: 'Возвращён', draft: 'Не отправлен', missing: 'Нет отчёта',
};

/** "Кто не сдал отчёт": today's (or yesterday's) state of every department this person checks. */
function DayStatusCard({ today, refresh, mayAssign, onOpen }: {
  today: string; refresh: number; mayAssign: boolean; onOpen: (dept: Dept, date: string) => void;
}) {
  const [which, setWhich] = useState<'today' | 'yesterday'>('today');
  const date = which === 'today' ? today : addDays(today, -1);
  const [st, setSt] = useState<DayStatus | null>(null);
  useEffect(() => { api.get<DayStatus>(`/day-status?date=${date}`).then(setSt, () => setSt(null)); }, [date, refresh]);
  if (!st) return null;
  const done = st.depts.filter(d => d.status === 'approved' || d.status === 'submitted').length;
  return (
    <section className="day-status" aria-label="Отчёты участков">
      <div className="day-status-head">
        <h2>Отчёты {which === 'today' ? 'за сегодня' : 'за вчера'}</h2>
        <Segmented label="День" value={which} onChange={setWhich} options={[{ value: 'today', label: 'Сегодня' }, { value: 'yesterday', label: 'Вчера' }]} />
      </div>
      <p className="muted small">Сдали {done} из {st.depts.length}</p>
      <ul>
        {st.depts.map(d => (
          <li key={d.dept}>
            <button type="button" onClick={() => onOpen(d.dept, date)}>
              <span className="day-status-dept">{DEPT_LABEL[d.dept]}</span>
              <span className={`badge day-${d.status}`}>{STATUS_TEXT[d.status]}{d.status === 'approved' && d.noActivity ? ' · без работы' : ''}</span>
              {(d.status === 'missing' || d.status === 'draft' || d.status === 'returned') && (
                <span className="day-status-who">
                  {d.status === 'missing'
                    ? (d.responsible.length ? `Ответственные: ${d.responsible.join(', ')}` : 'Никто не назначен на участок')
                    : `Заполняет: ${d.author ?? d.responsible.join(', ')}`}
                </span>
              )}
            </button>
            {mayAssign && !d.responsible.length && (
              <a className="day-status-assign" href={assignHref(d.dept)}><Icon name="plus" />Назначить сотрудника</a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type ChartKey = 'production' | 'finance' | 'sales' | 'warehouse';

export function OverviewPage() {
  const { me, today, dataVersion, queue } = useSession();
  const reviewsDays = DAILY_DEPTS.some(d => can(me.grants, 'review', d));
  const managesStaff = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const [expanded, setExpanded] = useState<ChartKey | null>(null);
  const closeExpanded = useCallback(() => setExpanded(null), []);
  const theme = useTheme();
  const [preset, setPreset] = useState<Preset>('30');
  const [range, setRange] = useState(() => rangeFor('30', today));
  const choose = (p: Preset) => { setPreset(p); if (p !== 'custom') setRange(rangeFor(p, today)); };
  // A typed date moves the other end if needed, so the period is never upside down or too long.
  const setFrom = (from: string) => {
    if (!from || from > today) return;
    setPreset('custom');
    setRange(r => ({ from, to: r.to < from ? from : spanDays(from, r.to) > MAX_DAYS ? addDays(from, MAX_DAYS - 1) : r.to }));
  };
  const setTo = (to: string) => {
    if (!to || to > today) return;
    setPreset('custom');
    setRange(r => ({ to, from: r.from > to ? to : spanDays(r.from, to) > MAX_DAYS ? addDays(to, -(MAX_DAYS - 1)) : r.from }));
  };
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ dept: Dept; date: string } | null>(null);
  const [series, setSeries] = useState({
    produced: true, plan: true, inflow: true, outflow: true, balance: true, revenue: true, sold: true, received: true, issued: true, stock: true,
  });

  // The same period just before, for the changes next to the main numbers.
  const [prev, setPrev] = useState<Metrics | null>(null);
  const load = useCallback(async () => {
    const days = spanDays(range.from, range.to);
    const prevTo = addDays(range.from, -1);
    try {
      const [cur, before] = await Promise.all([
        api.get<Metrics>(`/metrics?from=${range.from}&to=${range.to}`),
        api.get<Metrics>(`/metrics?from=${addDays(prevTo, -(days - 1))}&to=${prevTo}`).catch(() => null),
      ]);
      setMetrics(cur); setPrev(before); setError(null);
    } catch (e) { setError(errorText(e)); }
  }, [range.from, range.to]);
  useEffect(() => { void load(); }, [load, dataVersion]);

  // Tasks in progress and the profit of the last two months (if the user may see them).
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [pnl, setPnl] = useState<PnlMonth[] | null>(null);
  useEffect(() => {
    api.get<Task[]>('/tasks?status=published').then(setTasks, () => setTasks(null));
    const month = today.slice(0, 7);
    const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    api.get<PnlMonth[]>(`/accounting/pnl?from=${prev}&to=${month}`).then(setPnl, () => setPnl(null));
  }, [today, dataVersion]);
  const lastPnl = pnl ? [...pnl].reverse().find(m => m.profitTiyn !== null) ?? null : null;

  const p = metrics?.production ?? null;
  const f = metrics?.finance ?? null;
  const sl = metrics?.sales ?? null;
  const w = metrics?.warehouse ?? null;
  const rc = metrics?.rawCheck ?? null;
  const dates = (p?.days ?? f?.days ?? sl?.days ?? w?.days ?? []).map(d => d.date);
  const kgAxis = (g: number) => `${Math.round(g / 1000).toLocaleString('ru-RU')} кг`;
  const axisBase = {
    xAxis: { type: 'category', data: dates.map(formatDateShort), axisLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted } },
  };

  const salesOption = useMemo(() => sl && ({
    tooltip: {
      trigger: 'axis',
      formatter: (items: Array<{ dataIndex: number }>) => {
        const d = sl.days[items[0]?.dataIndex ?? 0];
        if (!d) return '';
        if (!d.reported) return `<b>${formatDateLong(d.date)}</b><br>Нет подтверждённого отчёта`;
        return `<b>${formatDateLong(d.date)}</b><br>Выручка: <b>${tiyn(d.revenueTiyn)}</b><br>Продано: ${formatCount(d.soldPieces ?? 0)} шт.`;
      },
    },
    grid: { left: 64, right: 56, top: 24, bottom: 28 },
    ...axisBase,
    yAxis: [
      { type: 'value', name: '₸', nameTextStyle: { color: COLORS.muted }, splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted, formatter: tiynAxis } },
      { type: 'value', name: 'шт.', nameTextStyle: { color: COLORS.muted }, splitLine: { show: false }, axisLabel: { color: COLORS.muted } },
    ],
    series: [
      series.revenue && { name: 'Выручка', type: 'bar', data: sl.days.map(d => d.revenueTiyn), itemStyle: { color: COLORS.blue, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 28 },
      series.sold && { name: 'Продано, шт.', type: 'line', yAxisIndex: 1, data: sl.days.map(d => d.soldPieces), showSymbol: false, connectNulls: false, lineStyle: { color: COLORS.violet, width: 2 }, itemStyle: { color: COLORS.violet } },
    ].filter(Boolean),
  }), [sl, dates, series.revenue, series.sold]);

  const warehouseOption = useMemo(() => w && ({
    tooltip: {
      trigger: 'axis',
      formatter: (items: Array<{ dataIndex: number }>) => {
        const d = w.days[items[0]?.dataIndex ?? 0];
        if (!d) return '';
        const lines = [`<b>${formatDateLong(d.date)}</b>`];
        if (!d.reported) lines.push('Нет подтверждённого отчёта');
        else { lines.push(`Приход: <b>${formatGramsAsKg(d.receivedG ?? 0)}</b>`); lines.push(`Выдано в цех: <b>${formatGramsAsKg(d.issuedG ?? 0)}</b>`); }
        lines.push(`Остаток на конец дня: ${d.stockG === null ? 'неизвестен' : formatGramsAsKg(d.stockG)}`);
        return lines.join('<br>');
      },
    },
    grid: { left: 64, right: 64, top: 24, bottom: 28 },
    ...axisBase,
    yAxis: [
      { type: 'value', name: 'за день', nameTextStyle: { color: COLORS.muted }, splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted, formatter: kgAxis } },
      { type: 'value', name: 'остаток', nameTextStyle: { color: COLORS.muted }, splitLine: { show: false }, axisLabel: { color: COLORS.muted, formatter: kgAxis } },
    ],
    series: [
      series.received && { name: 'Приход', type: 'bar', data: w.days.map(d => d.receivedG), itemStyle: { color: COLORS.blue, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 22 },
      series.issued && { name: 'Выдано в цех', type: 'bar', data: w.days.map(d => d.issuedG), itemStyle: { color: COLORS.violet, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 22 },
      series.stock && { name: 'Остаток', type: 'line', yAxisIndex: 1, data: w.days.map(d => d.stockG), showSymbol: false, connectNulls: false, lineStyle: { color: COLORS.graphite, width: 2 }, itemStyle: { color: COLORS.graphite } },
    ].filter(Boolean),
  }), [w, dates, series.received, series.issued, series.stock]);

  const productionOption = useMemo(() => p && ({
    tooltip: {
      trigger: 'axis',
      formatter: (items: Array<{ dataIndex: number }>) => {
        const d = p.days[items[0]?.dataIndex ?? 0];
        if (!d) return '';
        const lines = [`<b>${formatDateLong(d.date)}</b>`];
        if (!d.reported) lines.push('Нет подтверждённого отчёта');
        else {
          lines.push(`Выпуск: <b>${formatCount(d.produced ?? 0)} шт.</b>`);
          if (d.weightMg) lines.push(`Вес: ${formatMgAsKg(d.weightMg)}`);
          lines.push(`Брак: ${d.defect ?? '—'} шт.`);
        }
        if (d.plan !== null) lines.push(`План: ${formatCount(d.plan)} шт.`);
        lines.push('<span style="color:#6b7380">Нажмите, чтобы открыть отчёт</span>');
        return lines.join('<br>');
      },
    },
    legend: { show: false },
    grid: { left: 48, right: 12, top: 16, bottom: 28 },
    xAxis: { type: 'category', data: dates.map(formatDateShort), axisLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted } },
    series: [
      series.produced && { name: 'Выпуск', type: 'bar', data: p.days.map(d => d.produced), itemStyle: { color: COLORS.blue, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 28 },
      series.plan && { name: 'План', type: 'line', step: 'middle', data: p.days.map(d => d.plan), showSymbol: false, lineStyle: { color: COLORS.gold, type: 'dashed', width: 2 }, itemStyle: { color: COLORS.gold } },
    ].filter(Boolean),
  }), [p, dates, series.produced, series.plan]);

  const financeOption = useMemo(() => f && ({
    tooltip: {
      trigger: 'axis',
      formatter: (items: Array<{ dataIndex: number }>) => {
        const d = f.days[items[0]?.dataIndex ?? 0];
        if (!d) return '';
        const lines = [`<b>${formatDateLong(d.date)}</b>`];
        if (!d.reported) lines.push('Нет подтверждённого отчёта');
        else { lines.push(`Поступило: <b>${tiyn(d.inflow)}</b>`); lines.push(`Выплачено: <b>${tiyn(d.outflow)}</b>`); }
        lines.push(`Остаток на конец дня: ${d.balance === null ? 'неизвестен' : tiyn(d.balance)}`);
        return lines.join('<br>');
      },
    },
    grid: { left: 64, right: 64, top: 16, bottom: 28 },
    xAxis: { type: 'category', data: dates.map(formatDateShort), axisLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted } },
    // Daily flows (left) and the balance (right) differ by an order of magnitude: separate scales.
    yAxis: [
      { type: 'value', name: 'за день', nameTextStyle: { color: COLORS.muted }, splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted, formatter: tiynAxis } },
      { type: 'value', name: 'остаток', nameTextStyle: { color: COLORS.muted }, splitLine: { show: false }, axisLabel: { color: COLORS.muted, formatter: tiynAxis } },
    ],
    series: [
      series.inflow && { name: 'Поступило', type: 'bar', data: f.days.map(d => d.inflow), itemStyle: { color: COLORS.blue, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 22 },
      series.outflow && { name: 'Выплачено', type: 'bar', data: f.days.map(d => d.outflow), itemStyle: { color: COLORS.violet, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 22 },
      series.balance && { name: 'Остаток', type: 'line', yAxisIndex: 1, data: f.days.map(d => d.balance), showSymbol: false, connectNulls: false, lineStyle: { color: COLORS.graphite, width: 2 }, itemStyle: { color: COLORS.graphite } },
    ].filter(Boolean),
  }), [f, dates, series.inflow, series.outflow, series.balance]);

  const toggle = (k: keyof typeof series) => setSeries(s => ({ ...s, [k]: !s[k] }));
  const legendButton = (k: keyof typeof series, label: string, color: string) => (
    <button type="button" className={`legend-item${series[k] ? '' : ' off'}`} aria-pressed={series[k]} onClick={() => toggle(k)}>
      <span className="swatch" style={{ background: tone(color, theme) }} />{label}
    </button>
  );

  const charts: Array<{ key: ChartKey; dept: Dept; title: string; label: string; option: Record<string, unknown>; legend: ReactNode; note?: string }> = dates.length > 1 ? [
    ...(p && productionOption ? [{
      key: 'production' as const, dept: 'production' as const, title: 'Выпуск по дням, шт.', label: 'График выпуска по дням', option: productionOption,
      legend: <>{legendButton('produced', 'Выпуск', COLORS.blue)}{legendButton('plan', 'План', COLORS.gold)}</>,
      note: 'Пустой день — нет подтверждённого отчёта, это не ноль.',
    }] : []),
    ...(f && financeOption ? [{
      key: 'finance' as const, dept: 'finance' as const, title: 'Деньги по дням, ₸', label: 'График денежных потоков по дням', option: financeOption,
      legend: <>{legendButton('inflow', 'Поступило', COLORS.blue)}{legendButton('outflow', 'Выплачено', COLORS.violet)}{legendButton('balance', 'Остаток', COLORS.graphite)}</>,
    }] : []),
    ...(sl && salesOption ? [{
      key: 'sales' as const, dept: 'sales' as const, title: 'Продажи по дням', label: 'График продаж по дням', option: salesOption,
      legend: <>{legendButton('revenue', 'Выручка', COLORS.blue)}{legendButton('sold', 'Продано, шт.', COLORS.violet)}</>,
      note: 'Выручка — по отчётам продаж; поступившие деньги — в графике денег.',
    }] : []),
    ...(w && warehouseOption ? [{
      key: 'warehouse' as const, dept: 'warehouse' as const, title: 'Склад сырья по дням', label: 'График движения сырья по дням', option: warehouseOption,
      legend: <>{legendButton('received', 'Приход', COLORS.blue)}{legendButton('issued', 'Выдано в цех', COLORS.violet)}{legendButton('stock', 'Остаток', COLORS.graphite)}</>,
      note: 'Остаток считается: последний пересчёт + приход − выдача.',
    }] : []),
  ] : [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Обзор</h1><Help>
            <p>Все цифры — только по отчётам, которые подтвердил руководитель. Отправленные, но не проверенные отчёты сюда не попадают.</p>
            <p>Период: две даты «с … по …» или быстрые кнопки. Карточки и графики сразу пересчитываются.</p>
            <p>Пустой день на графике значит «отчёта нет», а не ноль. Нажмите на день на графике, чтобы открыть его отчёт.</p>
          </Help></div>
          <p className="muted">{range.from === range.to ? formatDateLong(range.from) : `${formatDateLong(range.from)} — ${formatDateLong(range.to)}`} · только подтверждённые отчёты</p>
        </div>
        {queue > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => navigate('review')}>Проверить отчёты <span className="count">{queue}</span></button>
        )}
      </header>

      {managesStaff && <StaffHint meId={me.id} />}

      <div className="filters period" data-guide="overview-period">
        <div className="period-dates" role="group" aria-label="Период">
          <label htmlFor="period-from">с</label>
          <input id="period-from" type="date" value={range.from} max={today} onChange={e => setFrom(e.target.value)} />
          <label htmlFor="period-to">по</label>
          <input id="period-to" type="date" value={range.to} max={today} onChange={e => setTo(e.target.value)} />
        </div>
        <Segmented label="Быстрый выбор" value={preset} onChange={choose} options={[
          { value: 'today', label: 'Сегодня' }, { value: '7', label: '7 дней' }, { value: '30', label: '30 дней' },
          { value: 'month', label: 'Этот месяц' }, { value: 'prev-month', label: 'Прошлый месяц' },
        ]} />
      </div>

      {error && <Banner tone="error">{error}</Banner>}
      {!metrics && !error && <Skeleton kind="overview" />}

      {metrics && (
        <div className="overview-top">
          <div className="chart-grid" data-guide="overview-charts">
            {charts.map(c => (
              <section key={c.key} className="card chart-tile">
                <div className="tile-head">
                  <h3>{c.title}</h3>
                  <button type="button" className="icon-button tile-expand" onClick={() => setExpanded(c.key)} aria-label={`Развернуть: ${c.title}`} title="Развернуть">
                    <Icon name="expand" />
                  </button>
                </div>
                <div className="legend">{c.legend}</div>
                <div className="tile-chart">
                  <Chart option={c.option} height="100%" label={c.label} onPick={i => dates[i] && setOpen({ dept: c.dept, date: dates[i] })} />
                </div>
              </section>
            ))}
            {charts.length === 0 && <p className="muted chart-empty">Графики появятся, когда в периоде будет больше одного дня.</p>}
          </div>
          <aside className="key-side" aria-label="Главные показатели" data-guide="overview-metrics">
            {p && (
              <KeyStat label="Выпуск" value={p.produced === null ? '—' : `${formatCount(p.produced)} шт.`}
                delta={change(p.produced, prev?.production?.produced, p.coverage, prev?.production?.coverage)}
                sub={[p.planFactPct !== null ? `${pct(p.planFactPct)} плана` : '', p.weightKnownMg ? formatMgAsKg(p.weightKnownMg) : ''].filter(Boolean).join(' · ')}
                note={p.coverage.approved < p.coverage.expected ? <CoverageNote c={p.coverage} dept="Производство" /> : undefined} />
            )}
            {p && <PlanCard progress={p.planByItem ?? []} onChanged={() => void load()} />}
            {sl && (
              <KeyStat label="Выручка" value={tiyn(sl.revenueTiyn)} delta={change(sl.revenueTiyn, prev?.sales?.revenueTiyn, sl.coverage, prev?.sales?.coverage)}
                sub={sl.soldPieces !== null ? `продано ${formatCount(sl.soldPieces)} шт.` : undefined} />
            )}
            {f && (
              <KeyStat label="Деньги на конец периода" value={tiyn(f.balance.valueTiyn)}
                delta={change(f.balance.valueTiyn, prev?.finance?.balance.valueTiyn)}
                sub={f.balance.valueTiyn === null && f.balance.lastKnownTiyn !== null
                  ? <>последний известный: <strong>{formatTiyn(f.balance.lastKnownTiyn)}</strong> на {formatDateShort(f.balance.lastKnownDate!)}</>
                  : undefined} />
            )}
            {queue > 0 && (
              <button type="button" className="key-queue" onClick={() => navigate('review')}>
                <span>Ждут проверки</span><strong>{queue}</strong>
              </button>
            )}
            {reviewsDays && <DayStatusCard today={today} refresh={dataVersion} mayAssign={managesStaff} onOpen={(dept, date) => setOpen({ dept, date })} />}
          </aside>
        </div>
      )}

      {metrics && (
        <section className="kpis" aria-label="Остальные показатели">
          {p && (
            <article className="kpi">
              <h2>Брак</h2>
              <p className="kpi-value">{p.defect === null ? '—' : `${formatCount(p.defect)} шт.`}</p>
              <p className="kpi-sub">{p.defectRatePct !== null ? `${pct(p.defectRatePct)} от выпуска` : ''}{p.rawUsedG ? ` · сырьё ${formatGramsAsKg(p.rawUsedG)}` : ''}</p>
              {p.piecesWithoutWeight > 0 && <p className="kpi-note">Выпуск без веса: {formatCount(p.piecesWithoutWeight)} шт.</p>}
            </article>
          )}
          {tasks && tasks.length > 0 && (() => {
            const overdue = tasks.filter(t => t.overdue).length;
            const withLines = tasks.flatMap(t => t.lines);
            const plan = withLines.reduce((s2, l) => s2 + l.pieces, 0);
            const done = withLines.reduce((s2, l) => s2 + Math.min(l.pieces, l.doneApprovedPieces), 0);
            return (
              <article className="kpi">
                <h2>Задания в работе</h2>
                <p className="kpi-value">{tasks.length}</p>
                <p className="kpi-sub">{plan ? `выполнено ${Math.round((done / plan) * 100)}% по подтверждённым отчётам` : 'поручения без позиций'}</p>
                {overdue > 0 ? <p className="kpi-alert">Просрочено: {overdue}</p> : <p className="kpi-note">Просроченных нет</p>}
                <button type="button" className="btn btn-small" onClick={() => navigate('tasks')}>Открыть задания</button>
              </article>
            );
          })()}
          {pnl && (
            <article className="kpi">
              <h2>Прибыль{lastPnl ? ` · ${monthTitle(lastPnl.month)}` : ''}</h2>
              <p className="kpi-value">{lastPnl ? tiyn(lastPnl.profitTiyn) : '—'}</p>
              <p className="kpi-sub">{lastPnl ? `выручка ${tiyn(lastPnl.revenueTiyn)} · расходы ${tiyn(lastPnl.expensesTiyn)}` : pnl[pnl.length - 2]?.incompleteReason ?? 'Нет закрытого месяца'}</p>
              <button type="button" className="btn btn-small" onClick={() => navigate('accounting')}>Бухгалтерия</button>
            </article>
          )}
          {sl && (
            <article className="kpi">
              <h2>Продано</h2>
              <p className="kpi-value">{sl.soldPieces === null ? '—' : `${formatCount(sl.soldPieces)} шт.`}</p>
              <p className="kpi-sub">
                выручка <strong>{tiyn(sl.revenueTiyn)}</strong>
                {sl.soldWeightMg ? ` · ${formatMgAsKg(sl.soldWeightMg)}` : ''}
              </p>
              <CoverageNote c={sl.coverage} dept="Продажи" />
            </article>
          )}
          {w && (() => {
            const below = w.materials.filter(m => m.belowMin);
            const lastDates = w.materials.map(m => m.lastKnownDate).filter(Boolean) as string[];
            return (
              <article className="kpi">
                <h2>Сырьё на складе</h2>
                <p className="kpi-value">{w.totalStockG === null ? '—' : formatGramsAsKg(w.totalStockG)}</p>
                {w.totalStockG === null && lastDates.length > 0 && (() => {
                  const tracked = w.materials.filter(m => m.lastKnownDate);
                  const sameDay = tracked.every(m => m.lastKnownDate === tracked[0].lastKnownDate);
                  return sameDay
                    ? <p className="kpi-sub">Последний подтверждённый: <strong>{formatGramsAsKg(tracked.reduce((s2, m) => s2 + (m.lastKnownG ?? 0), 0))}</strong> на конец {formatDateShort(tracked[0].lastKnownDate!)}</p>
                    : <p className="kpi-sub">Остаток известен не по всем материалам — см. таблицу ниже</p>;
                })()}
                {below.length > 0 && <p className="kpi-alert">Ниже минимума: {below.map(m => m.label).join(', ')}</p>}
                <CoverageNote c={w.coverage} dept="Склад" />
              </article>
            );
          })()}
          {w && (
            <article className="kpi">
              <h2>Расхождения при пересчёте</h2>
              <p className="kpi-value">{w.discrepancyG === null ? '—' : `${w.discrepancyG > 0 ? '+' : w.discrepancyG < 0 ? '−' : ''}${formatGramsAsKg(Math.abs(w.discrepancyG))}`}</p>
              <p className="kpi-sub">{w.discrepancies.length ? `пересчётов с расчётным остатком: ${w.discrepancies.length}` : 'пересчётов, которые можно сверить, не было'}</p>
              <p className="kpi-note">Факт минус расчёт: минус — недостача, плюс — излишек.</p>
            </article>
          )}
          {rc && (
            <article className="kpi">
              <h2>Сырьё: выдано и израсходовано</h2>
              <p className="kpi-value">{rc.diffG === 0 ? 'Совпадает' : `${rc.diffG > 0 ? '+' : '−'}${formatGramsAsKg(Math.abs(rc.diffG))}`}</p>
              <p className="kpi-sub">склад выдал {formatGramsAsKg(rc.issuedG)}, производство указало {formatGramsAsKg(rc.usedG)}</p>
              <p className="kpi-note">Только дни, где подтверждены оба отчёта: {rc.days} дн.</p>
            </article>
          )}
          {f && (
            <>
              <article className="kpi">
                <h2>Поступило денег</h2>
                <p className="kpi-value">{tiyn(f.inflowTiyn)}</p>
                <p className="kpi-sub">{f.transferTiyn ? `переводы не учтены: ${formatTiyn(f.transferTiyn)}` : 'без внутренних переводов'}</p>
                <CoverageNote c={f.coverage} dept="Финансы" />
              </article>
              <article className="kpi">
                <h2>Выплачено денег</h2>
                <p className="kpi-value">{tiyn(f.outflowTiyn)}</p>
                <p className="kpi-sub">{f.opexTiyn ? `операционные ${formatTiyn(f.opexTiyn)}` : ''}</p>
              </article>
            </>
          )}
        </section>
      )}

      {sl && sl.byItem.length > 0 && (
        <section className="card">
          <h3>Продажи по позициям</h3>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th>Позиция</th><th className="num">Штук</th><th className="num">Вес</th><th className="num">Выручка</th><th className="num">Цена за шт.</th></tr></thead>
              <tbody>
                {sl.byItem.map(i => (
                  <tr key={i.itemId}>
                    <td>{i.label}</td><td className="num">{formatCount(i.pieces)}</td>
                    <td className="num">{i.weightMg !== null ? formatMgAsKg(i.weightMg) : <span className="muted">неизв.</span>}</td>
                    <td className="num">{i.unpricedPieces === i.pieces && !i.revenueTiyn ? '—' : formatTiyn(i.revenueTiyn)}{i.unpricedPieces > 0 && ' *'}</td>
                    <td className="num">{i.priceTiyn !== null ? formatTiyn(i.priceTiyn) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sl.byItem.some(i => i.unpricedPieces > 0) && (
            <p className="muted small">* Часть штук продана без суммы по позиции: в v17 выручка вводилась одной суммой на день, она — в строке «Продукция без разбивки (v17)». Цена за штуку посчитана только по строкам с суммой.</p>
          )}
        </section>
      )}
      {w && w.materials.length > 0 && (
        <section className="card">
          <h3>Остатки сырья на {formatDateShort(range.to)}</h3>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th>Материал</th><th className="num">Остаток</th><th className="num">Минимум</th><th>Примечание</th></tr></thead>
              <tbody>
                {w.materials.map(m => (
                  <tr key={m.itemId}>
                    <td>{m.label}</td>
                    <td className="num">{m.stockG !== null ? <strong className={m.belowMin ? 'diff-warn' : ''}>{formatGramsAsKg(m.stockG)}</strong> : '—'}</td>
                    <td className="num">{m.minStockG !== null ? formatGramsAsKg(m.minStockG) : '—'}</td>
                    <td className="small">
                      {m.belowMin ? <span className="kpi-alert">Ниже минимума</span> : null}
                      {m.stockG === null && m.lastKnownDate ? <span className="muted">Последний известный: {formatGramsAsKg(m.lastKnownG!)} на конец {formatDateShort(m.lastKnownDate)}. </span> : null}
                      {m.reason ? <span className="muted">{m.reason}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {expanded && (() => {
        const c = charts.find(x => x.key === expanded);
        if (!c) return null;
        return (
          <Modal title={c.title} onClose={closeExpanded} full>
            <div className="legend">{c.legend}</div>
            <div className="chart-full">
              <Chart option={c.option} height="100%" zoom label={c.label}
                onPick={i => { if (dates[i]) { setExpanded(null); setOpen({ dept: c.dept, date: dates[i] }); } }} />
            </div>
            <p className="muted small">Колесом мыши или двумя пальцами — приблизить, ползунок снизу — выбрать часть периода. Нажмите на день, чтобы открыть его отчёт.{c.note ? ` ${c.note}` : ''}</p>
          </Modal>
        );
      })()}
      {open && <DayDialog dept={open.dept} date={open.date} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}
