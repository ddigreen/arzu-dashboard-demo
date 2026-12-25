// One department in full: its numbers, the chart with every measure, the calendar of its reports and
// the tables behind them. «Сводка» shows only the headline of each and links here.
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { can, type Dept } from '../../shared/depts';
import { formatDateLong, formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Coverage, Metrics, PnlMonth, Task } from '../../shared/types';
import { api } from '../api';
import { Chart, tone } from '../components/Chart';
import { Icon, type IconName } from '../components/Icon';
import { ItemThumb } from '../components/ItemThumb';
import { PeriodPicker, rangeTitle, usePeriod } from '../components/Period';
import { PlanCard, usePlans } from '../components/PlanCard';
import { ReportCalendar, useCalendar } from '../components/ReportCalendar';
import { DayDialog, monthTitle } from '../components/ReportView';
import { TaskProgress } from '../components/TasksPanel';
import { Banner, Help, Modal, Segmented, Skeleton } from '../components/ui';
import { type ChartView, belowMin, change, chartViews, days, kg, lastStock, pct, pieces, roundKg, signedKg, tiyn, useMetrics } from '../metricsView';
import { useSession } from '../session';
import { useTheme } from '../theme';

type PageDept = Exclude<Dept, 'accounting'>;
const HEAD: Record<PageDept, { title: string; icon: IconName; sub: string; help: string }> = {
  production: { title: 'Производство', icon: 'factory', sub: 'Выпуск, брак, сырьё в работу и план', help: 'Процент плана считается только по дням, за которые отчёт подтверждён: день без отчёта — не ноль.' },
  warehouse: { title: 'Склад сырья', icon: 'box', sub: 'Приход, выдача в цех и остатки материалов', help: 'Остаток считается сам: последний пересчёт + приход − выдача. Если за день нет отчёта, остаток неизвестен до следующего пересчёта.' },
  sales: { title: 'Продажи', icon: 'cart', sub: 'Выручка и проданные штуки по товарам', help: 'Выручка — сумма продаж из отчётов. Сколько денег реально пришло, смотрите в разделе «Деньги».' },
  finance: { title: 'Деньги', icon: 'wallet', sub: 'Поступления, выплаты и остаток на счетах и в кассе', help: 'Переводы между своими счетами и кассой не считаются ни поступлением, ни выплатой.' },
};

function Stat({ label, value, sub, note, delta }: { label: string; value: string; sub?: ReactNode; note?: ReactNode; delta?: ReturnType<typeof change> }) {
  return (
    <article className="stat">
      <h2>{label}</h2>
      <p className="stat-value">{value}</p>
      {delta && <p className="stat-sub"><span className={`delta ${delta.up ? 'delta-up' : 'delta-down'}`}>{delta.up ? '▲' : '▼'} {delta.text}</span> к прошлому периоду</p>}
      {sub && <p className="stat-sub">{sub}</p>}
      {note && <p className="stat-note">{note}</p>}
    </article>
  );
}

function coverageText(c: Coverage) {
  if (c.approved === c.expected) return c.expected === 1 ? 'Отчёт за день подтверждён.' : `Подтверждены все ${days(c.expected)}.`;
  return `Подтверждено ${c.approved} из ${days(c.expected)}: в цифры вошли только они.`;
}

