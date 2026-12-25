// Review in one place, for «Сводка» and «Проверка»: a panel that opens the waiting reports one after
// another, each next to its usual day, with a decision that can be taken back for a few seconds.
import { type PointerEvent as ReactPointerEvent, type ReactNode, type TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isFlag } from '../../shared/checks';
import { DEPT_LABEL, type Dept } from '../../shared/depts';
import { addDays, formatDateShort, formatWeekday } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatPackagingCount, formatTiyn, isProductionBoxUnit } from '../../shared/numbers';
import type { DayView, Item, Report, ReportCheck, ReportChecks, ReportSummary } from '../../shared/types';
import { api, errorText } from '../api';
import { pct, plural, roundTiyn, shortTiyn } from '../format';
import { useSession } from '../session';
import { Icon, type IconName } from './Icon';
import { ItemThumb } from './ItemThumb';
import { ReportPhotos } from './ReportPhotos';
import { DayDialog, NO_ACTIVITY, reportPeriod, summaryOf } from './ReportView';
import { Banner, Skeleton } from './ui';

export const DEPT_ICON: Record<Dept, IconName> = { production: 'factory', warehouse: 'box', sales: 'cart', finance: 'wallet', accounting: 'book' };

// ---------------- words ----------------

const amount = (kind: ReportCheck['kind'], v: number) => (kind === 'pieces' ? `${formatCount(v)} шт.` : kind === 'pct' ? pct(Math.round(v * 10) / 10)
  : kind === 'kg' ? formatGramsAsKg(Math.round(v / 100) * 100) : roundTiyn(v));
const short = (kind: ReportCheck['kind'], v: number) => (kind === 'money' ? shortTiyn(v) : amount(kind, v));

/** What a number is compared with, in words. */
export function checkText(c: ReportCheck, dept: Dept): string {
  if (c.state === 'min') return `Ниже минимума ${amount('kg', c.low!)}, если принять отчёт`;
  const other = c.otherG !== null ? `${dept === 'production' ? 'Склад выдал' : 'Производство записало'} ${amount('kg', c.otherG)}, разница ${amount('kg', Math.abs(c.value - c.otherG))}` : '';
  if (c.low === null || c.high === null) return other || 'Пока не с чем сравнить';
  const from = short(c.kind, c.low), to = short(c.kind, c.high);
  const usual = `обычно ${from === to ? from : `${from} – ${to}`}`;
  const lead = c.state === 'high' ? 'Больше обычного: ' : c.state === 'low' ? 'Меньше обычного: ' : c.value > c.high ? 'Больше, ' : c.value < c.low ? 'Меньше, ' : '';
  const text = lead + usual;
  return other ? `${other}${c.state === 'ok' ? '' : ` · ${text}`}` : text.charAt(0).toUpperCase() + text.slice(1);
}

type Verdict = { tone: 'ok' | 'warn' | 'none'; text: string; note?: string };
export function verdictOf(r: Pick<ReportSummary, 'noActivity'>, checks: ReportChecks | undefined): Verdict {
  if (checks?.flags) return { tone: 'warn', text: `${checks.flags} ${plural(checks.flags, 'цифру', 'цифры', 'цифр')} стоит проверить` };
  if (r.noActivity) return { tone: 'none', text: 'В этот день не работали' };
  if (!checks) return { tone: 'none', text: 'Откройте и проверьте цифры' };
  if (!checks.enough) return { tone: 'none', text: 'Пока мало данных для сравнения', note: `Нужно 7 принятых рабочих дней, сейчас ${checks.days}` };
  return { tone: 'ok', text: 'Всё как в обычный день', note: `Сравнение с ${checks.days} ${plural(checks.days, 'рабочим днём', 'рабочими днями', 'рабочими днями')}` };
}

