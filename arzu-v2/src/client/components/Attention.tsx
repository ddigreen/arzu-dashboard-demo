// «Требует внимания»: what needs the director's hand today, most urgent first, each line with its
// next step. Everything comes from live data; an empty list means there is nothing to do.
import { type ReactNode, useEffect, useState } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, can, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import { addDays, formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg } from '../../shared/numbers';
import type { DayStatus, MaterialStock, ReportSummary, Task } from '../../shared/types';
import { api } from '../api';
import { belowMin, plural } from '../metricsView';
import { useSession } from '../session';
import type { usePlans } from './PlanCard';
import { StaffList, assignHref, useStaff, useStaffHint } from './StaffHint';

type Tone = 'bad' | 'warn' | 'soft';
interface Line {
  key: string;
  tone: Tone;
  title: string;
  why: ReactNode;
  /** One next step: a link, or a button. */
  action?: { label: string; href?: string; run?: () => void; primary?: boolean };
  /** More details under the line, opened by a button with this name. */
  details?: { label: string; body: ReactNode };
}

const STATUS_TEXT: Record<DayStatus['depts'][number]['status'], string> = {
  approved: 'Подтверждён', submitted: 'Ждёт проверки', returned: 'Возвращён', draft: 'Не отправлен', missing: 'Нет отчёта',
};
const EVENING = 17; // before this hour a missing report for today is normal

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} и ${names.at(-1)}`);
const late = (s: DayStatus['depts'][number]) => s.status === 'missing' || s.status === 'draft' || s.status === 'returned';
const reason = (s: DayStatus['depts'][number]) => {
  const who = s.author ?? s.responsible.join(', ');
  if (s.status === 'draft') return `${DEPT_LABEL[s.dept]} — черновик не отправлен${who ? ` (${who})` : ''}`;
  if (s.status === 'returned') return `${DEPT_LABEL[s.dept]} — ждёт исправления${who ? ` (${who})` : ''}`;
  return `${DEPT_LABEL[s.dept]} — ${who ? `отвечает ${who}` : 'никто не назначен'}`;
};

function useLoaded<T>(path: string | null, version: unknown): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!path) { setValue(null); return; }
    let live = true;
    api.get<T>(path).then(v => { if (live) setValue(v); }, () => { if (live) setValue(null); });
    return () => { live = false; };
  }, [path, version]);
  return value;
}

/** The most urgent lines are first, the rest open with one tap; a phone shows fewer. */
const SHORT = window.matchMedia('(max-width: 760px)').matches ? 3 : 5;

export function Attention({ plan, onOpenDay, onPlan }: {
  plan: ReturnType<typeof usePlans>; onOpenDay: (dept: Dept, date: string) => void; onPlan: () => void;
}) {
  const { me, today, dataVersion, queue, requests } = useSession();
  const g = me.grants;
  const reviews = DAILY_DEPTS.some(d => can(g, 'review', d));
  const manages = isAdmin(g) || isCompanyReviewer(g);
  const waiting = useLoaded<ReportSummary[]>(queue > 0 ? '/review-queue' : null, `${dataVersion}:${queue}`);
  const yesterday = addDays(today, -1);
  const now = useLoaded<DayStatus>(reviews ? `/day-status?date=${today}` : null, dataVersion);
  const before = useLoaded<DayStatus>(reviews ? `/day-status?date=${yesterday}` : null, dataVersion);
  // Stock at the end of today: the day before tomorrow.
  const stock = useLoaded<{ materials: MaterialStock[] }>(can(g, 'view', 'warehouse') ? `/warehouse/stock?date=${addDays(today, 1)}` : null, dataVersion);
  const tasks = useLoaded<Task[]>('/tasks?status=published', dataVersion);
  const [staffHidden, hideStaff] = useStaffHint(me.id);
  const staff = useStaff(manages && !staffHidden, dataVersion);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const dayDetails = (st: DayStatus) => (
    <ul className="att-days">
      {st.depts.filter(late).map(d => (
        <li key={d.dept}>
          <span><strong>{DEPT_LABEL[d.dept]}</strong> <span className={`badge day-${d.status}`}>{STATUS_TEXT[d.status]}</span></span>
          <span className="muted small">{d.responsible.length ? `Вносят: ${d.responsible.join(', ')}` : 'Никто не назначен на участок'}</span>
          <span className="btn-row">
            <button type="button" className="btn btn-small" onClick={() => onOpenDay(d.dept, st.date)}>Открыть день</button>
            {manages && !d.responsible.length && <a className="btn btn-small btn-primary" href={assignHref(d.dept)}>Назначить сотрудника</a>}
          </span>
        </li>
      ))}
    </ul>
  );

  const lines: Line[] = [];
  if (queue > 0) {
    const names = waiting ? [...new Set(waiting.map(r => `${DEPT_LABEL[r.dept]} за ${r.date === today ? 'сегодня' : r.date === yesterday ? 'вчера' : formatDateShort(r.date)}`))] : [];
    lines.push({
      key: 'queue', tone: 'warn', title: `${queue} ${plural(queue, 'отчёт ждёт', 'отчёта ждут', 'отчётов ждут')} вашей проверки`,
      why: names.length ? `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` и ещё ${names.length - 3}` : ''}` : 'Цифры попадут в показатели после подтверждения',
      action: { label: 'Проверить', href: '#/review', primary: true },
    });
  }
  const missed = before?.depts.filter(late) ?? [];
  if (before && missed.length) {
    lines.push({
      key: 'yesterday', tone: 'bad', title: `Не сдан отчёт за вчера: ${list(missed.map(d => DEPT_LABEL[d.dept]))}`,
      why: missed.map(reason).join(' · '), details: { label: 'Кто ответственный', body: dayDetails(before) },
    });
  }
  const evening = new Date().getHours() >= EVENING;
  const notYet = now?.depts.filter(late) ?? [];
  const todayLine: Line | null = now && notYet.length ? {
    key: 'today', tone: evening ? 'bad' : 'soft',
    title: evening ? `Не сдан отчёт за сегодня: ${list(notYet.map(d => DEPT_LABEL[d.dept]))}` : `Сегодня ещё не сдали отчёт: ${list(notYet.map(d => DEPT_LABEL[d.dept]))}`,
    why: evening ? notYet.map(reason).join(' · ') : 'Обычно отчёт сдают в конце смены',
    details: { label: 'Кто ответственный', body: dayDetails(now) },
  } : null;
  if (todayLine && evening) lines.push(todayLine);
  for (const t of tasks?.filter(x => x.overdue) ?? []) {
    const need = t.lines.reduce((s, l) => s + l.pieces, 0);
    const made = t.lines.reduce((s, l) => s + Math.min(l.pieces, l.doneApprovedPieces), 0);
    lines.push({
      key: `task-${t.id}`, tone: 'bad', title: `Просрочено задание «${t.title}»`,
      why: `Срок был ${t.dueDate ? formatDateShort(t.dueDate) : '—'}${need ? ` · сделано ${formatCount(made)} из ${formatCount(need)} шт.` : ''} · ${DEPT_LABEL[t.dept]}`,
      action: { label: 'Открыть', href: '#/tasks' },
    });
  }
  const low = stock?.materials.filter(belowMin) ?? [];
  if (low.length === 1) {
    const m = low[0];
    lines.push({
      key: 'stock', tone: 'warn', title: `${m.label}: ниже минимума`,
      why: `${formatGramsAsKg((m.stockG ?? m.lastKnownG)!)} при минимуме ${formatGramsAsKg(m.minStockG!)}${m.lastKnownDate ? ` · на конец ${formatDateShort(m.lastKnownDate)}` : ''}`,
      action: { label: 'Склад', href: '#/warehouse' },
    });
  } else if (low.length > 1) {
    lines.push({
      key: 'stock', tone: 'warn', title: `${low.length} ${plural(low.length, 'материал', 'материала', 'материалов')} ниже минимума`,
      why: low.slice(0, 4).map(m => `${m.label} — ${formatGramsAsKg((m.stockG ?? m.lastKnownG)!)}`).join(' · ') + (low.length > 4 ? ` и ещё ${low.length - 4}` : ''),
      action: { label: 'Склад', href: '#/warehouse' },
    });
  }
  if (requests > 0) {
    lines.push({
      key: 'requests', tone: 'warn', title: `${requests} ${plural(requests, 'сотрудник просит', 'сотрудника просят', 'сотрудников просят')} новый пароль`,
      why: 'Создайте одноразовую ссылку и отправьте её человеку', action: { label: 'Ответить', href: '#/users' },
    });
  }
  if (plan.plans && !plan.isSet && plan.mayPlan && can(g, 'view', 'production')) {
    lines.push({ key: 'plan', tone: 'warn', title: 'Не задан план выпуска', why: 'Без плана нельзя сказать, успевает ли цех', action: { label: 'Задать план', run: onPlan } });
  }
  const nobody = staff?.filter(r => !r.people.length) ?? [];
  if (staff && nobody.length) {
    lines.push({
      key: 'staff', tone: 'warn', title: 'Кто вносит данные', why: nobody.length === staff.length ? 'Сотрудники ещё не назначены ни на один участок' : `Без сотрудника: ${nobody.map(r => DEPT_LABEL[r.dept]).join(', ')}`,
      details: { label: 'Назначить', body: <StaffList rows={staff} onHide={hideStaff} /> },
    });
  }
  const urgent = lines.length;
  if (todayLine && !evening) lines.push(todayLine);
  const loading = reviews && (!now || !before);

  return (
    <article className="card attention" data-guide="overview-attention">
      <div className="panel-head"><h2>Требует внимания {urgent > 0 && <span className="count">{urgent}</span>}</h2></div>
      {!lines.length && !loading && (
        <p className="att-empty"><span className="st-dot st-good" aria-hidden="true">✓</span>Срочных дел нет: отчёты сданы, склад выше минимума, задания в срок.</p>
      )}
      <ul className="att-list">
        {(all || lines.length <= SHORT + 1 ? lines : lines.slice(0, SHORT)).map(l => {
          const expanded = open === l.key;
          const toggle = () => setOpen(expanded ? null : l.key);
          return (
            <li key={l.key}>
              <span className={`st-dot st-${l.tone}`} aria-hidden="true">{l.tone === 'soft' ? '…' : l.key === 'queue' ? '…' : '!'}</span>
              <div className="att-text"><strong>{l.title}</strong><span>{l.why}</span></div>
              {l.action?.href && <a className={`btn btn-small${l.action.primary ? ' btn-primary' : ''}`} href={l.action.href}>{l.action.label}</a>}
              {l.action?.run && <button type="button" className="btn btn-small" onClick={l.action.run}>{l.action.label}</button>}
              {l.details && <button type="button" className="btn btn-small" aria-expanded={expanded} onClick={toggle}>{expanded ? 'Свернуть' : l.details.label}</button>}
              {l.details && expanded && <div className="att-details">{l.details.body}</div>}
            </li>
          );
        })}
      </ul>
      {!all && lines.length > SHORT + 1 && <button type="button" className="link-button att-more" onClick={() => setAll(true)}>Показать ещё {lines.length - SHORT}</button>}
    </article>
  );
}