function Stats({ dept, m, prev, pnl }: { dept: PageDept; m: Metrics; prev: Metrics | null; pnl: PnlMonth[] | null }) {
  if (dept === 'production' && m.production) {
    const p = m.production, q = prev?.production, rc = m.rawCheck;
    return (
      <div className="stats">
        <Stat label="Выпуск" value={pieces(p.produced)} delta={change(p.produced, q?.produced, p.coverage, q?.coverage)}
          sub={p.weightKnownMg ? `вес ${formatMgAsKg(p.weightKnownMg)}` : undefined}
          note={p.piecesWithoutWeight > 0 ? `Без веса: ${formatCount(p.piecesWithoutWeight)} шт.` : undefined} />
        <Stat label="Выполнение плана" value={p.planFactPct === null ? '—' : pct(p.planFactPct)}
          sub={p.planReportedDays !== null ? `план на дни с отчётами ${pieces(p.planReportedDays)}` : 'план не задан'} />
        <Stat label="Брак" value={pieces(p.defect)} sub={p.defectRatePct !== null ? `${pct(p.defectRatePct)} от выпуска` : undefined} />
        <Stat label="Сырьё в работу" value={kg(p.rawUsedG)}
          sub={rc ? (rc.diffG === 0 ? 'совпадает с выдачей склада' : `склад выдал ${formatGramsAsKg(rc.issuedG)}, цех указал ${formatGramsAsKg(rc.usedG)}`) : undefined}
          note={rc ? `${rc.diffG ? `Разница ${signedKg(rc.diffG)}. ` : ''}Сверены дни, где есть оба отчёта: ${rc.days}` : undefined} />
      </div>
    );
  }
  if (dept === 'sales' && m.sales) {
    const s = m.sales, q = prev?.sales;
    const priced = s.byItem.reduce((sum, i) => sum + i.pieces - i.unpricedPieces, 0);
    const money = s.byItem.filter(i => i.priceTiyn !== null).reduce((sum, i) => sum + i.priceTiyn! * (i.pieces - i.unpricedPieces), 0);
    return (
      <div className="stats">
        <Stat label="Выручка" value={tiyn(s.revenueTiyn)} delta={change(s.revenueTiyn, q?.revenueTiyn, s.coverage, q?.coverage)} />
        <Stat label="Продано" value={pieces(s.soldPieces)} delta={change(s.soldPieces, q?.soldPieces, s.coverage, q?.coverage)}
          sub={s.soldWeightMg ? `вес ${formatMgAsKg(s.soldWeightMg)}` : undefined} />
        <Stat label="Средняя цена за штуку" value={priced > 0 ? formatTiyn(Math.round(money / priced)) : '—'} sub="по строкам, где есть и штуки, и сумма" />
        <Stat label="Товаров в продаже" value={String(s.byItem.filter(i => i.pieces > 0).length)} sub="продавались в этом периоде" />
      </div>
    );
  }
  if (dept === 'finance' && m.finance) {
    const f = m.finance, q = prev?.finance;
    const last = pnl ? [...pnl].reverse().find(x => x.profitTiyn !== null) ?? null : null;
    return (
      <div className="stats">
        <Stat label="Остаток денег" value={tiyn(f.balance.valueTiyn ?? f.balance.lastKnownTiyn)} delta={change(f.balance.valueTiyn, q?.balance.valueTiyn)}
          sub={f.balance.valueTiyn !== null ? `на конец ${formatDateShort(f.balance.asOf)}` : f.balance.lastKnownDate ? `последний известный, на конец ${formatDateShort(f.balance.lastKnownDate)}` : undefined}
          note={f.balance.valueTiyn === null ? f.balance.reason : undefined} />
        <Stat label="Поступило" value={tiyn(f.inflowTiyn)} delta={change(f.inflowTiyn, q?.inflowTiyn, f.coverage, q?.coverage)}
          sub={f.transferTiyn ? `переводы не учтены: ${formatTiyn(f.transferTiyn)}` : 'без внутренних переводов'} />
        <Stat label="Выплачено" value={tiyn(f.outflowTiyn)} sub={f.opexTiyn ? `из них операционные ${formatTiyn(f.opexTiyn)}` : undefined} />
        {pnl && (
          <Stat label={`Прибыль${last ? ` · ${monthTitle(last.month)}` : ''}`} value={last ? tiyn(last.profitTiyn) : '—'}
            sub={last ? `выручка ${tiyn(last.revenueTiyn)} · расходы ${tiyn(last.expensesTiyn)}` : pnl[pnl.length - 2]?.incompleteReason ?? 'Нет закрытого месяца'}
            note={<a href="#/accounting">Бухгалтерия →</a>} />
        )}
      </div>
    );
  }
  if (dept === 'warehouse' && m.warehouse) {
    const w = m.warehouse, rc = m.rawCheck;
    const last = lastStock(w);
    return (
      <div className="stats">
        <Stat label="Остаток сырья" value={roundKg(w.totalStockG ?? last?.grams)}
          sub={w.totalStockG !== null ? `на конец ${formatDateShort(m.to)}` : last ? `последний известный, на конец ${formatDateShort(last.date)}` : 'известен не по всем материалам — см. таблицу'} />
        <Stat label="Приход" value={kg(w.receivedG)} />
        <Stat label="Выдано в цех" value={kg(w.issuedG)}
          sub={rc ? `цех указал ${formatGramsAsKg(rc.usedG)}` : undefined}
          note={rc ? (rc.diffG ? `Разница ${signedKg(rc.diffG)} за ${days(rc.days)}, где есть оба отчёта` : `Совпадает с отчётами цеха за ${days(rc.days)}`) : undefined} />
        <Stat label="Расхождения при пересчёте" value={w.discrepancyG === null ? '—' : signedKg(w.discrepancyG)}
          sub={w.discrepancies.length ? `сверено пересчётов: ${w.discrepancies.length}` : 'пересчётов, которые можно сверить, не было'} note="Минус — недостача, плюс — излишек" />
      </div>
    );
  }
  return null;
}