/** Ready reasons for a return; the ones about marked numbers come first. */
function reasonsFor(dept: Dept, checks: ReportChecks | undefined): string[] {
  const own: Record<Dept, string[]> = {
    production: ['Проверьте количество', 'Проверьте, сколько пачек в коробке', 'Нет фото документа'],
    sales: ['Проверьте сумму', 'Не указан покупатель', 'Нет накладной'],
    finance: ['Проверьте сумму', 'Уточните назначение платежа', 'Нет счёта на оплату'],
    warehouse: ['Укажите приход', 'Пересчитайте остаток', 'Нет накладной'],
    accounting: ['Проверьте сумму', 'Не та статья'],
  };
  const marked = (checks?.checks ?? []).filter(isFlag).flatMap(c => (c.otherG !== null ? [dept === 'production' ? 'Сырьё не сходится со складом' : 'Выдача не сходится с производством']
    : c.key === 'defect' ? ['Проверьте брак: он выше обычного'] : c.key === 'pieces' ? ['Проверьте количество'] : c.key === 'revenue' || c.key === 'price' || c.key === 'inflow' || c.key === 'outflow' ? ['Проверьте сумму'] : c.key === 'raw' || c.key === 'issued' ? ['Проверьте вес сырья'] : []));
  return [...new Set([...marked, ...own[dept]])].slice(0, 5);
}

export function dayWord(date: string, today: string): string {
  return date === today ? 'сегодня' : date === addDays(today, -1) ? 'вчера' : `${formatWeekday(date)}, ${formatDateShort(date)}`;
}

// ---------------- the panel ----------------

type Result = 'approved' | 'returned';

function CheckRow({ c, dept, enough }: { c: ReportCheck; dept: Dept; enough: boolean }) {
  const max = Math.max(c.value, c.high ?? 0, c.low ?? 0) * 1.12 || 1;
  const at = (v: number) => `${(Math.max(0, v) / max) * 100}%`;
  return (
    <div className={`measure${isFlag(c) ? ' measure-flag' : ''}`}>
      <p className="measure-top"><span>{c.label}</span><strong>{amount(c.kind, c.value)}</strong></p>
      {c.low !== null && (
        <div className="measure-bar" aria-hidden="true">
          <i style={{ left: at(c.low), width: c.high === null ? `calc(100% - ${at(c.low)})` : `max(10px, ${((c.high - c.low) / max) * 100}%)` }} /><em style={{ left: at(c.value) }} />
        </div>
      )}
      {/* With too little data the banner above has already said so. */}
      {(enough || isFlag(c)) && <p className="measure-why">{checkText(c, dept)}</p>}
    </div>
  );
}

