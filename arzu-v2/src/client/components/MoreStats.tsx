// «Остальные показатели» on «Сводка»: the numbers the four panels have no room for. They follow the
// chosen day like the panels do; the tasks (now) and the profit (a month) have their own time.
import { type ReactNode, useEffect, useState } from 'react';
import { can, type Dept } from '../../shared/depts';
import { formatCount, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import { rawMaterialCheck } from '../../shared/metrics';
import type { Metrics, PnlMonth, SalesMetrics, Task } from '../../shared/types';
import { api } from '../api';
import { days, kg, pct, pieces, roundTiyn, signedKg } from '../metricsView';
import { useSession } from '../session';
import { Stat } from './Detail';
import { monthTitle } from './ReportView';

/** Profit of this month and the one before; null for people who do not see the accounting. */
export function usePnl(wanted = true): PnlMonth[] | null {
  const { me, today, dataVersion } = useSession();
  const [pnl, setPnl] = useState<PnlMonth[] | null>(null);
  const on = wanted && (can(me.grants, 'view', 'accounting') || can(me.grants, 'enter', 'accounting')); // as the server decides
  useEffect(() => {
    if (!on) return;
    const month = today.slice(0, 7);
    const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    api.get<PnlMonth[]>(`/accounting/pnl?from=${before}&to=${month}`).then(setPnl, () => setPnl(null));
  }, [on, today, dataVersion]);
  return on ? pnl : null;
}

export function ProfitStat({ pnl }: { pnl: PnlMonth[] }) {
  const last = [...pnl].reverse().find(x => x.profitTiyn !== null) ?? null;
  return (
    <Stat label={`Прибыль${last ? ` · ${monthTitle(last.month)}` : ''}`} value={last ? formatTiyn(last.profitTiyn!) : '—'}
      sub={last ? `выручка ${roundTiyn(last.revenueTiyn)} · расходы ${roundTiyn(last.expensesTiyn)}` : pnl[pnl.length - 2]?.incompleteReason ?? 'Нет закрытого месяца'}
      note={<a href="#/accounting">Бухгалтерия →</a>} />
  );
}

export function MoreStats({ whole, sales, at, when, item, none }: {
  whole: Metrics;
  /** Sales of the chosen product, or all of them. */
  sales: SalesMetrics | null;
  /** The chosen day's place in the period, null while the whole period is shown. */
  at: number | null;
  when: string;
  /** A product is chosen: only its sales are kept apart. */
  item: boolean;
  none: (dept: Dept, date: string) => string;
}) {
  const { dataVersion } = useSession();
  const pnl = usePnl();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  useEffect(() => { api.get<Task[]>('/tasks?status=published').then(setTasks, () => setTasks(null)); }, [dataVersion]);

  const { production: p, finance: f, warehouse: w } = whole;
  const cards: ReactNode[] = [];
  /** A day without an approved report has a reason instead of numbers. */
  const missing = (dept: Dept, d: { date: string; reported: boolean } | null) => (d && !d.reported ? none(dept, d.date) : null);

  if (p) {
    const d = at === null ? null : p.days[at];
    const gap = missing('production', d);
    const defect = d ? d.defect : p.defect;
    const rate = d ? (d.produced && d.defect !== null ? Math.round((d.defect / d.produced) * 1000) / 10 : null) : p.defectRatePct;
    const raw = d ? d.rawUsedG : p.rawUsedG;
    cards.push(<Stat key="defect" off={item} label="Брак" value={gap ? '—' : pieces(defect)}
      sub={gap ?? [rate !== null ? `${pct(rate)} от выпуска` : '', raw ? `сырьё в работу ${kg(raw)}` : ''].filter(Boolean).join(' · ')}
      note={!d && p.piecesWithoutWeight > 0 ? `Выпуск без веса: ${formatCount(p.piecesWithoutWeight)} шт.` : undefined} />);
  }
  if (p && w) {
    const rc = at === null ? whole.rawCheck : rawMaterialCheck([p.days[at]], [w.days[at]]);
    cards.push(<Stat key="raw" off={item} label="Сырьё: выдано и израсходовано" value={!rc ? '—' : rc.diffG === 0 ? 'Совпадает' : signedKg(rc.diffG)}
      sub={rc ? `склад выдал ${kg(rc.issuedG)}, цех указал ${kg(rc.usedG)}` : 'нужны подтверждённые отчёты склада и производства за один день'}
      note={rc && at === null ? `Сверены дни, где есть оба отчёта: ${days(rc.days)}` : undefined} />);
  }
  if (w) {
    const day = at === null ? null : w.days[at].date;
    const found = day ? w.discrepancies.filter(x => x.date === day) : w.discrepancies;
    const diff = day ? (found.length ? found.reduce((s, x) => s + x.diffG, 0) : null) : w.discrepancyG;
    cards.push(<Stat key="count" off={item} label="Расхождения при пересчёте" value={diff === null ? '—' : signedKg(diff)}
      sub={found.length ? `сверено пересчётов: ${found.length}` : 'пересчётов, которые можно сверить, не было'}
      note={found.length ? 'Минус — недостача, плюс — излишек' : undefined} />);
  }
  if (tasks && (p || tasks.length > 0)) {
    const lines = tasks.flatMap(t => t.lines);
    const plan = lines.reduce((s, l) => s + l.pieces, 0);
    const done = lines.reduce((s, l) => s + Math.min(l.pieces, l.doneApprovedPieces), 0);
    const overdue = tasks.filter(t => t.overdue).length;
    cards.push(<Stat key="tasks" label="Задания в работе" value={String(tasks.length)}
      sub={!tasks.length ? 'сейчас заданий нет' : <>{plan ? `сделано ${Math.round((done / plan) * 100)}%` : 'поручения без количества'}{' · '}{overdue ? <b className="num-warn">просрочено: {overdue}</b> : 'все в срок'}</>}
      note={<a href="#/tasks">{tasks.length ? 'Открыть задания →' : 'Задания →'}</a>} />);
  }
  if (sales) {
    const d = at === null ? null : sales.days[at];
    const gap = missing('sales', d);
    const money = d ? d.revenueTiyn : sales.revenueTiyn;
    cards.push(<Stat key="sold" label="Продано" value={gap ? '—' : pieces(d ? d.soldPieces : sales.soldPieces)}
      sub={gap ?? [money !== null ? `выручка ${roundTiyn(money)}` : '', !d && !item && sales.soldWeightMg ? formatMgAsKg(sales.soldWeightMg) : ''].filter(Boolean).join(' · ')} />);
  }
  if (f) {
    const d = at === null ? null : f.days[at];
    const gap = missing('finance', d);
    cards.push(
      <Stat key="in" off={item} label="Поступило денег" value={gap ? '—' : roundTiyn(d ? d.inflow : f.inflowTiyn)}
        sub={gap ?? (d || f.inflowTiyn === null ? undefined : f.transferTiyn ? `переводы не учтены: ${roundTiyn(f.transferTiyn)}` : 'без внутренних переводов')} />,
      <Stat key="out" off={item} label="Выплачено денег" value={gap ? '—' : roundTiyn(d ? d.outflow : f.outflowTiyn)}
        sub={gap ?? (!d && f.opexTiyn ? `из них операционные ${roundTiyn(f.opexTiyn)}` : undefined)} />,
    );
  }
  if (pnl) cards.push(<ProfitStat key="profit" pnl={pnl} />);
  if (!cards.length) return null;
  return (
    <section className="more" aria-label="Остальные показатели">
      <div className="more-head"><h2>Остальные показатели</h2><span className="muted small">{when}{item && ' · по одному товару считается только «Продано»'}</span></div>
      <div className="stats stats-more">{cards}</div>
    </section>
  );
}
