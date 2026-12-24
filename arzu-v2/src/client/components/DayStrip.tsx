// The last seven days above the report: which are accepted, which still wait for the person. A tap
// opens the day; arrows go to earlier weeks.
import { useEffect, useMemo, useState } from 'react';
import type { Dept } from '../../shared/depts';
import { addDays, daysInRange, formatDayTitle, formatWeekday } from '../../shared/dates';
import type { CalendarDay, ReportCalendar } from '../../shared/types';
import { api } from '../api';
import { cacheGet, cacheSet } from '../offline';
import { Icon } from './Icon';

export type DayState = CalendarDay['status'] | 'missing';
/** What the open day looks like right now, including changes that have not reached the server. */
export interface LiveDay { date: string; status: DayState }

const TEXT: Record<DayState, string> = {
  approved: 'принят', submitted: 'на проверке', returned: 'вернули — исправьте', draft: 'черновик, не отправлен', missing: 'не сдан — можно дописать',
};
const SIGN: Record<DayState, string> = { approved: '✓', submitted: '…', returned: '!', draft: '', missing: '' };
const WEEK = 7;

/** The status of each day of the shown week; survives without a network from the last visit. */
export function useWeek(dept: Dept, end: string, version: unknown): Map<string, DayState> | null {
  const from = addDays(end, -(WEEK - 1));
  const [state, setState] = useState<{ key: string; days: Map<string, DayState> } | null>(null);
  const key = `week:${dept}:${end}`;
  useEffect(() => {
    let live = true;
    const put = (list: CalendarDay[]) => { if (live) setState({ key, days: new Map(list.map(d => [d.date, d.correction ?? d.status])) }); };
    api.get<ReportCalendar>(`/report-calendar?from=${from}&to=${end}`)
      .then(c => { const list = c.depts.find(d => d.dept === dept)?.days ?? []; put(list); void cacheSet(key, list); })
      .catch(async () => { const cached = await cacheGet<CalendarDay[]>(key); if (cached) put(cached); });
    return () => { live = false; };
  }, [key, dept, from, end, version]);
  return state?.key === key ? state.days : null;
}

export function DayStrip({ days, end, today, selected, live, onSelect, onWeek }: {
  days: Map<string, DayState> | null; end: string; today: string; selected: string; live: Map<string, DayState> | null;
  onSelect: (date: string) => void; onWeek: (end: string) => void;
}) {
  const dates = useMemo(() => daysInRange(addDays(end, -(WEEK - 1)), end), [end]);
  const status = (date: string): DayState => live?.get(date) ?? days?.get(date) ?? 'missing';
  const known = days !== null;
  const present = [...new Set(dates.filter(d => known && !(d === today && status(d) === 'missing')).map(status))];
  return (
    <section className="days" aria-label="Дни">
      <div className="days-row">
        <button type="button" className="days-arrow" aria-label="Неделей раньше" title="Неделей раньше" onClick={() => onWeek(addDays(end, -WEEK))}><Icon name="left" /></button>
        <div className="days-grid" role="group">
          {dates.map(d => {
            const s = status(d);
            const calm = d === today && s === 'missing'; // today is still being worked
            return (
              <button key={d} type="button" className={`day day-is-${calm ? 'today' : s}${d === selected ? ' day-on' : ''}`} aria-pressed={d === selected}
                aria-label={`${formatDayTitle(d)}: ${known ? (calm ? 'сегодня, ещё не сдан' : TEXT[s]) : 'статус загружается'}`} onClick={() => onSelect(d)}>
                <small>{formatWeekday(d)}</small><b>{Number(d.slice(8))}</b><i aria-hidden="true">{known ? SIGN[s] : ''}</i>
              </button>
            );
          })}
        </div>
        <button type="button" className="days-arrow" aria-label="Неделей позже" title="Неделей позже" disabled={end >= today} onClick={() => onWeek(addDays(end, WEEK) > today ? today : addDays(end, WEEK))}><Icon name="right" /></button>
      </div>
      {present.length > 0 && (
        <p className="days-legend">{(['approved', 'submitted', 'returned', 'draft', 'missing'] as const).filter(s => present.includes(s)).map(s => (
          <span key={s} className={`day-is-${s}`}><i aria-hidden="true">{SIGN[s]}</i>{TEXT[s]}</span>
        ))}</p>
      )}
    </section>
  );
}