/** The rows of a report, short enough for a phone. */
function Lines({ report, photos }: { report: Report; photos: Map<string, string | null> }) {
  const row = (key: string, name: ReactNode, sub: ReactNode, value: ReactNode, itemId?: string) => (
    <li key={key}>
      {itemId && <ItemThumb item={{ id: itemId, photo: photos.get(itemId) ?? null }} size={42} />}
      <span className="rl-name">{name}{sub && <small>{sub}</small>}</span><strong>{value}</strong>
    </li>
  );
  const name = (l: { itemName: string; itemVariant: string | null }) => (l.itemVariant ? `${l.itemName} · ${l.itemVariant}` : l.itemName);
  const kg = (g: number | null) => (g === null ? '—' : formatGramsAsKg(g));
  if (report.noActivity) return <p className="muted">{NO_ACTIVITY[report.dept]}</p>;
  const title: Record<Dept, string> = { production: 'Что выпустили', sales: 'Что продали', finance: 'Операции', warehouse: 'Движение сырья', accounting: 'Статьи' };
  return (
    <section>
      <h3>{title[report.dept]}</h3>
      <ul className="review-lines">
        {report.lines.map(l => row(l.id, name(l), isProductionBoxUnit(l.unit) && l.qty !== null && l.piecesPerUnit !== null
          ? `${formatPackagingCount(l.qty, 'box')} × ${formatPackagingCount(l.piecesPerUnit, 'pack')}` : l.piecesPerUnit && l.piecesPerUnit > 1 ? `${l.qty ?? '—'} ${l.unit} × ${l.piecesPerUnit}` : null,
          l.pieces === null ? '—' : `${formatCount(l.pieces)} шт.`, l.itemId))}
        {report.salesLines.map(l => row(l.id, name(l), [l.pieces === null ? null : `${formatCount(l.pieces)} шт.`, l.customer].filter(Boolean).join(' · '), l.amountTiyn === null ? '—' : formatTiyn(l.amountTiyn), l.itemId))}
        {report.operations.map(o => row(o.id, o.purpose || 'Без назначения', [o.counterparty, o.direction === 'transfer' ? 'перевод, не учитывается' : null].filter(Boolean).join(' · '),
          o.amountTiyn === null ? '—' : `${o.direction === 'in' ? '+' : o.direction === 'out' ? '−' : ''}${formatTiyn(o.amountTiyn)}`))}
        {report.warehouseLines.map(l => row(l.id, name(l), [l.receivedG ? `приход ${kg(l.receivedG)}` : null, l.countedG !== null ? `факт остаток ${kg(l.countedG)}` : null].filter(Boolean).join(' · '),
          l.issuedG ? `−${kg(l.issuedG)}` : l.receivedG ? `+${kg(l.receivedG)}` : '—'))}
        {report.accountingLines.map(l => row(l.id, l.articleName, l.comment, l.amountTiyn === null ? '—' : `${l.articleKind === 'expense' ? '−' : '+'}${formatTiyn(l.amountTiyn)}`))}
      </ul>
    </section>
  );
}

function useItemPhotos() {
  const [photos, setPhotos] = useState<Map<string, string | null>>(() => new Map());
  useEffect(() => { api.get<Item[]>('/items').then(items => setPhotos(new Map(items.map(i => [i.id, i.photo]))), () => { /* the list works without photos */ }); }, []);
  return photos;
}

const wide = () => window.matchMedia('(min-width: 641px)').matches;

