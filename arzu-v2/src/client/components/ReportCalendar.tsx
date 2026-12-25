// «Отчёты по дням»: one row per department, one cell per day. A click opens that day's report.
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { DEPT_LABEL, type Dept } from '../../shared/depts';
import { addDays, daysInRange, formatDateLong, formatDateShort } from '../../shared/dates';
import type { CalendarDay, ReportCalendar as Calendar } from '../../shared/types';
import { api } from '../api';
import type { Range } from './Period';

export type CellStatus = CalendarDay['status'] | 'missing';
export const CELL_TEXT: Record<CellStatus, string> = {
  approved: 'Подтверждён', submitted: 'Ждёт проверки', returned: 'Возвращён на исправление', draft: 'Черновик, не отправлен', missing: 'Нет отчёта',
};
const LEGEND: CellStatus[] = ['approved', 'submitted', 'returned', 'draft', 'missing'];
const LEGEND_TEXT: Record<CellStatus, string> = { ...CELL_TEXT, returned: 'Возвращён', draft: 'Черновик' };
const MAX_CELLS = 31;
const PHONE_CELLS = 14;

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
  // Long periods show their last month: older days are in «Реестр».
  const from = daysInRange(calendar.from, calendar.to).length > MAX_CELLS ? addDays(calendar.to, -(MAX_CELLS - 1)) : calendar.from;
  const dates = useMemo(() => daysInRange(from, calendar.to), [from, calendar.to]);
  const rows = calendar.depts.filter(d => !depts || depts.includes(d.dept));
  const n = dates.length;
  const old = (i: number) => (i < n - PHONE_CELLS ? ' cal-old' : '');
  const total = daysInRange(calendar.from, calendar.to).length;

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
  // Date marks: four on a wide screen, two on a phone, always with the last day.
  const mark = (i: number) => {
    if (i === n - 1) return dates[i] === today ? 'сегодня' : formatDateShort(dates[i]);
    if (n <= 10) return formatDateShort(dates[i]);
    const step = Math.max(7, Math.ceil(n / 4));
    return i % step === 0 && i <= n - 7 ? formatDateShort(dates[i]) : null;
  };
  const phoneMark = (i: number) => (n > PHONE_CELLS ? i === n - PHONE_CELLS || i === n - PHONE_CELLS + 7 : false);

  return (
    <div className="cal-wrap" onMouseLeave={() => setTip(null)}>
      <div className={`cal${selected && dates.includes(selected) ? ' cal-chosen' : ''}`} style={{ ['--cells' as string]: n, ['--cells-phone' as string]: Math.min(n, PHONE_CELLS) }}>
        {rows.map(row => {
          const by = new Map(row.days.map(d => [d.date, d]));
          const approved = row.days.filter(d => d.status === 'approved').length;
          return (
            <div className="cal-row" key={row.dept} role="group" aria-label={DEPT_LABEL[row.dept]}>
              <span className="cal-dept">{DEPT_LABEL[row.dept]}</span>
              {dates.map((date, i) => {
                const day = by.get(date);
                const status: CellStatus = day?.status ?? 'missing';
                const title = `${DEPT_LABEL[row.dept]} · ${formatDateLong(date)}`;
                return (
                  <button key={date} type="button" tabIndex={i === n - 1 ? 0 : -1} className={`cell cell-${status}${day?.correction ? ' cell-correction' : ''}${date === selected ? ' cell-selected' : ''}${old(i)}`} aria-pressed={selected === null ? undefined : date === selected}
                    aria-label={`${title}: ${describe(day)}`} onKeyDown={move}
                    onMouseEnter={e => show(e.currentTarget, title, day)} onFocus={e => show(e.currentTarget, title, day)} onBlur={() => setTip(null)}
                    onClick={() => { setTip(null); onOpen(row.dept, date); }} />
                );
              })}
              <span className="cal-n" title="Подтверждено дней за период">{approved}/{total}</span>
            </div>
          );
        })}
        <div className="cal-row cal-marks" aria-hidden="true">
          <span />
          {dates.map((date, i) => {
            const text = mark(i);
            const phone = phoneMark(i);
            return (
              <span key={date} className={`cal-mark${old(i)}${i === n - 1 && n > 10 ? ' cal-mark-last' : ''}${phone && !text ? ' cal-mark-phone' : ''}${text && !phone && i !== n - 1 && n > PHONE_CELLS ? ' cal-mark-wide' : ''}`}>
                {text ?? (phone ? formatDateShort(date) : '')}
              </span>
            );
          })}
          <span />
        </div>
      </div>
      <div className="cal-legend">
        {LEGEND.filter(s => s !== 'returned' || rows.some(r => r.days.some(d => d.status === 'returned'))).map(s => (
          <span key={s}><i className={`cell cell-${s}`} />{LEGEND_TEXT[s]}</span>
        ))}
      </div>
      {total > n && <p className="muted small">Период длиннее месяца: показаны последние {n} дн., числа справа — за весь период.</p>}
      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }} role="presentation">
          <strong>{tip.title}</strong><span>{tip.text}</span><span className="muted">{tip.next}</span>
        </div>
      )}
    </div>
  );
}
