// «Требует внимания»: what needs the director's hand today, most urgent first, each line with its
// next step. Everything comes from live data; an empty list means there is nothing to do.
import { type ReactNode, useEffect, useState } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, can, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import { addDays, formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg } from '../../shared/numbers';
import type { DayStatus, MaterialStock, Task } from '../../shared/types';
import { api } from '../api';
import { belowMin, plural } from '../metricsView';
import { useSession } from '../session';
import { Icon } from './Icon';
import type { usePlans } from './PlanCard';
import { DEPT_ICON, type Reviews, dayWord, verdictOf } from './Review';
import { reportPeriod } from './ReportView';
import { StaffList, assignHref, useStaff, useStaffHint } from './StaffHint';

type Tone = 'bad' | 'warn' | 'soft';
interface Line {
  key: string;
  tone: Tone;
  title: string;
  why: ReactNode;
  /** One next step: a link, or a button. */
  action?: { label: string; href?: string; run?: () => void };
  /** More details under the line, opened by a button with this name. */
  details?: { label: string; body: ReactNode };
}

const STATUS_TEXT: Record<DayStatus['depts'][number]['status'], string> = {
  approved: 'Подтверждён', submitted: 'Ждёт проверки', returned: 'Возвращён', draft: 'Не отправлен', missing: 'Нет отчёта',
};
const EVENING = 17; // before this hour a missing report for today is normal

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} и ${names.at(-1)}`);
const late = (s: DayStatus['depts'][number]) => s.status === 'missing' || s.status === 'draft' || s.status === 'returned';
/** Only what the title does not say; everyone responsible is under «Кто ответственный». */
const reasons = (rows: DayStatus['depts']) => {
  const notes = rows.flatMap(s => {
    if (s.status === 'draft') return [`${DEPT_LABEL[s.dept]} — черновик не отправлен${s.author ? ` (${s.author})` : ''}`];
    if (s.status === 'returned') return [`${DEPT_LABEL[s.dept]} — ждёт исправления${s.author ? ` (${s.author})` : ''}`];
    return s.responsible.length ? [] : [`${DEPT_LABEL[s.dept]} — никто не назначен`];
  });
  if (notes.length) return notes.join(' · ');
  const names = [...new Set(rows.flatMap(s => s.responsible))];
  return names.length <= 2 ? `Вносят: ${list(names)}` : `Вносят ${names.length} ${plural(names.length, 'сотрудник', 'сотрудника', 'сотрудников')}`;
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
const PHONE = window.matchMedia('(max-width: 760px)').matches;
const SHORT = PHONE ? 3 : 5;
const SHOWN_REPORTS = PHONE ? 3 : 4;
/** At this pace the material runs out within these days: time to order. */
const SOON_DAYS = 3;

export function Attention({ plan, reviews: desk, onOpenDay, onPlan }: {
  plan: ReturnType<typeof usePlans>; reviews: Reviews; onOpenDay: (dept: Dept, date: string) => void; onPlan: () => void;
}) {
  const { me, today, dataVersion, queue, requests } = useSession();
  const g = me.grants;
  const reviews = DAILY_DEPTS.some(d => can(g, 'review', d));
  const manages = isAdmin(g) || isCompanyReviewer(g);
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
  const missed = before?.depts.filter(late) ?? [];
  if (before && missed.length) {
    lines.push({
      key: 'yesterday', tone: 'bad', title: `Не сдан отчёт за вчера: ${list(missed.map(d => DEPT_LABEL[d.dept]))}`,
      why: reasons(missed), details: { label: 'Кто ответственный', body: dayDetails(before) },
    });
  }
  const evening = new Date().getHours() >= EVENING;
  const notYet = now?.depts.filter(late) ?? [];
  const todayLine: Line | null = now && notYet.length ? {
    key: 'today', tone: evening ? 'bad' : 'soft',
    title: evening ? `Не сдан отчёт за сегодня: ${list(notYet.map(d => DEPT_LABEL[d.dept]))}` : `Сегодня ещё не сдали отчёт: ${list(notYet.map(d => DEPT_LABEL[d.dept]))}`,
    why: evening ? reasons(notYet) : 'Обычно отчёт сдают в конце смены',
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
  const soon = (m: MaterialStock) => m.daysLeft !== null && m.daysLeft !== undefined && m.daysLeft <= SOON_DAYS;
  const lasts = (m: MaterialStock) => (m.daysLeft === null || m.daysLeft === undefined ? '' : (m.stockG ?? m.lastKnownG)! <= 0 ? 'по учёту остатка нет' : m.daysLeft < 1 ? 'не хватит на день' : `хватит примерно на ${m.daysLeft} ${plural(m.daysLeft, 'день', 'дня', 'дней')}`);
  const low = stock?.materials.filter(m => belowMin(m) || soon(m)) ?? [];
  if (low.length === 1) {
    const m = low[0];
    lines.push({
      key: 'stock', tone: 'warn', title: `${m.label}: ${lasts(m) || 'ниже минимума'}`,
      why: `Остаток ${formatGramsAsKg((m.stockG ?? m.lastKnownG)!)}${m.minStockG === null ? '' : `${belowMin(m) ? ', ниже минимума' : ', минимум'} ${formatGramsAsKg(m.minStockG)}`}${m.lastKnownDate ? ` · на конец ${formatDateShort(m.lastKnownDate)}` : ''}`,
      action: { label: 'Склад', href: '#/warehouse' },
    });
  } else if (low.length > 1) {
    lines.push({
      key: 'stock', tone: 'warn', title: `${low.length} ${plural(low.length, 'материал', 'материала', 'материалов')} на исходе`,
      why: low.slice(0, 4).map(m => `${m.label} — ${lasts(m) || formatGramsAsKg((m.stockG ?? m.lastKnownG)!)}`).join(' · ') + (low.length > 4 ? ` и ещё ${low.length - 4}` : ''),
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
  const waiting = desk.list ?? [];
  const most = waiting.length ? SHORT - (PHONE ? 1 : 2) : SHORT; // the reports above take the room of the other lines
  const urgent = lines.length + (desk.list ? waiting.length : queue);
  if (todayLine && !evening) lines.push(todayLine);
  const loading = reviews && (!now || !before);

  return (
    <article className="card attention" data-guide="overview-attention">
      <div className="panel-head"><h2>Требует внимания {urgent > 0 && <span className="count">{urgent}</span>}</h2>
        {waiting.length > 0 && <button type="button" className="btn btn-small btn-primary" onClick={() => desk.open()}><span>Проверить{waiting.length > 1 && <span className="on-wide"> подряд</span>}</span></button>}
      </div>
      {waiting.length > 0 && (
        <ul className="att-queue">
          {waiting.slice(0, SHOWN_REPORTS).map(r => {
            const checks = desk.checks.get(r.id);
            const verdict = verdictOf(r, checks);
            const day = r.dept === 'accounting' ? reportPeriod(r.dept, r.date) : dayWord(r.date, today);
            const name = `${DEPT_LABEL[r.dept]}, ${day}`;
            return (
              <li key={r.id} className={desk.leaving.has(r.id) ? 'gone' : ''}><div><div className="att-report">
                <button type="button" className="att-open" onClick={() => desk.open(r.id)}>
                  <span className="att-icon" data-dept={r.dept}><Icon name={DEPT_ICON[r.dept]} /></span>
                  <span className="att-text"><strong>{name}{r.revisionNo > 1 && ' · исправление'}</strong><span className={`flag flag-${verdict.tone}`}>{verdict.text}</span></span>
                </button>
                {/* One tap only when every number is as usual; anything else is worth opening. */}
                {verdict.tone === 'ok' && r.revisionNo === 1
                  ? <button type="button" className="btn btn-small" disabled={desk.busy} onClick={() => void desk.decide(r, 'approved')} aria-label={`Принять: ${name}`}>Принять</button>
                  : <button type="button" className="btn btn-small att-go" onClick={() => desk.open(r.id)} aria-label={`Открыть: ${name}`}><span className="on-wide">Открыть</span><Icon name="right" /></button>}
              </div></div></li>
            );
          })}
        </ul>
      )}
      {waiting.length > SHOWN_REPORTS && <a className="att-rest" href="#/review">Ещё {waiting.length - SHOWN_REPORTS} {plural(waiting.length - SHOWN_REPORTS, 'отчёт ждёт', 'отчёта ждут', 'отчётов ждут')} проверки <span aria-hidden="true">→</span></a>}
      {!lines.length && !waiting.length && !loading && (
        <p className="att-empty"><span className="st-dot st-good" aria-hidden="true">✓</span>Срочных дел нет: отчёты сданы, склад выше минимума, задания в срок.</p>
      )}
      <ul className="att-list">
        {(all || lines.length <= most + 1 ? lines : lines.slice(0, most)).map(l => {
          const expanded = open === l.key;
          const toggle = () => setOpen(expanded ? null : l.key);
          return (
            <li key={l.key}>
              <span className={`st-dot st-${l.tone}`} aria-hidden="true">{l.tone === 'soft' ? '…' : '!'}</span>
              <div className="att-text"><strong>{l.title}</strong><span>{l.why}</span></div>
              {l.action?.href && <a className="btn btn-small att-go" href={l.action.href} aria-label={`${l.action.label}: ${l.title}`}><span className="on-wide">{l.action.label}</span><Icon name="right" /></a>}
              {l.action?.run && <button type="button" className="btn btn-small" onClick={l.action.run}>{l.action.label}</button>}
              {l.details && <button type="button" className="btn btn-small" aria-expanded={expanded} onClick={toggle}>{expanded ? 'Свернуть' : l.details.label}</button>}
              {l.details && expanded && <div className="att-details">{l.details.body}</div>}
            </li>
          );
        })}
      </ul>
      {!all && lines.length > most + 1 && <button type="button" className="link-button att-more" onClick={() => setAll(true)}>Показать ещё {lines.length - most}</button>}
    </article>
  );
}
