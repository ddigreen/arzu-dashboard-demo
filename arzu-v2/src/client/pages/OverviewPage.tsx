import { type ReactNode, useMemo, useState } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, isCompanyReviewer, type Dept } from '../../shared/depts';
import { formatDateShort, formatDayTitle } from '../../shared/dates';
import { formatCount, formatTiyn } from '../../shared/numbers';
import type { Metrics } from '../../shared/types';
import { Attention } from '../components/Attention';
import { Chart, tone } from '../components/Chart';
import { Icon, type IconName } from '../components/Icon';
import { ItemThumb } from '../components/ItemThumb';
import { DEPT_ROUTE } from '../components/Nav';
import { PeriodPicker, rangeTitle, usePeriod } from '../components/Period';
import { PlanCard, PlanDialog, usePlans } from '../components/PlanCard';
import { ReportCalendar, useCalendar } from '../components/ReportCalendar';
import { DayDialog } from '../components/ReportView';
import { Banner, Help, Skeleton } from '../components/ui';
import { type ChartView, belowMin, change, chartViews, days, lastStock, pct, pieces, plural, roundKg, roundTiyn, shortTiyn, useMetrics } from '../metricsView';
import { useSession } from '../session';
import { useTheme } from '../theme';

const NONE: ReadonlySet<string> = new Set();
const BEST = 5;

/** One department on «Сводка»: the main number, what it means and a small chart of the days. */
function DeptPanel({ dept, icon, title, value, sub, view, legend, coverage, onOpenDay, dates }: {
  dept: Dept; icon: IconName; title: string; value: string; sub: ReactNode; view: ChartView | undefined; legend: ReactNode;
  coverage: { approved: number; expected: number }; onOpenDay: (dept: Dept, date: string) => void; dates: string[];
}) {
  const option = useMemo(() => view?.option(NONE, true), [view]);
  return (
    <article className="card panel">
      <div className="panel-head">
        <Icon name={icon} /><h2>{title}</h2>
        <a href={`#/${DEPT_ROUTE[dept as Exclude<Dept, 'accounting'>]}`}>Открыть <span className="sr-only">{title}</span><span aria-hidden="true">→</span></a>
      </div>
      <p className="panel-num"><strong>{value}</strong><span>{sub}</span></p>
      {option && dates.length > 1 && coverage.approved > 0 ? (
        <>
          <div className="keys">{legend}</div>
          <Chart option={option} height={170} label={view!.description} onPick={i => dates[i] && onOpenDay(dept, dates[i])} />
        </>
      ) : (
        <p className="panel-empty">{coverage.approved === 0 ? 'За этот период нет подтверждённых отчётов. Это не ноль: данных ещё нет.' : 'График появится, когда в периоде будет больше одного дня.'}</p>
      )}
    </article>
  );
}

function Delta({ d }: { d: ReturnType<typeof change> }) {
  return d && <span className={`delta ${d.up ? 'delta-up' : 'delta-down'}`} title="К такому же числу дней до этого периода">{d.up ? '▲' : '▼'} {d.text}</span>;
}

