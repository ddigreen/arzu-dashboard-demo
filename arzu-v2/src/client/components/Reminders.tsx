// The person's own reports for today that still wait for them, shown on every page but the report itself.
import { DEPT_LABEL } from '../../shared/depts';
import type { Reminder } from '../../shared/types';
import { Banner } from './ui';

export const REMINDER_TEXT: Record<Reminder['status'], string> = {
  returned: 'возвращён на исправление', draft: 'черновик не отправлен', missing: 'отчёт ещё не отправлен',
};

export function Reminders({ list }: { list: Reminder[] }) {
  if (!list.length) return null;
  return (
    <div className="report-reminder" role="status">
      <Banner tone="warn" action={<a className="btn btn-small" href={`#/report?dept=${list[0].dept}`}>Открыть отчёт</a>}>
        <strong>Отчёт за сегодня требует внимания</strong>
        <div>{list.map(r => `${DEPT_LABEL[r.dept]} — ${REMINDER_TEXT[r.status]}`).join(' · ')}</div>
      </Banner>
    </div>
  );
}
