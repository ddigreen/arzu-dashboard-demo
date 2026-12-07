import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Dept } from '../../shared/depts';
import { addDays, formatDateLong, formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Coverage, Metrics, PnlMonth, Task } from '../../shared/types';
import { api, errorText } from '../api';
import { COLORS, Chart, tone } from '../components/Chart';
import { useTheme } from '../theme';
import { DayDialog, monthTitle } from '../components/ReportView';
import { Banner, Help, Segmented } from '../components/ui';
import { navigate } from '../router';
import { setupProgress } from './StartPage';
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

export function OverviewPage() {
  const { today, dataVersion, queue, setup } = useSession();
  const theme = useTheme();
  const setupState = setup ? setupProgress(setup) : null;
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

  const load = useCallback(async () => {
    try { setMetrics(await api.get<Metrics>(`/metrics?from=${range.from}&to=${range.to}`)); setError(null); } catch (e) { setError(errorText(e)); }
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

      <div className="filters period">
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

      {setupState && !setupState.complete && (
        <Banner tone="info" action={<button type="button" className="btn btn-small btn-primary" onClick={() => navigate('start')}>Первые шаги</button>}>
          Система ещё настраивается: сделано {setupState.done} из {setupState.total} шагов. Пока участки не сдают отчёты, графики будут пустыми.
        </Banner>
      )}
      {error && <Banner tone="error">{error}</Banner>}
      {!metrics && !error && <p className="muted">Считаем показатели…</p>}

      {metrics && (
        <section className="kpis" aria-label="Главные показатели">
          {p && (
            <>
              <article className="kpi">
                <h2>Произведено</h2>
                <p className="kpi-value">{p.produced === null ? '—' : `${formatCount(p.produced)} шт.`}</p>
                <p className="kpi-sub">
                  {p.weightKnownMg ? formatMgAsKg(p.weightKnownMg) : ''}
                  {p.piecesWithoutWeight > 0 ? ` · без веса ${formatCount(p.piecesWithoutWeight)} шт.` : ''}
                  {p.planFactPct !== null ? ` · ${pct(p.planFactPct)} плана` : ''}
                </p>
                <CoverageNote c={p.coverage} dept="Производство" />
              </article>
              <article className="kpi">
                <h2>Брак</h2>
                <p className="kpi-value">{p.defect === null ? '—' : `${formatCount(p.defect)} шт.`}</p>
                <p className="kpi-sub">{p.defectRatePct !== null ? `${pct(p.defectRatePct)} от выпуска` : ''}{p.rawUsedG ? ` · сырьё ${formatGramsAsKg(p.rawUsedG)}` : ''}</p>
              </article>
            </>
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
              <article className="kpi">
                <h2>Деньги на конец периода</h2>
                <p className="kpi-value">{tiyn(f.balance.valueTiyn)}</p>
                {f.balance.valueTiyn === null && f.balance.lastKnownTiyn !== null && (
                  <p className="kpi-sub">Последний подтверждённый: <strong>{formatTiyn(f.balance.lastKnownTiyn)}</strong> на конец {formatDateShort(f.balance.lastKnownDate!)}</p>
                )}
                <p className={`kpi-note${f.balance.valueTiyn === null ? ' kpi-note-warn' : ''}`}>
                  {f.balance.reason ?? `от остатка на начало ${formatDateShort(f.balance.openingDate!)}`}
                </p>
              </article>
            </>
          )}
        </section>
      )}

      {p && productionOption && dates.length > 1 && (
        <section className="card chart-card">
          <div className="card-head">
            <h3>Выпуск по дням, шт.</h3>
            <div className="legend">{legendButton('produced', 'Выпуск', COLORS.blue)}{legendButton('plan', 'План', COLORS.gold)}</div>
          </div>
          <Chart option={productionOption} label="График выпуска по дням" onPick={i => dates[i] && setOpen({ dept: 'production', date: dates[i] })} />
          <p className="muted small">Пустой день — нет подтверждённого отчёта. Это не ноль.</p>
        </section>
      )}
      {f && financeOption && dates.length > 1 && (
        <section className="card chart-card">
          <div className="card-head">
            <h3>Деньги по дням, ₸</h3>
            <div className="legend">
              {legendButton('inflow', 'Поступило', COLORS.blue)}{legendButton('outflow', 'Выплачено', COLORS.violet)}{legendButton('balance', 'Остаток', COLORS.graphite)}
            </div>
          </div>
          <Chart option={financeOption} label="График денежных потоков по дням" onPick={i => dates[i] && setOpen({ dept: 'finance', date: dates[i] })} />
        </section>
      )}
      {sl && salesOption && dates.length > 1 && (
        <section className="card chart-card">
          <div className="card-head">
            <h3>Продажи по дням</h3>
            <div className="legend">{legendButton('revenue', 'Выручка', COLORS.blue)}{legendButton('sold', 'Продано, шт.', COLORS.violet)}</div>
          </div>
          <Chart option={salesOption} label="График продаж по дням" onPick={i => dates[i] && setOpen({ dept: 'sales', date: dates[i] })} />
          <p className="muted small">Выручка — сумма продаж по отчётам отдела продаж. Поступившие деньги показаны отдельно, в финансах.</p>
        </section>
      )}
      {sl && sl.byItem.length > 0 && (
        <section className="card">
          <h3>Продажи по позициям</h3>
          <div className="table-wrap">
            <table className="table">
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
      {w && warehouseOption && dates.length > 1 && (
        <section className="card chart-card">
          <div className="card-head">
            <h3>Склад сырья по дням</h3>
            <div className="legend">
              {legendButton('received', 'Приход', COLORS.blue)}{legendButton('issued', 'Выдано в цех', COLORS.violet)}{legendButton('stock', 'Остаток', COLORS.graphite)}
            </div>
          </div>
          <Chart option={warehouseOption} label="График движения сырья по дням" onPick={i => dates[i] && setOpen({ dept: 'warehouse', date: dates[i] })} />
          <p className="muted small">Остаток не вводится, а считается: последний пересчёт + приход − выдача. После дня без отчёта он неизвестен до следующего пересчёта.</p>
        </section>
      )}
      {w && w.materials.length > 0 && (
        <section className="card">
          <h3>Остатки сырья на {formatDateShort(range.to)}</h3>
          <div className="table-wrap">
            <table className="table">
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
      {open && <DayDialog dept={open.dept} date={open.date} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}
