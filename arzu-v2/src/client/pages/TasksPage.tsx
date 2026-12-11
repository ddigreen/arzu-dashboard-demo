import { useCallback, useEffect, useState } from 'react';
import { DEPT_LABEL, DEPTS, can, canReadReports, deptsWith, type Dept } from '../../shared/depts';
import { formatDateShort } from '../../shared/dates';
import { TASK_STATUS_LABEL, type Item, type Task, type TaskStatus } from '../../shared/types';
import { api, errorText } from '../api';
import { itemLabel } from '../components/ProductionForm';
import { Icon } from '../components/Icon';
import { TaskProgress } from '../components/TasksPanel';
import { Banner, Empty, Field, Help, Modal, NumberInput, Segmented, Skeleton } from '../components/ui';
import { useSession } from '../session';

const ITEM_DEPTS: Dept[] = ['production', 'sales'];
type Tab = 'published' | 'draft' | 'done' | 'all';
const EMPTY_TITLE: Record<Tab, string> = {
  published: 'Заданий в работе нет', draft: 'Черновиков нет', done: 'Выполненных заданий пока нет', all: 'Заданий нет',
};

interface LineDraft { key: number; itemId: string; unit: string; qty: number | null }

function TaskDialog({ task, depts, onClose, onSaved }: { task: Task | null; depts: Dept[]; onClose: () => void; onSaved: () => void }) {
  const { today } = useSession();
  const [dept, setDept] = useState<Dept>(task?.dept ?? depts[0]);
  const [title, setTitle] = useState(task?.title ?? '');
  const [note, setNote] = useState(task?.note ?? '');
  const [startDate, setStartDate] = useState(task?.startDate ?? today);
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [lines, setLines] = useState<LineDraft[]>(task?.lines.map((l, i) => ({ key: i, itemId: l.itemId, unit: l.unit, qty: l.qty })) ?? []);
  const [items, setItems] = useState<Item[]>([]);
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const withItems = ITEM_DEPTS.includes(dept);

  useEffect(() => {
    api.get<Item[]>('/items').then(l => setItems(l.filter(i => i.kind === 'finished')), () => setItems([]));
  }, []);
  useEffect(() => {
    api.get<Array<{ id: string; name: string }>>(`/tasks/assignees?dept=${dept}`).then(setPeople, () => setPeople([]));
  }, [dept]);

  const itemBy = new Map(items.map(i => [i.id, i]));
  const addLine = () => {
    const first = items[0];
    setLines(l => [...l, { key: Date.now(), itemId: first?.id ?? '', unit: first?.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.', qty: null }]);
  };

  async function save(publish: boolean) {
    setError(null);
    if (lines.some(l => !l.qty)) { setError('Укажите количество в каждой строке.'); return; }
    const payload = {
      dept, title: title.trim(), note: note.trim() || null, startDate, dueDate: dueDate || null, assigneeId: assigneeId || null,
      lines: withItems ? lines.map(l => ({ itemId: l.itemId, unit: l.unit, qty: l.qty })) : [], publish,
    };
    setBusy(true);
    try {
      if (task) await api.put(`/tasks/${task.id}`, { ...payload, baseVersion: task.version });
      else await api.post('/tasks', payload);
      onSaved();
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  const draft = !task || task.status === 'draft';
  return (
    <Modal title={task ? 'Задание' : 'Новое задание'} onClose={onClose} wide footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        {draft && <button type="button" className="btn" disabled={busy} onClick={() => void save(false)}>Сохранить черновик</button>}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(draft)}>
          {draft ? 'Опубликовать' : 'Сохранить'}
        </button>
      </>
    }>
      {!task && depts.length > 1 && (
        <Field label="Участок">
          <select value={dept} onChange={e => { setDept(e.target.value as Dept); setAssigneeId(''); }}>
            {depts.map(d => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}
          </select>
        </Field>
      )}
      <Field label="Что сделать" htmlFor="task-title">
        <input id="task-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="Например: печенье для заказа Магнум" />
      </Field>
      <Field label="Инструкция" htmlFor="task-note" hint="Необязательно: как упаковать, особые требования">
        <textarea id="task-note" rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} />
      </Field>
      <div className="row-3">
        <Field label="Начало" htmlFor="task-start"><input id="task-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></Field>
        <Field label="Срок" htmlFor="task-due" hint="Пусто — без срока"><input id="task-due" type="date" value={dueDate} min={startDate} onChange={e => setDueDate(e.target.value)} /></Field>
        <Field label="Исполнитель" htmlFor="task-who">
          <select id="task-who" value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
            <option value="">Весь участок</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </div>
      {withItems && (
        <fieldset className="units">
          <legend>Позиции и количество</legend>
          <p className="muted small">Выполнение считается само по ежедневным отчётам участка. Можно оставить без позиций — тогда это просто поручение.</p>
          {lines.map((l, i) => {
            const item = itemBy.get(l.itemId);
            return (
              <div className="task-edit-line" key={l.key}>
                <select aria-label={`Позиция ${i + 1}`} value={l.itemId}
                  onChange={e => { const it = itemBy.get(e.target.value); setLines(ls => ls.map(x => x.key === l.key ? { ...x, itemId: e.target.value, unit: it?.units.some(u => u.unit === x.unit) ? x.unit : it?.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.' } : x)); }}>
                  {items.map(it => <option key={it.id} value={it.id}>{itemLabel(it)}</option>)}
                </select>
                <NumberInput label="Количество" value={l.qty} onChange={qty => setLines(ls => ls.map(x => x.key === l.key ? { ...x, qty } : x))} />
                <Field label="Единица">
                  <select value={l.unit} onChange={e => setLines(ls => ls.map(x => x.key === l.key ? { ...x, unit: e.target.value } : x))}>
                    {(item?.units ?? [{ unit: l.unit, piecesPerUnit: 1 }]).map(u => <option key={u.unit} value={u.unit}>{u.unit}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))}>Убрать</button>
              </div>
            );
          })}
          <div><button type="button" className="btn btn-small" onClick={addLine} disabled={!items.length}>+ Позиция</button></div>
        </fieldset>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

export function TasksPage() {
  const { me, dataVersion } = useSession();
  const managed = deptsWith(me.grants, 'review');
  const visible = DEPTS.filter(d => canReadReports(me.grants, d));
  const [tab, setTab] = useState<Tab>('published');
  const [dept, setDept] = useState<string>('');
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Task | 'new' | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ ...(dept ? { dept } : {}), ...(tab !== 'all' ? { status: tab } : {}) });
    try { setTasks(await api.get<Task[]>(`/tasks?${q}`)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [dept, tab]);
  useEffect(() => { void load(); }, [load, dataVersion]);

  async function setStatus(t: Task, status: TaskStatus) {
    try { await api.post(`/tasks/${t.id}/status`, { baseVersion: t.version, status }); await load(); } catch (e) { setError(errorText(e)); }
  }

  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'published', label: 'В работе' },
    ...(managed.length ? [{ value: 'draft' as Tab, label: 'Черновики' }] : []),
    { value: 'done', label: 'Выполненные' },
    { value: 'all', label: 'Все' },
  ];

  return (
    <div className="page page-narrow" data-guide="tasks-list">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Задания</h1><Help>
            <p>Задание — что и сколько сделать к сроку, например «2 400 шт. печенья до пятницы».</p>
            <p>Выполнение считается само по ежедневным отчётам участка — отдельно отмечать ничего не нужно. Отчёт можно сдать и без задания.</p>
            <p>Черновик задания видят только руководители; после публикации — сотрудники участка.</p>
          </Help></div>
          <p className="muted">Что нужно сделать участкам. Выполнение считается по ежедневным отчётам.</p>
        </div>
        {managed.length > 0 && <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>Новое задание</button>}
      </header>
      <div className="filters">
        <Segmented label="Статус" value={tab} onChange={setTab} options={tabs} />
        {visible.length > 1 && (
          <select aria-label="Участок" value={dept} onChange={e => setDept(e.target.value)}>
            <option value="">Все участки</option>
            {visible.map(d => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}
          </select>
        )}
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {!tasks && !error && <Skeleton kind="list" />}
      {tasks && tasks.length === 0 && (
        <Empty icon="list" title={EMPTY_TITLE[tab]}
          action={managed.length && (tab === 'published' || tab === 'draft') ? <button type="button" className="btn btn-small btn-primary" onClick={() => setEditing('new')}><Icon name="plus" />Новое задание</button> : undefined}>
          {tab === 'done' ? 'Здесь будут задания, которые участки выполнили.' : managed.length ? 'Создайте задание — участок увидит его в форме отчёта.' : 'Когда руководитель опубликует задание, оно появится здесь и в форме отчёта.'}
        </Empty>
      )}
      <ul className="task-cards">
        {tasks?.map(t => {
          const mine = can(me.grants, 'review', t.dept);
          const staff = can(me.grants, 'enter', t.dept);
          return (
            <li key={t.id} className={`card task-card${t.overdue ? ' task-overdue' : ''}`}>
              <div className="task-card-head">
                <div>
                  <span className={`badge task-${t.status}`}>{TASK_STATUS_LABEL[t.status]}</span>{' '}
                  <span className="muted small">{DEPT_LABEL[t.dept]}</span>
                  <h3>{t.title}</h3>
                  <p className="muted small">
                    с {formatDateShort(t.startDate)}{t.dueDate ? ` · срок ${formatDateShort(t.dueDate)}` : ''}
                    {t.assigneeName ? ` · ${t.assigneeName}` : ' · весь участок'}
                    {t.overdue && <strong className="diff-warn"> · просрочено</strong>}
                    {t.complete && t.status === 'published' && <strong> · выполнено по отчётам</strong>}
                  </p>
                </div>
              </div>
              {t.note && <p className="small">{t.note}</p>}
              {t.lines.map(l => <TaskProgress key={l.id} line={l} />)}
              {t.status === 'draft' && t.lines.length > 0 && <p className="muted small">Прогресс начнёт считаться после публикации.</p>}
              <div className="btn-row">
                {mine && (t.status === 'draft' || t.status === 'published') && <button type="button" className="btn btn-small" onClick={() => setEditing(t)}>Изменить</button>}
                {mine && t.status === 'draft' && <button type="button" className="btn btn-small btn-primary" onClick={() => void setStatus(t, 'published')}>Опубликовать</button>}
                {(mine || staff) && t.status === 'published' && <button type="button" className="btn btn-small" onClick={() => void setStatus(t, 'done')}>Отметить выполненным</button>}
                {mine && t.status === 'published' && <button type="button" className="btn btn-small btn-ghost" onClick={() => void setStatus(t, 'cancelled')}>Отменить</button>}
                {mine && (t.status === 'done' || t.status === 'cancelled') && <button type="button" className="btn btn-small" onClick={() => void setStatus(t, 'published')}>Вернуть в работу</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <TaskDialog task={editing === 'new' ? null : editing} depts={managed} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void load(); }} />
      )}
    </div>
  );
}
