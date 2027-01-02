// «Отчёты по дням»: one row per department, one cell per day. A click opens that day's report.
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { DEPT_LABEL, type Dept } from '../../shared/depts';
import { daysInRange, formatDateLong, formatDateShort, formatWeekday } from '../../shared/dates';
import type { CalendarDay, ReportCalendar as Calendar } from '../../shared/types';
import { api } from '../api';
import { useNarrow } from '../narrow';
import { Icon } from './Icon';
import type { Range } from './Period';

export type CellStatus = CalendarDay['status'] | 'missing';
export const CELL_TEXT: Record<CellStatus, string> = {
  approved: 'Подтверждён', submitted: 'Ждёт проверки', returned: 'Возвращён на исправление', draft: 'Черновик, не отправлен', missing: 'Нет отчёта',
};
const LEGEND: CellStatus[] = ['approved', 'submitted', 'returned', 'draft', 'missing'];
const LEGEND_TEXT: Record<CellStatus, string> = { ...CELL_TEXT, returned: 'Возвращён', draft: 'Черновик' };
const MAX_CELLS = 31;
const WEEK = 7; // a phone shows a week with cells for a finger and turns over the weeks

export function useCalendar(range: Range, dataVersion: number): Calendar | null {
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  useEffect(() => {
    let live = true;
    api.get<Calendar>(`/report-calendar?from=${range.from}&to=${range.to}`).then(c => { if (live) setCalendar(c); }, () => { if (live) setCalendar(null); });
    return () => { live = false; };
  }, [range.from, range.to, dataVersion]);
  return calendar;
}