function Panel({ visited, currentId, done, checks, closing, busy, error, onGo, onClose, onDecide, onOutside, onShowDay }: {
  visited: ReportSummary[]; currentId: string | null; done: ReadonlyMap<string, Result>; checks: ReadonlyMap<string, ReportChecks>; closing: boolean; busy: boolean; error: string | null;
  onGo: (id: string) => void; onClose: () => void; onDecide: (r: ReportSummary, result: Result, reason?: string) => void;
  /** The report was decided or changed somewhere else. */
  onOutside: (id: string, result: Result) => void; onShowDay?: (date: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const cache = useRef(new Map<string, DayView>());
  const photos = useItemPhotos();
  const [day, setDay] = useState<{ id: string; view: DayView } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [full, setFull] = useState(false);
  const [returning, setReturning] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [way, setWay] = useState<'next' | 'prev'>('next');
  const index = visited.findIndex(r => r.id === currentId);
  const current = index < 0 ? null : visited[index];
  const result = current ? done.get(current.id) ?? null : null;

  // A decision taken back gives the report a new version: the copy read before it is no longer valid.
  const keyOf = (r: ReportSummary) => `${r.id}:${r.version}`;
  const load = useCallback(async (r: ReportSummary) => {
    const known = cache.current.get(keyOf(r));
    if (known) return known;
    const view = await api.get<DayView>(`/days/${r.dept}/${r.date}`);
    cache.current.set(keyOf(r), view);
    return view;
  }, []);
  useEffect(() => {
    setReturning(false); setPicked([]); setText(''); setLoadError(null);
    if (!current) return;
    let live = true;
    load(current).then(view => { if (live) setDay({ id: keyOf(current), view }); }, e => { if (live) setLoadError(errorText(e)); });
    const next = visited[index + 1];
    if (next) void load(next).catch(() => { /* loaded again when it opens */ });
    ref.current?.querySelector('.review-body')?.scrollTo(0, 0);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.version, version, load]);

  const go = useCallback((step: number) => {
    if (visited.length < 2 || index < 0) return;
    setWay(step > 0 ? 'next' : 'prev');
    onGo(visited[(index + step + visited.length) % visited.length].id);
  }, [index, onGo, visited]);

  // Focus stays inside; Escape closes; arrows turn the pages. A dialog opened from here handles its own keys.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    document.body.classList.add('modal-open');
    return () => { document.body.classList.remove('modal-open'); before?.isConnected && before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal, .guide-layer')) return;
      const typing = (e.target as HTMLElement).tagName === 'TEXTAREA';
      if (e.key === 'Escape') onClose();
      else if (!typing && e.key === 'ArrowRight') go(1);
      else if (!typing && e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Tab' && ref.current) {
        const all = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea')].filter(x => x.offsetParent && getComputedStyle(x).visibility !== 'hidden');
        const edge = e.shiftKey ? all[0] : all.at(-1);
        if (document.activeElement === edge || (e.shiftKey && document.activeElement === ref.current)) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  // On a phone the sheet is pulled down to close and swiped sideways to the next report.
  const pull = useRef<number | null>(null);
  const drag = {
    onPointerDown: (e: ReactPointerEvent) => { if (wide() || (e.target as HTMLElement).closest('button')) return; pull.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); if (ref.current) ref.current.style.transition = 'none'; },
    onPointerMove: (e: ReactPointerEvent) => { if (pull.current !== null && ref.current) ref.current.style.transform = `translateY(${Math.max(0, e.clientY - pull.current)}px)`; },
    onPointerUp: (e: ReactPointerEvent) => { if (pull.current === null || !ref.current) return; const by = e.clientY - pull.current; pull.current = null; ref.current.style.transition = ''; ref.current.style.transform = ''; if (by > 110) onClose(); },
    onPointerCancel: () => { pull.current = null; if (ref.current) { ref.current.style.transition = ''; ref.current.style.transform = ''; } },
  };
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swipe = {
    onTouchStart: (e: TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; },
    onTouchEnd: (e: TouchEvent) => {
      if (!touch.current) return;
      const dx = e.changedTouches[0].clientX - touch.current.x, dy = e.changedTouches[0].clientY - touch.current.y;
      touch.current = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) go(dx < 0 ? 1 : -1);
    },
  };

  const view = current && day?.id === keyOf(current) ? day.view : null;
  const report = view && current ? [view.open, view.approved].find(r => r?.id === current.id) ?? null : null;
  const waiting = report?.status === 'submitted' && !result;
  const own = current ? checks.get(current.id) : undefined;
  const verdict = current ? verdictOf(current, own) : null;
  const left = visited.filter(r => !done.has(r.id) && r.id !== currentId).length;
  const reason = [...picked, text.trim()].filter(Boolean).join('. ');
  // The day most of the accepted reports are about, the later one of equals.
  const accepted = visited.filter(r => done.get(r.id) === 'approved' && r.dept !== 'accounting').map(r => r.date);
  const times = (d: string) => accepted.filter(x => x === d).length;
  const mainDay = [...accepted].sort((a, b) => times(b) - times(a) || (a < b ? 1 : -1))[0] ?? null;
  const count = (r: Result) => [...done.values()].filter(v => v === r).length;

  return (
    <>
      <div className={`review-scrim${closing ? ' leaving' : ''}`} onClick={onClose} />
      <aside ref={ref} className={`review-panel${closing ? ' leaving' : ''}`} role="dialog" aria-modal="true" aria-labelledby="review-title" tabIndex={-1}>
        <div className="review-head" {...drag}>
          <span className="review-grab" aria-hidden="true" />
          <div className="review-title">
            <h2 id="review-title">{current ? DEPT_LABEL[current.dept] : 'Проверка'}</h2>
            <p className="muted small">{current ? <>{current.dept === 'accounting' ? reportPeriod(current.dept, current.date) : `${formatWeekday(current.date)}, ${formatDateShort(current.date)}`}{visited.length > 1 && ` · отчёт ${index + 1} из ${visited.length}`}</> : 'все отчёты просмотрены'}</p>
          </div>
          {current && visited.length > 1 && <>
            <button type="button" className="icon-button" aria-label="Предыдущий отчёт" onClick={() => go(-1)}><Icon name="left" /></button>
            <button type="button" className="icon-button" aria-label="Следующий отчёт" onClick={() => go(1)}><Icon name="right" /></button>
          </>}
          <button type="button" className="icon-button" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>
        </div>
        {visited.length > 1 && visited.length <= 31 && (
          <div className="review-steps" aria-hidden="true">{visited.map(r => <i key={r.id} className={done.get(r.id) ?? (r.id === currentId ? 'current' : '')} />)}</div>
        )}
        <div className="review-body" {...swipe}>
          {!current ? (
            <div className="review-done" key="done">
              <span className="review-ok"><Icon name="done" /></span>
              <h2>Всё проверено</h2>
              <p className="muted">Принято: {count('approved')}{count('returned') > 0 && `, возвращено: ${count('returned')}`}. {count('approved') > 0 && 'Принятые цифры уже на графиках.'}</p>
              <span className="btn-row">
                {onShowDay && mainDay && <button type="button" className="btn btn-primary" onClick={() => onShowDay(mainDay)}>Показать {formatWeekday(mainDay)}, {formatDateShort(mainDay)}</button>}
                <button type="button" className="btn" onClick={onClose}>Закрыть</button>
              </span>
            </div>
          ) : (
            <div className={`review-slide from-${way}`} key={current.id}>
              {(error || loadError) && <Banner tone="error" action={<button type="button" className="btn btn-small" onClick={() => { cache.current.delete(keyOf(current)); setDay(null); onGo(current.id); setVersion(v => v + 1); }}>Обновить</button>}>{error ?? loadError}</Banner>}
              {verdict && (
                <div className={`verdict verdict-${verdict.tone}`}>
                  <Icon name={verdict.tone === 'warn' ? 'warn' : verdict.tone === 'ok' ? 'done' : 'help'} />
                  <div><strong>{verdict.text}</strong>{verdict.note && <small>{verdict.note}</small>}</div>
                </div>
              )}
              {!!own?.checks.length && <div className="measures">{own.checks.map(c => <CheckRow key={c.key} c={c} dept={current.dept} enough={own.enough} />)}</div>}
              {!view && !loadError && <Skeleton kind="list" />}
              {report && (
                <>
                  {report.correctionReason && <Banner tone="info"><strong>Исправление:</strong> {report.correctionReason}{view?.approved && view.approved.id !== report.id ? ` Сейчас в показателях: ${summaryOf(view.approved)}.` : ''}</Banner>}
                  {report.note && <p className="review-note"><span className="muted small">Комментарий сотрудника</span>{report.note}</p>}
                  <Lines report={report} photos={photos} />
                  <ReportPhotos photos={report.photos ?? []} editable={false} />
                  <p className="review-meta muted small"><span>Отправил: {report.submittedByName ?? '—'}</span><button type="button" className="link-button" onClick={() => setFull(true)}>Весь отчёт и история</button></p>
                </>
              )}
              {view && !report && <Banner tone="warn">Этот отчёт уже изменили. Закройте панель и откройте её снова.</Banner>}
            </div>
          )}
        </div>
        {current && (
          <div className="review-foot">
            {waiting && (
              <div className={`return-box${returning ? ' open' : ''}`}><div>
                <p className="small"><strong>Что исправить?</strong> <span className="muted">Сотрудник увидит эту причину</span></p>
                <div className="chips">
                  {reasonsFor(current.dept, own).map(r => (
                    <button key={r} type="button" aria-pressed={picked.includes(r)} onClick={() => setPicked(p => (p.includes(r) ? p.filter(x => x !== r) : [...p, r]))}>{r}</button>
                  ))}
                </div>
                <textarea rows={2} maxLength={300} value={text} aria-label="Причина своими словами" placeholder="Или напишите своими словами" onChange={e => setText(e.target.value)} />
              </div></div>
            )}
            {waiting ? (returning ? (
              <div className="review-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => setReturning(false)}>Отмена</button>
                <button type="button" className="btn btn-primary" disabled={busy || reason.length < 3} onClick={() => { setWay('next'); onDecide({ ...current, version: report!.version }, 'returned', reason); }}>{busy ? 'Подождите…' : 'Отправить возврат'}</button>
              </div>
            ) : (
              <div className="review-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => setReturning(true)}><Icon name="undo" />Вернуть</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setWay('next'); onDecide({ ...current, version: report!.version }, 'approved'); }}><Icon name="done" /><span>{busy ? 'Подождите…' : <>Принять{left > 0 && <span className="on-wide"> и дальше</span>}</>}</span></button>
              </div>
            )) : <p className="muted review-state">{result === 'approved' || report?.status === 'approved' ? 'Отчёт принят' : result === 'returned' || report?.status === 'returned' ? 'Отчёт возвращён сотруднику' : view ? 'Отчёт уже изменён' : 'Загружаем отчёт…'}</p>}
          </div>
        )}
      </aside>
      {full && current && (
        <DayDialog dept={current.dept} date={current.date} onClose={() => setFull(false)} onChanged={() => {
          // Decided in the full view: show the same here.
          cache.current.delete(keyOf(current));
          void load(current).then(v => {
            setDay({ id: keyOf(current), view: v });
            const r = [v.open, v.approved].find(x => x?.id === current.id);
            if (r?.status === 'approved' || r?.status === 'returned') onOutside(current.id, r.status);
          }, () => setVersion(x => x + 1));
        }} />
      )}
    </>
  );
}

// ---------------- the decision that can be taken back ----------------

const UNDO_SHOWN_MS = 7000;
interface Note { key: number; text: string; undo?: { report: ReportSummary; version: number } }

function Toast({ note, over, onUndo, onHide }: { note: Note; over: boolean; onUndo: () => void; onHide: () => void }) {
  const [paused, setPaused] = useState(false);
  const left = useRef(UNDO_SHOWN_MS);
  useEffect(() => {
    if (paused) return;
    const start = Date.now();
    const timer = setTimeout(onHide, left.current);
    return () => { clearTimeout(timer); left.current = Math.max(600, left.current - (Date.now() - start)); };
  }, [paused, onHide]);
  return (
    <div className={`toast${over ? ' toast-over' : ''}${paused ? ' paused' : ''}`} role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span>{note.text}</span>
      {note.undo ? <button type="button" onClick={onUndo}>Отменить</button> : <button type="button" onClick={onHide}>Понятно</button>}
      <i style={{ animationDuration: `${UNDO_SHOWN_MS}ms` }} aria-hidden="true" />
    </div>
  );
}

/**
 * The queue with its comparisons, the panel and the message with «Отменить». Pages render `ui` once
 * and call `open` (a report, or the first one) or `decide` (one tap in a list).
 */
export function useReviews(enabled: boolean, onShowDay?: (date: string) => void) {
  const { dataVersion, queue, refreshPulse } = useSession();
  const [list, setList] = useState<ReportSummary[] | null>(null);
  const [checks, setChecks] = useState<ReadonlyMap<string, ReportChecks>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<{ visited: ReportSummary[]; currentId: string | null; done: ReadonlyMap<string, Result>; closing: boolean; error: string | null } | null>(null);
  const noteKey = useRef(0);
  const say = useCallback((text: string, undo?: Note['undo']) => setNote({ key: ++noteKey.current, text, undo }), []);

  const load = useCallback(async () => {
    if (!enabled) return;
    // The list does not wait for the comparison: without it reports are still reviewed as before.
    const compare = api.get<ReportChecks[]>('/review-queue/checks').then(c => setChecks(m => new Map([...m, ...c.map(x => [x.id, x] as const)])), () => { /* shown without it */ });
    try { setList(await api.get<ReportSummary[]>('/review-queue')); setError(null); } catch (e) { setError(errorText(e)); }
    await compare;
  }, [enabled]);
  useEffect(() => { void load(); }, [load, dataVersion, queue]);

  const close = useCallback(() => setPanel(p => (p ? { ...p, closing: true } : p)), []);
  useEffect(() => {
    if (!panel?.closing) return;
    const timer = setTimeout(() => setPanel(null), 260);
    return () => clearTimeout(timer);
  }, [panel?.closing]);

  const open = useCallback((id?: string) => {
    if (!list?.length) return;
    setPanel({ visited: list, currentId: id && list.some(r => r.id === id) ? id : list[0].id, done: new Map(), closing: false, error: null });
  }, [list]);

  /** Marks a report as decided and turns to the next one that still waits. */
  const settle = useCallback((id: string, result: Result, move: boolean) => {
    setPanel(p => {
      if (!p) return p;
      const done = new Map(p.done).set(id, result);
      const at = p.visited.findIndex(r => r.id === id);
      const next = [...p.visited.slice(at + 1), ...p.visited.slice(0, at)].find(r => !done.has(r.id));
      return { ...p, done, error: null, currentId: move ? next?.id ?? null : p.currentId };
    });
    setLeaving(s => new Set(s).add(id));
    setTimeout(() => { setList(l => l?.filter(r => r.id !== id) ?? l); setLeaving(s => { const n = new Set(s); n.delete(id); return n; }); }, 320);
  }, []);

  const decide = useCallback(async (r: ReportSummary, result: Result, reason?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const after = await api.post<Report>(`/reports/${r.id}/${result === 'approved' ? 'approve' : 'return'}`, { baseVersion: r.version, ...(reason ? { reason } : {}) });
      settle(r.id, result, true);
      say(`${DEPT_LABEL[r.dept]}: ${result === 'approved' ? 'принято' : 'возвращено'}`, { report: r, version: after.version });
      refreshPulse();
    } catch (e) {
      const text = errorText(e);
      setPanel(p => (p ? { ...p, error: text } : p));
      if (!panel) say(text);
      void load();
    } finally { setBusy(false); }
  }, [busy, load, panel, refreshPulse, say, settle]);

  const undo = useCallback(async () => {
    const u = note?.undo;
    if (!u) return;
    setNote(null);
    try {
      const back = await api.post<Report>(`/reports/${u.report.id}/undo-review`, { baseVersion: u.version });
      const report = { ...u.report, version: back.version };
      setPanel(p => {
        if (!p || p.closing) return p;
        const done = new Map(p.done);
        done.delete(report.id);
        return { ...p, visited: p.visited.map(r => (r.id === report.id ? report : r)), done, currentId: report.id, error: null };
      });
      await load();
      refreshPulse();
    } catch (e) { say(errorText(e)); }
  }, [load, note, refreshPulse, say]);

  const hide = useCallback(() => setNote(null), []);
  const goTo = useCallback((currentId: string) => setPanel(p => (p ? { ...p, currentId, error: null } : p)), []);
  const showDay = useMemo(() => onShowDay && ((date: string) => { close(); onShowDay(date); }), [close, onShowDay]);
  const ui = (
    <>
      {panel && <Panel {...panel} checks={checks} busy={busy} onGo={goTo} onClose={close} onDecide={(r, result, reason) => void decide(r, result, reason)}
        onOutside={(id, result) => { settle(id, result, false); refreshPulse(); }} onShowDay={showDay} />}
      {note && <Toast key={note.key} note={note} over={!!panel && !panel.closing} onUndo={() => void undo()} onHide={hide} />}
    </>
  );
  return { list, checks, error, leaving, busy, open, decide, reload: load, ui };
}
export type Reviews = ReturnType<typeof useReviews>;