/** The chart of the department: switch the measure, hide a series, expand, open a day. */
function BigChart({ views, dates, onOpen }: { views: ChartView[]; dates: string[]; onOpen: (date: string) => void }) {
  const theme = useTheme();
  const [key, setKey] = useState(views[0].key);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [full, setFull] = useState(false);
  const close = useCallback(() => setFull(false), []);
  const view = views.find(v => v.key === key) ?? views[0];
  const option = useMemo(() => view.option(hidden, false), [view, hidden]);
  const toggle = (k: string) => setHidden(h => {
    const next = new Set(h);
    if (next.has(k)) next.delete(k);
    else if (view.series.filter(s => !next.has(s.key)).length > 1) next.add(k); // the last visible one stays
    return next;
  });
  const legend = (
    <div className="legend">
      {view.series.map(s => (view.series.length > 1 ? (
        <button key={s.key} type="button" className={`legend-item${hidden.has(s.key) ? ' off' : ''}`} aria-pressed={!hidden.has(s.key)} onClick={() => toggle(s.key)}>
          {s.line ? <span className="key-line" /> : <span className="key" style={{ background: tone(s.color, theme) }} />}{s.label}
        </button>
      ) : <span key={s.key} className="keys"><span><i className="key" style={{ background: tone(s.color, theme) }} />{s.label}</span></span>))}
    </div>
  );
  return (
    <section className="card">
      <div className="panel-head chart-head">
        <Segmented label="Что показать на графике" value={view.key} onChange={k => { setKey(k); setHidden(new Set()); }} options={views.map(v => ({ value: v.key, label: v.label }))} />
        <button type="button" className="icon-button" onClick={() => setFull(true)} aria-label="Развернуть график" title="Развернуть график"><Icon name="expand" /></button>
      </div>
      {legend}
      <Chart option={option} height={300} label={view.description} onPick={i => dates[i] && onOpen(dates[i])} />
      <p className="muted small">Нажмите на день, чтобы открыть его отчёт. Пустой день — нет подтверждённого отчёта, это не ноль.</p>
      {full && (
        <Modal title={view.label} onClose={close} full>
          {legend}
          <div className="chart-full"><Chart option={option} height="100%" zoom label={view.description} onPick={i => { if (dates[i]) { close(); onOpen(dates[i]); } }} /></div>
          <p className="muted small">Колесом мыши или двумя пальцами — приблизить, ползунок снизу — выбрать часть периода. Нажмите на день, чтобы открыть его отчёт.</p>
        </Modal>
      )}
    </section>
  );
}