export function ReportCalendar({ calendar, depts, today, onOpen, selected = null, hint }: {
  calendar: Calendar; depts?: Dept[]; today: string; onOpen: (dept: Dept, date: string) => void;
  /** The day chosen on the page: the others step back. */
  selected?: string | null;
  /** What a click on this cell does, for the tooltip. */
  hint?: (status: CellStatus, correction: CalendarDay['correction']) => string;
}) {
  const [tip, setTip] = useState<{ x: number; y: number; title: string; text: string; next: string } | null>(null);
  const narrow = useNarrow();
  const all = useMemo(() => daysInRange(calendar.from, calendar.to), [calendar.from, calendar.to]);
  const total = all.length;
  const weekly = narrow && total > 1;
  const [back, setBack] = useState(0); // weeks before the last one
  useEffect(() => setBack(0), [calendar.from, calendar.to]);
  // A day chosen elsewhere on the page brings its week with it.
  useEffect(() => { const i = selected ? all.indexOf(selected) : -1; if (i >= 0) setBack(Math.floor((total - 1 - i) / WEEK)); }, [selected, all, total]);
  // Long periods show their last month on a wide screen: older days are in «Реестр».
  const dates = useMemo(() => {
    if (!weekly) return all.slice(-MAX_CELLS);
    const end = total - back * WEEK;
    return all.slice(Math.max(0, end - WEEK), end);
  }, [weekly, all, total, back]);
  const rows = calendar.depts.filter(d => !depts || depts.includes(d.dept));
  const n = dates.length;

  const describe = (day: CalendarDay | undefined) => {
    if (!day) return CELL_TEXT.missing;
    const extra = [day.noActivity ? 'в этот день не работали' : '', day.correction ? 'есть исправление' : ''].filter(Boolean).join(', ');
    return CELL_TEXT[day.status] + (extra ? ` · ${extra}` : '');
  };
  // One Tab stop per row; arrows move along the days.
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    let next = (step < 0 ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling) as HTMLElement | null;
    if (!(next instanceof HTMLButtonElement)) next = null;
    next?.focus();
  };
  const show = (el: HTMLElement, title: string, day: CalendarDay | undefined) => {
    const r = el.getBoundingClientRect();
    setTip({ x: Math.min(Math.max(r.left + r.width / 2, 110), window.innerWidth - 110), y: r.top, title, text: describe(day), next: hint?.(day?.status ?? 'missing', day?.correction ?? null) ?? 'Нажмите — откроется отчёт' });
  };
  // Date marks: four on a wide screen, always with the last day.
  const mark = (i: number) => {
    if (i === n - 1) return dates[i] === today ? 'сегодня' : formatDateShort(dates[i]);
    if (n <= 10) return formatDateShort(dates[i]);
    const step = Math.max(7, Math.ceil(n / 4));
    return i % step === 0 && i <= n - 7 ? formatDateShort(dates[i]) : null;
  };

  return (
    <div className="cal-wrap" onMouseLeave={() => setTip(null)}>
      {weekly && total > WEEK && (
        <div className="cal-week">
          <button type="button" className="icon-button" aria-label="Неделя раньше" disabled={dates[0] === all[0]} onClick={() => setBack(b => b + 1)}><Icon name="left" /></button>
          <span aria-live="polite">{dates.length > 1 ? `${formatDateShort(dates[0])} — ${formatDateShort(dates[n - 1])}` : formatDateShort(dates[0])}</span>
          <button type="button" className="icon-button" aria-label="Неделя позже" disabled={back === 0} onClick={() => setBack(b => b - 1)}><Icon name="right" /></button>
        </div>
      )}
      <div className={`cal${weekly ? ' cal-weekly' : ''}${selected && dates.includes(selected) ? ' cal-chosen' : ''}`} style={{ ['--cells' as string]: weekly ? WEEK : n }}>
        {weekly && (
          <div className="cal-row cal-days" aria-hidden="true">
            {dates.map(date => <span key={date} className={date === today ? 'cal-today' : ''}>{formatWeekday(date)}<b>{Number(date.slice(8))}</b></span>)}
          </div>
        )}
        {rows.map(row => {
          const by = new Map(row.days.map(d => [d.date, d]));
          const approved = row.days.filter(d => d.status === 'approved').length;
          return (
            <div className="cal-row" key={row.dept} role="group" aria-label={DEPT_LABEL[row.dept]}>
              <span className="cal-dept" data-dept={row.dept}>{DEPT_LABEL[row.dept]}</span>
              {dates.map((date, i) => {
                const day = by.get(date);
                const status: CellStatus = day?.status ?? 'missing';
                const title = `${DEPT_LABEL[row.dept]} · ${formatDateLong(date)}`;
                return (
                  <button key={date} type="button" tabIndex={i === n - 1 ? 0 : -1} className={`cell cell-${status}${day?.correction ? ' cell-correction' : ''}${date === selected ? ' cell-selected' : ''}`} aria-pressed={selected === null ? undefined : date === selected}
                    aria-label={`${title}: ${describe(day)}`} onKeyDown={move}
                    onMouseEnter={e => show(e.currentTarget, title, day)} onFocus={e => show(e.currentTarget, title, day)} onBlur={() => setTip(null)}
                    onClick={() => { setTip(null); onOpen(row.dept, date); }} />
                );
              })}
              <span className="cal-n" title="Подтверждено дней за период">{approved}/{total}</span>
            </div>
          );
        })}
        {!weekly && <div className="cal-row cal-marks" aria-hidden="true">
          <span />
          {dates.map((date, i) => {
            return <span key={date} className={`cal-mark${i === n - 1 && n > 10 ? ' cal-mark-last' : ''}`}>{mark(i) ?? ''}</span>;
          })}
          <span />
        </div>}
      </div>
      <div className="cal-legend">
        {LEGEND.filter(s => s !== 'returned' || rows.some(r => r.days.some(d => d.status === 'returned'))).map(s => (
          <span key={s}><i className={`cell cell-${s}`} />{LEGEND_TEXT[s]}</span>
        ))}
      </div>
      {!weekly && total > n && <p className="muted small">Период длиннее месяца: показаны последние {n} дн., числа справа — за весь период.</p>}
      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }} role="presentation">
          <strong>{tip.title}</strong><span>{tip.text}</span><span className="muted">{tip.next}</span>
        </div>
      )}
    </div>
  );
}
