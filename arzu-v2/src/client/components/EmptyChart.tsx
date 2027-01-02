// Instead of a chart without a single approved report: what will be here, why it is not, and the next step.
import type { ReactNode } from 'react';
import { type Dept, can } from '../../shared/depts';
import { type Pending, dateList } from '../../shared/pending';
import { useSession } from '../session';

const WHAT: Record<Exclude<Dept, 'accounting'>, string> = {
  production: 'график выпуска по дням', sales: 'график выручки по дням', finance: 'график поступлений и выплат по дням', warehouse: 'график прихода и выдачи сырья по дням',
};
const BARS = [46, 62, 54, 0, 70, 58, 76, 64, 0, 82, 68, 74, 60, 88];

export function EmptyChart({ dept, pending, onReview, onEarlier }: {
  dept: Exclude<Dept, 'accounting'>; pending: Pending; onReview?: (date: string) => void;
  /** Shows the days just before this period, when they do have approved reports. */
  onEarlier?: () => void;
}) {
  const { me } = useSession();
  const { kind, dates } = pending;
  const mayReview = can(me.grants, 'review', dept);
  const one = dates.length === 1;
  const text: ReactNode = {
    submitted: <>{one ? 'Отчёт сдан' : 'Отчёты сданы'}, но ещё не {one ? 'принят' : 'приняты'}: {dateList(dates)}.</>,
    returned: <>{one ? 'Отчёт возвращён' : 'Отчёты возвращены'} на исправление: {dateList(dates)}.</>,
    draft: <>{one ? 'Отчёт начат' : 'Отчёты начаты'}, но не {one ? 'отправлен' : 'отправлены'} на проверку: {dateList(dates)}. {mayReview && 'Отправляет сотрудник участка в «Моём отчёте».'}</>,
    none: <>За этот период отчёты ещё не сдавали.</>,
  }[kind];
  return (
    <div className="empty-chart">
      <div className="empty-bars" aria-hidden="true">{BARS.map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
      <div className="empty-words">
        <strong>Здесь будет {WHAT[dept]}</strong>
        <span>{text} {mayReview ? 'График строится по отчётам, которые вы приняли.' : 'График строится по отчётам, которые принял руководитель.'}</span>
        <span className="btn-row">
          {kind === 'submitted' && mayReview && onReview && <button type="button" className="btn btn-small btn-primary" onClick={() => onReview(dates[0])}>Проверить</button>}
          {(kind === 'draft' || kind === 'returned') && <a className="btn btn-small" href={`#/registry?status=${kind}`}>{kind === 'draft' ? 'Открыть черновики' : 'Открыть возвращённые'}</a>}
          {onEarlier && <button type="button" className="btn btn-small" onClick={onEarlier}>Показать дни раньше</button>}
        </span>
      </div>
    </div>
  );
}