/** The numbers behind the chart, newest day first. */
function DaysTable({ dept, m, onOpen }: { dept: PageDept; m: Metrics; onOpen: (date: string) => void }) {
  const none = <span className="muted">нет отчёта</span>;
  const [head, rows]: [string[], Array<{ date: string; cells: ReactNode[] }>] = dept === 'production' && m.production
    ? [['Выпуск', 'План', 'Брак', 'Сырьё в работу'], m.production.days.map(d => ({ date: d.date, cells: d.reported ? [pieces(d.produced), pieces(d.plan), pieces(d.defect), kg(d.rawUsedG)] : [none, pieces(d.plan), '—', '—'] }))]
    : dept === 'sales' && m.sales
      ? [['Выручка', 'Продано'], m.sales.days.map(d => ({ date: d.date, cells: d.reported ? [tiyn(d.revenueTiyn), pieces(d.soldPieces)] : [none, '—'] }))]
      : dept === 'finance' && m.finance
        ? [['Поступило', 'Выплачено', 'Остаток на конец дня'], m.finance.days.map(d => ({ date: d.date, cells: [d.reported ? tiyn(d.inflow) : none, tiyn(d.reported ? d.outflow : null), tiyn(d.balance)] }))]
        : m.warehouse
          ? [['Приход', 'Выдано в цех', 'Остаток на конец дня'], m.warehouse.days.map(d => ({ date: d.date, cells: [d.reported ? kg(d.receivedG) : none, kg(d.reported ? d.issuedG : null), kg(d.stockG)] }))]
          : [[], []];
  if (rows.length < 2) return null;
  return (
    <details className="card fold">
      <summary>Таблица по дням</summary>
      <div className="table-wrap">
        <table className="table table-cards table-click">
          <thead><tr><th>День</th>{head.map(h => <th key={h} className="num">{h}</th>)}</tr></thead>
          <tbody>
            {[...rows].reverse().map(r => (
              <tr key={r.date} onClick={() => onOpen(r.date)}>
                <td><button type="button" className="link-button" onClick={e => { e.stopPropagation(); onOpen(r.date); }}>{formatDateLong(r.date)}</button></td>
                {r.cells.map((c, i) => <td key={i} className="num">{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function SalesTable({ sales }: { sales: NonNullable<Metrics['sales']> }) {
  if (!sales.byItem.length) return null;
  return (
    <section className="card">
      <div className="panel-head"><h2>Продажи по товарам</h2></div>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead><tr><th>Товар</th><th className="num">Выручка</th><th className="num">Штук</th><th className="num">Вес</th><th className="num">Цена за шт.</th></tr></thead>
          <tbody>
            {[...sales.byItem].sort((a, b) => b.revenueTiyn - a.revenueTiyn || b.pieces - a.pieces).map(i => (
              <tr key={i.itemId}>
                <td><span className="cell-item"><ItemThumb item={{ id: i.itemId, photo: i.photo }} size={34} />{i.label}</span></td>
                <td className="num">{i.unpricedPieces === i.pieces && !i.revenueTiyn ? '—' : formatTiyn(i.revenueTiyn)}{i.unpricedPieces > 0 && ' *'}</td>
                <td className="num">{formatCount(i.pieces)}</td>
                <td className="num">{i.weightMg !== null ? formatMgAsKg(i.weightMg) : <span className="muted">неизв.</span>}</td>
                <td className="num">{i.priceTiyn !== null ? formatTiyn(i.priceTiyn) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sales.byItem.some(i => i.unpricedPieces > 0) && (
        <p className="muted small">* Часть штук продана без суммы по товару: в v17 выручка вводилась одной суммой на день, она — в строке «Продукция без разбивки (v17)». Цена за штуку посчитана только по строкам с суммой.</p>
      )}
    </section>
  );
}

function StockTable({ w, to }: { w: NonNullable<Metrics['warehouse']>; to: string }) {
  if (!w.materials.length) return null;
  return (
    <section className="card">
      <div className="panel-head"><h2>Остатки сырья на {formatDateShort(to)}</h2></div>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead><tr><th>Материал</th><th className="num">Остаток</th><th className="num">Минимум</th><th>Примечание</th></tr></thead>
          <tbody>
            {[...w.materials].sort((a, b) => Number(belowMin(b)) - Number(belowMin(a))).map(m => (
              <tr key={m.itemId}>
                <td>{m.label}</td>
                <td className="num">{m.stockG !== null ? <strong>{formatGramsAsKg(m.stockG)}</strong> : m.lastKnownG !== null ? <span className="muted">{formatGramsAsKg(m.lastKnownG)}</span> : '—'}</td>
                <td className="num">{m.minStockG !== null ? formatGramsAsKg(m.minStockG) : '—'}</td>
                <td className="small">
                  {belowMin(m) && <span className="badge badge-submitted">Ниже минимума</span>}{' '}
                  {m.stockG === null && m.lastKnownDate && <span className="muted">Остаток на конец {formatDateShort(m.lastKnownDate)}. </span>}
                  {m.reason && <span className="muted">{m.reason}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {w.discrepancies.length > 0 && (
        <details className="fold fold-inner">
          <summary>Расхождения при пересчёте ({w.discrepancies.length})</summary>
          <ul className="plain-list">
            {[...w.discrepancies].reverse().map(d => (
              <li key={`${d.date}${d.itemId}`}>{formatDateShort(d.date)} · {d.label}: по учёту {formatGramsAsKg(d.bookG)}, по факту {formatGramsAsKg(d.countedG)} — <strong>{d.diffG === 0 ? 'совпало' : signedKg(d.diffG)}</strong></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function DeptTasks({ dept, version }: { dept: Dept; version: number }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  useEffect(() => { api.get<Task[]>(`/tasks?status=published&dept=${dept}`).then(setTasks, () => setTasks(null)); }, [dept, version]);
  if (!tasks?.length) return null;
  return (
    <section className="card">
      <div className="panel-head"><h2>Задания в работе <span className="muted">· {tasks.length}</span></h2><a href="#/tasks">Все задания <span aria-hidden="true">→</span></a></div>
      <ul className="task-list">
        {tasks.map(t => (
          <li key={t.id}>
            <div><strong>{t.title}</strong>{t.dueDate && <span className={t.overdue ? 'diff-warn small' : 'muted small'}> · срок {formatDateShort(t.dueDate)}{t.overdue ? ', просрочено' : ''}</span>}</div>
            {t.lines.map(l => <TaskProgress key={l.id} line={l} />)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DeptPage({ dept }: { dept: PageDept }) {
  const { me, today, dataVersion } = useSession();
  const { preset, range, update } = usePeriod(today);
  const { cur, prev, error, reload } = useMetrics(range, dataVersion);
  const calendar = useCalendar(range, dataVersion);
  const plan = usePlans(0);
  const [open, setOpen] = useState<string | null>(null);
  const [pnl, setPnl] = useState<PnlMonth[] | null>(null);
  const seesProfit = dept === 'finance' && can(me.grants, 'view', 'accounting');
  useEffect(() => {
    if (!seesProfit) return;
    const month = today.slice(0, 7);
    const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    api.get<PnlMonth[]>(`/accounting/pnl?from=${before}&to=${month}`).then(setPnl, () => setPnl(null));
  }, [seesProfit, today, dataVersion]);

  const head = HEAD[dept];
  const block = cur ? { production: cur.production, warehouse: cur.warehouse, sales: cur.sales, finance: cur.finance }[dept] : null;
  const views = useMemo(() => (cur ? chartViews(dept, cur) : []), [dept, cur]);
  const dates = block ? block.days.map(d => d.date) : [];
  const empty = block?.coverage.approved === 0;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{rangeTitle(range)}</p>
          <div className="title-row"><h1>{head.title}</h1><Help>
            <p>{head.help}</p>
            <p>Все цифры — только по отчётам, которые подтвердил руководитель.</p>
            <p>Кнопки над графиком меняют, что он показывает. Нажмите на день или на клетку календаря, чтобы открыть отчёт.</p>
          </Help></div>
          <p className="muted">{head.sub}</p>
        </div>
        <PeriodPicker today={today} preset={preset} range={range} onChange={update} />
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {!cur && !error && <Skeleton kind="overview" />}
      {cur && block && (
        <>
          <Stats dept={dept} m={cur} prev={prev} pnl={pnl} />
          <p className={`coverage-line${block.coverage.approved < block.coverage.expected ? ' coverage-part' : ''}`}><Icon name={block.coverage.approved < block.coverage.expected ? 'calendar' : 'done'} />{coverageText(block.coverage)}</p>
          {views.length > 0 && dates.length > 1 && !empty && <BigChart key={dept} views={views} dates={dates} onOpen={setOpen} />}
          {calendar && (
            <section className="card">
              <div className="panel-head"><h2>Отчёты по дням</h2></div>
              <ReportCalendar calendar={calendar} depts={[dept]} today={today} onOpen={(_d, date) => setOpen(date)} />
            </section>
          )}
          {dept === 'production' && (
            <div className="row-bottom row-even">
              <PlanCard plan={plan} progress={cur.production?.planByItem ?? []} onChanged={reload} />
              <DeptTasks dept="production" version={dataVersion} />
            </div>
          )}
          {dept === 'sales' && cur.sales && <><SalesTable sales={cur.sales} /><DeptTasks dept="sales" version={dataVersion} /></>}
          {dept === 'warehouse' && cur.warehouse && <StockTable w={cur.warehouse} to={range.to} />}
          <DaysTable dept={dept} m={cur} onOpen={setOpen} />
        </>
      )}
      {open && <DayDialog dept={dept} date={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