/** Products that bring the most money; by pieces while sums per product are not entered. */
function BestSellers({ sales }: { sales: NonNullable<Metrics['sales']> }) {
  const sold = sales.byItem.filter(i => i.pieces > 0);
  if (!sold.length) return null;
  const all = sold.reduce((s, i) => s + i.pieces, 0);
  const byMoney = sold.reduce((s, i) => s + i.unpricedPieces, 0) * 2 < all;
  const size = (i: (typeof sold)[number]) => (byMoney ? i.revenueTiyn : i.pieces);
  const top = [...sold].sort((a, b) => size(b) - size(a)).slice(0, BEST);
  const max = size(top[0]) || 1;
  return (
    <article className="card">
      <div className="panel-head"><h2>Что продаётся лучше{!byMoney && <span className="muted"> · по количеству</span>}</h2><a href="#/sales">Все товары <span aria-hidden="true">→</span></a></div>
      <ul className="hbars">
        {top.map(i => (
          <li key={i.itemId}>
            <ItemThumb item={{ id: i.itemId, photo: i.photo }} size={38} />
            <div>
              <p className="hbar-name"><strong>{i.label}</strong><span>{i.unpricedPieces < i.pieces ? `${formatTiyn(Math.round(i.revenueTiyn / 100) * 100)} · ` : ''}{formatCount(i.pieces)} шт.</span></p>
              <div className="hbar" aria-hidden="true"><i style={{ width: `${Math.max(1, (size(i) / max) * 100)}%` }} /></div>
            </div>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function OverviewPage() {
  const { me, today, dataVersion } = useSession();
  useTheme(); // legend swatches follow the theme
  const { preset, range, update } = usePeriod(today);
  const { cur, prev, error, reload } = useMetrics(range, dataVersion);
  const calendar = useCalendar(range, dataVersion);
  const [planVersion, setPlanVersion] = useState(0);
  const plan = usePlans(planVersion);
  const [planning, setPlanning] = useState(false);
  const [open, setOpen] = useState<{ dept: Dept; date: string } | null>(null);
  const openDay = (dept: Dept, date: string) => setOpen({ dept, date });

  const p = cur?.production ?? null;
  const s = cur?.sales ?? null;
  const f = cur?.finance ?? null;
  const w = cur?.warehouse ?? null;
  const dates = (p?.days ?? s?.days ?? f?.days ?? w?.days ?? []).map(d => d.date);
  const views = useMemo(() => Object.fromEntries(DAILY_DEPTS.map(d => [d, cur ? chartViews(d, cur)[0] : undefined])) as Record<Dept, ChartView | undefined>, [cur]);
  const key = (color: string, label: string) => <span key={label}><i className="key" style={{ background: tone(color) }} />{label}</span>;
  const legend = (dept: Dept, extra: Record<string, string> = {}) => views[dept]?.series.map(x => (x.line
    ? <span key={x.key}><i className="key-line" />{x.label}</span> : key(x.color, `${x.label}${extra[x.key] ? ` ${extra[x.key]}` : ''}`)));
  const director = isCompanyReviewer(me.grants);

  const stock = w ? (w.totalStockG !== null ? { grams: w.totalStockG, date: null as string | null } : lastStock(w)) : null;
  const low = w?.materials.filter(belowMin).length ?? 0;

  return (
    <div className="page page-summary">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatDayTitle(today)}</p>
          <div className="title-row"><h1>{director ? 'Что важно сегодня' : 'Сводка'}</h1><Help>
            <p>Все цифры — только по отчётам, которые подтвердил руководитель. Отправленные, но не проверенные отчёты сюда не попадают.</p>
            <p>Период справа вверху: «Даты…» — любые два числа. Панели и графики сразу пересчитываются.</p>
            <p>Пустой день на графике и пустая клетка значат «отчёта нет», а не ноль. Нажмите на день, чтобы открыть его отчёт.</p>
            <p>Подробности участка — «Открыть →» на панели или раздел в меню.</p>
          </Help></div>
        </div>
        <div data-guide="overview-period"><PeriodPicker today={today} preset={preset} range={range} onChange={update} /></div>
      </header>

      <div className="row-top">
        <Attention plan={plan} onOpenDay={openDay} onPlan={() => setPlanning(true)} />
        {calendar && calendar.depts.length > 0 && (
          <article className="card cal-card">
            <div className="panel-head"><h2>Отчёты по дням</h2><span className="muted small">{rangeTitle(range)}</span></div>
            <ReportCalendar calendar={calendar} today={today} onOpen={openDay} />
            <p className="cal-hint">Нажмите на клетку — откроется отчёт участка за этот день. Пустая клетка значит «отчёта нет», а не ноль: такие дни не попадают в цифры ниже.</p>
          </article>
        )}
      </div>

      {error && <Banner tone="error">{error}</Banner>}
      {!cur && !error && <Skeleton kind="overview" />}

      {cur && (
        <>
          <p className="period-note muted small">Показатели за {rangeTitle(range)} · только подтверждённые отчёты</p>
          <div className="panels" data-guide="overview-metrics">
            {p && (
              <DeptPanel dept="production" icon="factory" title={DEPT_LABEL.production} value={pieces(p.produced)} dates={dates} view={views.production} onOpenDay={openDay}
                coverage={p.coverage} legend={legend('production')}
                sub={<>
                  {p.planFactPct !== null && <b className={p.planFactPct >= 100 ? 'num-good' : p.planFactPct < 80 ? 'num-warn' : ''}>{pct(Math.round(p.planFactPct))} плана</b>}
                  {p.coverage.approved > 0 && <span>за {days(p.coverage.approved)} с отчётами</span>}
                  <Delta d={change(p.produced, prev?.production?.produced, p.coverage, prev?.production?.coverage)} />
                </>} />
            )}
            {s && (
              <DeptPanel dept="sales" icon="cart" title={DEPT_LABEL.sales} value={roundTiyn(s.revenueTiyn)} dates={dates} view={views.sales} onOpenDay={openDay}
                coverage={s.coverage} legend={legend('sales')}
                sub={<><span>выручка{s.soldPieces !== null ? ` · продано ${pieces(s.soldPieces)}` : ''}</span><Delta d={change(s.revenueTiyn, prev?.sales?.revenueTiyn, s.coverage, prev?.sales?.coverage)} /></>} />
            )}
            {f && (
              <DeptPanel dept="finance" icon="wallet" title="Деньги" dates={dates} view={views.finance} onOpenDay={openDay} coverage={f.coverage}
                value={roundTiyn(f.balance.valueTiyn ?? f.balance.lastKnownTiyn)}
                legend={legend('finance', { in: shortTiyn(f.inflowTiyn), out: shortTiyn(f.outflowTiyn) })}
                sub={<span>{f.balance.valueTiyn !== null ? `на счетах и в кассе · на ${formatDateShort(f.balance.asOf)}`
                  : f.balance.lastKnownDate ? `на счетах и в кассе · последний известный, на ${formatDateShort(f.balance.lastKnownDate)}` : f.balance.reason ?? 'остаток неизвестен'}</span>} />
            )}
            {w && (
              <DeptPanel dept="warehouse" icon="box" title="Склад сырья" dates={dates} view={views.warehouse} onOpenDay={openDay} coverage={w.coverage}
                value={roundKg(stock?.grams)} legend={legend('warehouse')}
                sub={<>
                  {low > 0 && <b className="num-warn">{low} {plural(low, 'позиция', 'позиции', 'позиций')} ниже минимума</b>}
                  <span>{stock?.date ? `последний известный, на ${formatDateShort(stock.date)}` : stock ? `на ${formatDateShort(range.to)}` : 'остаток известен не по всем материалам'}</span>
                </>} />
            )}
          </div>
          <div className={`row-bottom${s && s.byItem.some(i => i.pieces > 0) && p ? '' : ' row-bottom-one'}`}>
            {s && <BestSellers sales={s} />}
            {p && <PlanCard plan={plan} progress={p.planByItem ?? []} onChanged={reload} />}
          </div>
        </>
      )}

      {planning && plan.plans && (
        <PlanDialog plans={plan.plans} current={plan.current} onClose={() => setPlanning(false)} onSaved={() => { setPlanning(false); setPlanVersion(v => v + 1); reload(); }} />
      )}
      {open && <DayDialog dept={open.dept} date={open.date} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
