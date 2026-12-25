import { useCallback, useEffect, useState } from 'react';
import type { Dept } from '../../shared/depts';
import { formatDateShort } from '../../shared/dates';
import { formatCount } from '../../shared/numbers';
import type { Task } from '../../shared/types';
import { api } from '../api';
import { cacheGet, cacheSet } from '../offline';
import { itemLabel } from './ProductionForm';

export interface TaskFill { itemId: string; unit: string; qty: number }

/** How much of a task line is still to be done, expressed in the task's unit when it divides evenly. */
export function remainingFill(line: Task['lines'][number]): TaskFill | null {
  const left = line.pieces - line.doneApprovedPieces - line.donePendingPieces;
  if (left <= 0) return null;
  return left % line.piecesPerUnit === 0
    ? { itemId: line.itemId, unit: line.unit, qty: left / line.piecesPerUnit }
    : { itemId: line.itemId, unit: 'шт.', qty: left };
}

export function TaskProgress({ line }: { line: Task['lines'][number] }) {
  const pct = (n: number) => Math.min(100, Math.round((n / line.pieces) * 100));
  const done = line.doneApprovedPieces + line.donePendingPieces;
  return (
    <div className="task-line">
      <div className="task-line-head">
        <span>{itemLabel({ name: line.itemName, variant: line.itemVariant })}</span>
        <span className="muted small">{formatCount(done)} из {formatCount(line.pieces)} шт. ({line.qty} {line.unit})</span>
      </div>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={line.pieces} aria-valuenow={done}
        aria-label={`Выполнено ${done} из ${line.pieces} шт.`}>
        <span className="progress-approved" style={{ width: `${pct(line.doneApprovedPieces)}%` }} />
        <span className="progress-pending" style={{ width: `${pct(done) - pct(line.doneApprovedPieces)}%` }} />
      </div>
      {line.donePendingPieces > 0 && <p className="muted small">из них {formatCount(line.donePendingPieces)} шт. ещё не подтверждены</p>}
    </div>
  );
}

/**
 * Tasks published for this department and day, shown above the daily form.
 * Purely helpful: reports work without tasks, and output fills tasks automatically.
 */
export function TasksPanel({ dept, date, onFill, readOnly, refreshKey }: {
  dept: Dept; date: string; onFill: ((f: TaskFill) => void) | null; readOnly: boolean; refreshKey: unknown;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const load = useCallback(async () => {
    const key = `tasks:${dept}:${date}`;
    try {
      const list = (await api.get<Task[]>(`/tasks?dept=${dept}&activeOn=${date}`));
      setTasks(list);
      void cacheSet(key, list);
    } catch {
      const cached = await cacheGet<Task[]>(key);
      if (cached) setTasks(cached);
    }
  }, [dept, date]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  // On a phone the form itself comes first; the list opens with one tap.
  const [wide] = useState(() => window.matchMedia('(min-width: 761px)').matches);
  if (!tasks.length) return null;
  const overdue = tasks.filter(t => t.overdue).length;
  return (
    <details className="card tasks-panel" open={wide}>
      <summary>Задания на этот день ({tasks.length}){overdue > 0 && <span className="small diff-warn"> · просрочено: {overdue}</span>}</summary>
      <p className="muted small">Выпуск из отчёта засчитывается в задания автоматически. Отчёт можно отправить и без заданий.</p>
      <ul className="task-list">
        {tasks.map(t => (
          <li key={t.id} className={t.overdue ? 'task-overdue' : ''}>
            <div className="task-title">
              <strong>{t.title}</strong>
              {t.dueDate && <span className={`small ${t.overdue ? 'diff-warn' : 'muted'}`}> · срок {formatDateShort(t.dueDate)}</span>}
              {t.assigneeName && <span className="muted small"> · {t.assigneeName}</span>}
            </div>
            {t.note && <p className="small">{t.note}</p>}
            {t.lines.map(l => {
              const fill = remainingFill(l);
              return (
                <div key={l.id} className="task-row">
                  <TaskProgress line={l} />
                  {fill && onFill && !readOnly && (
                    <button type="button" className="btn btn-small" onClick={() => onFill(fill)}>
                      + {fill.qty} {fill.unit} в отчёт
                    </button>
                  )}
                </div>
              );
            })}
          </li>
        ))}
      </ul>
    </details>
  );
}
