import { type ReactNode, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEPT_LABEL, LIVE_DEPTS, deptsWith, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import { addDays, daysInRange, formatDateShort, formatDayTitle, isIsoDate } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatPackagingCount, formatTiyn, isProductionBoxUnit } from '../../shared/numbers';
import { accountingProblems, financeProblems, productionProblems, salesProblems, warehouseProblems } from '../../shared/rules';
import type {
  AccountingData, Article, Counterparty, DayContext, DraftData, FinanceData, HistoryEvent, Item, MaterialStock, ProductionData, Reminder, Report, ReportPhoto, SalesData,
  WarehouseData,
} from '../../shared/types';
import { AccountingForm } from '../components/AccountingForm';
import { api, errorText } from '../api';
import { DayStrip, type LiveDay, useWeek } from '../components/DayStrip';
import { REMINDER_TEXT } from '../components/Reminders';
import { FinanceForm, financeTotals } from '../components/FinanceForm';
import { History } from '../components/History';
import { ItemDialog } from '../components/ItemDialog';
import { NoActivity, ProductionForm, boxLine, productionTotals } from '../components/ProductionForm';
import { ReportPhotos } from '../components/ReportPhotos';
import { SalesForm, salesTotals } from '../components/SalesForm';
import { SentReport } from '../components/SentReport';
import { type TaskFill, TasksPanel } from '../components/TasksPanel';
import { WarehouseForm, warehouseTotals } from '../components/WarehouseForm';
import { Banner, Confirm, Help, Skeleton, StatusBadge } from '../components/ui';
import { Icon } from '../components/Icon';
import { reloadOnce } from '../lazyLoad';
import { clearHashParams, hashParam } from '../router';
import { cacheGet, cacheSet, newLineId } from '../offline';
import { useSession } from '../session';
import { type SyncState, useDraftEditor } from '../useDraftEditor';

const SYNC_TEXT: Record<SyncState, string> = {
  loading: 'Загружаем…',
  saved: 'Сохранено на сервере',
  pending: 'Сохранено на телефоне, отправляем…',
  saving: 'Отправляем на сервер…',
  offline: 'Нет связи. Сохранено на телефоне — отправим, когда появится сеть',
  conflict: 'Нужно выбрать версию',
  error: 'Не сохранено на сервере',
  locked: 'Только просмотр',
};

// Reading Excel is needed only by those who import: loaded on demand.
const ImportDialog = lazy(() => reloadOnce(() => import('../components/ImportDialog')));

const START_DATE = '2000-01-01';

export function ReportPage() {
  const { me, today, dataVersion, reminders } = useSession();
  const depts = deptsWith(me.grants, 'enter').filter(d => LIVE_DEPTS.includes(d));
  const [dept, setDept] = useState<Dept | null>(() => depts.find(d => d === hashParam('dept')) ?? depts[0] ?? null);
  const [date, setDate] = useState(() => { const asked = hashParam('date'); return isIsoDate(asked) && asked <= today && asked >= START_DATE ? asked : today; });
  useEffect(clearHashParams, []); // a link's day is opened once, a reload returns to today
  const [importing, setImporting] = useState(false);
  const [reload, setReload] = useState(0);
  if (!dept) return <Banner tone="info">Вам не назначен участок для ввода отчёта. Обратитесь к руководителю или администратору.</Banner>;
  return (
    <ReportDay key={dept} dept={dept} depts={depts} setDept={setDept} date={date} setDate={setDate} today={today} dataVersion={dataVersion}
      reminder={reminders.find(r => r.dept !== dept || date !== today) ?? null} onOpenReminder={r => { setDept(r.dept); setDate(today); }}
      reload={reload} importing={importing} setImporting={setImporting} onImported={() => setReload(r => r + 1)} />
  );
}

function ReportDay({ dept, depts, setDept, date, setDate, today, dataVersion, reminder, onOpenReminder, reload, importing, setImporting, onImported }: {
  dept: Dept; depts: Dept[]; setDept: (d: Dept) => void; date: string; setDate: (d: string) => void; today: string; dataVersion: number;
  /** Today's report of this person that waits and is not the one open now. */
  reminder: Reminder | null; onOpenReminder: (r: Reminder) => void;
  reload: number; importing: boolean; setImporting: (v: boolean) => void; onImported: () => void;
}) {
  const [end, setEnd] = useState(() => (date > addDays(today, -7) ? today : addDays(date, 3)));
  const week = useWeek(dept, end, `${dataVersion}:${reload}:${today}`);
  // Days changed on this page show their new state at once; the next answer of the server replaces it.
  const [live, setLive] = useState<{ version: number; days: Map<string, LiveDay['status']> }>({ version: dataVersion, days: new Map() });
  const onLive = useCallback((d: LiveDay) => setLive(l => ({
    version: dataVersion, days: new Map([...(l.version === dataVersion ? l.days : []), [d.date, d.status]]),
  })), [dataVersion]);
  const [openedOn] = useState(today); // the page may stay open past midnight
  const importable = dept === 'sales' || dept === 'finance';

  const pick = (d: string) => {
    if (!d || d < START_DATE) return;
    const next = d > today ? today : d;
    setDate(next);
    if (next > end || next <= addDays(end, -7)) setEnd(addDays(next, 3) > today ? today : addDays(next, 3));
  };
  // The latest earlier day of the shown week that still waits for this person.
  const waiting = week ? daysInRange(addDays(end, -6), end).filter(d => d !== date && d < today)
    .filter(d => { const s = week.get(d); return !s || s === 'draft' || s === 'returned'; }).at(-1) ?? null : null;

  return (
    <div className="page page-narrow page-report">
      <header className="report-head">
        <div>
          <p className="eyebrow">{DEPT_LABEL[dept]} · {formatDayTitle(date).toLowerCase()}</p>
          <div className="title-row"><h1>Мой отчёт</h1><Help>
            <p>Заполняйте в конце смены. Черновик сохраняется сам, даже без интернета: его можно дописать позже, и он отправится, когда появится связь.</p>
            <p>Когда всё готово — «Отправить на проверку». Руководитель подтвердит отчёт или вернёт с пояснением, что исправить.</p>
            <p>Дни вверху — последняя неделя. Нажмите на день, чтобы дописать или посмотреть его отчёт; стрелки листают недели.</p>
            <p>Если работы не было, отметьте это галочкой. Нашли ошибку в принятом отчёте — «Исправить»: прежняя версия останется в истории.</p>
          </Help></div>
        </div>
        <div className="head-controls">
          {importable && (
            <button type="button" className="btn btn-small" onClick={() => setImporting(true)} aria-label="Загрузить из Excel" title="Загрузить отчёт за день, неделю или месяц из таблицы Excel">
              <Icon name="upload" /><span className="bar-wide">Из Excel</span>
            </button>
          )}
          <label className="sr-only" htmlFor="report-date">Дата отчёта</label>
          <input id="report-date" type="date" value={date} max={today} min={START_DATE} onChange={e => pick(e.target.value)} />
        </div>
      </header>
      {depts.length > 1 && (
        <nav className="tabs" aria-label="Участок">
          {depts.map(d => (
            <button key={d} type="button" className={d === dept ? 'active' : ''} aria-current={d === dept} onClick={() => setDept(d)}>{DEPT_LABEL[d]}</button>
          ))}
        </nav>
      )}
      <div data-guide="report-date"><DayStrip days={week} end={end} today={today} selected={date} live={live.version === dataVersion ? live.days : null} onSelect={pick} onWeek={setEnd} /></div>
      {reminder && openedOn === today && (
        <Banner tone="warn" action={<button type="button" className="btn btn-small" onClick={() => { setEnd(today); onOpenReminder(reminder); }}>Открыть</button>}>
          <strong>За сегодня:</strong> {DEPT_LABEL[reminder.dept]} — {REMINDER_TEXT[reminder.status]}.
        </Banner>
      )}
      {openedOn !== today && date === openedOn && (
        <Banner tone="info" action={<button type="button" className="btn btn-small" onClick={() => { setEnd(today); setDate(today); }}>Открыть сегодня</button>}>
          Начался новый день — {formatDayTitle(today).toLowerCase()}. Сейчас открыт отчёт за {formatDateShort(date)}.
        </Banner>
      )}
      <DayEditor key={`${dept}:${date}:${reload}`} dept={dept} date={date} onLive={onLive}
        next={waiting ? <button type="button" className="btn btn-small" onClick={() => pick(waiting)}>Заполнить {formatDateShort(waiting)}</button> : undefined} />
      {importing && (dept === 'sales' || dept === 'finance') && (
        <Suspense fallback={null}>
          <ImportDialog dept={dept} onClose={() => setImporting(false)} onDone={onImported} />
        </Suspense>
      )}
    </div>
  );
}

/** What the bottom bar says about the report being filled in. */
function barTotals(dept: Dept, data: DraftData, saved: Report | null, items: Item[]): { main: string; sub: string } {
  if (data.noActivity) return { main: 'Без работы', sub: 'день закроется нулём' };
  if (dept === 'production') {
    const d = data as ProductionData;
    const t = productionTotals(d, saved?.lines ?? [], items);
    if (t.pieces === null) return { main: '0 коробок', sub: 'добавьте товары' };
    const inBoxes = d.lines.some(l => isProductionBoxUnit(l.unit));
    const other = t.pieces - t.packs;
    // A part is never shown as the whole: packs and weight appear once every line is counted.
    const sub = t.complete ? [
      inBoxes ? formatPackagingCount(t.packs, 'pack') : '', inBoxes && other ? `ещё ${formatCount(other)} шт.` : '',
      t.weightMg && !t.withoutWeight ? `≈ ${formatMgAsKg(Math.round(t.weightMg / 1e6) * 1e6)}` : '',
    ].filter(Boolean).join(' · ') : 'есть пустые строки';
    return { main: inBoxes ? formatPackagingCount(t.boxes, 'box') : `${formatCount(t.pieces)} шт.`, sub: sub || 'вес неизвестен' };
  }
  if (dept === 'sales') {
    if (!(data as SalesData).lines.length) return { main: '0 ₸', sub: 'добавьте товары' };
    const t = salesTotals(data as SalesData, saved?.salesLines ?? [], items);
    return { main: formatTiyn(t.revenue), sub: `продано ${formatCount(t.pieces)} шт.` };
  }
  if (dept === 'warehouse') {
    if (!(data as WarehouseData).lines.length) return { main: '0 кг', sub: 'добавьте материалы' };
    const t = warehouseTotals(data as WarehouseData);
    return { main: `приход ${formatGramsAsKg(t.receivedG)}`, sub: `выдано ${formatGramsAsKg(t.issuedG)}` };
  }
  if (dept === 'finance') {
    if (!(data as FinanceData).operations.length) return { main: '0 ₸', sub: 'добавьте операции' };
    const t = financeTotals(data as FinanceData);
    return { main: t.inflow ? `+${formatTiyn(t.inflow)}` : '0 ₸', sub: `выплаты ${formatTiyn(t.outflow)}` };
  }
  return { main: '', sub: '' };
}

const NOTE_HINT: Partial<Record<Dept, string>> = {
  production: 'Например: линия стояла 2 часа, меняли нож', warehouse: 'Например: два мешка муки порваны, отложили',
  sales: 'Например: Магнум вернул 3 коробки', finance: 'Например: оплата за сырьё перенесена на завтра',
};

/** The draft → submit editor for one department and period; also used for the monthly accounting report. */
export function DayEditor({ dept, date, onLive, next }: {
  dept: Dept; date: string;
  /** Tells the row of days above what this day looks like now. */
  onLive?: (live: LiveDay) => void;
  /** Offered after the report is sent: the next day that waits. */
  next?: ReactNode;
}) {
  const { me, dataVersion, refreshPulse } = useSession();
  const mayManageCatalog = isAdmin(me.grants) || isCompanyReviewer(me.grants); // staff ask a manager to add an item
  const editor = useDraftEditor(me.id, dept, date);
  const { day, draft, sync } = editor;
  const [items, setItems] = useState<Item[]>([]);
  const [itemDialog, setItemDialog] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const problemsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (problems.length) problemsRef.current?.scrollIntoView({ block: 'center' }); }, [problems]);
  const [submitting, setSubmitting] = useState(false);
  const [openingDrafts, setOpeningDrafts] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [askCorrection, setAskCorrection] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryEvent[] | null>(null);

  const kind = dept === 'warehouse' ? 'material' : 'finished';
  // Directories for the finance and sales forms (cached for offline use).
  const [articles, setArticles] = useState<Article[]>([]);
  const [parties, setParties] = useState<Counterparty[]>([]);
  useEffect(() => {
    const load = async <T,>(path: string, key: string, set: (v: T) => void) => {
      try { const v = await api.get<T>(path); set(v); void cacheSet(key, v); } catch { const c = await cacheGet<T>(key); if (c) set(c); }
    };
    if (dept === 'finance' || dept === 'accounting') void load<Article[]>('/articles', 'articles', setArticles);
    if (dept === 'finance' || dept === 'sales') void load<Counterparty[]>('/counterparties', 'counterparties', setParties);
  }, [dept]);
  const loadItems = useCallback(async () => {
    if (dept === 'finance' || dept === 'accounting') return;
    try {
      const list = await api.get<Item[]>('/items');
      setItems(list.filter(i => i.kind === kind));
      void cacheSet('items:' + kind, list);
    } catch {
      const cached = await cacheGet<Item[]>('items:' + kind);
      if (cached) setItems(cached.filter(i => i.kind === kind));
    }
  }, [dept, kind]);
  useEffect(() => { void loadItems(); }, [loadItems]);

  // Warehouse: book stock at the end of the previous day, to show the expected stock live.
  const [stock, setStock] = useState<{ asOf: string; materials: MaterialStock[] } | null>(null);
  useEffect(() => {
    if (dept !== 'warehouse') return;
    const key = `stock:${date}`;
    api.get<{ asOf: string; materials: MaterialStock[] }>(`/warehouse/stock?date=${date}`)
      .then(s => { setStock(s); void cacheSet(key, s); })
      .catch(async () => { const cached = await cacheGet<{ asOf: string; materials: MaterialStock[] }>(key); if (cached) setStock(cached); });
  }, [dept, date, day?.approved?.id]);

  const loadHistory = useCallback(async () => {
    try { setHistoryItems(await api.get<HistoryEvent[]>(`/days/${dept}/${date}/history`)); } catch { setHistoryItems(null); }
  }, [dept, date]);
  useEffect(() => { void loadHistory(); }, [loadHistory, day?.open?.status, day?.approved?.id]);

  // The plan of the day and what the neighbouring department reported (kept for offline work).
  const [context, setContext] = useState<DayContext | null>(null);
  useEffect(() => {
    if (dept !== 'production' && dept !== 'warehouse') return;
    let live = true;
    const key = `context:${dept}:${date}`;
    api.get<DayContext>(`/days/${dept}/${date}/context`)
      .then(c => { if (live) setContext(c); void cacheSet(key, c); })
      .catch(async () => { const cached = await cacheGet<DayContext>(key); if (cached && live) setContext(cached); });
    return () => { live = false; };
  }, [dept, date, dataVersion]);

  const open = day?.open ?? null;
  const approved = day?.approved ?? null;
  // While the report waits for the check nothing can be typed, so a decision is picked up at once.
  const seenVersion = useRef(dataVersion);
  const reloadDay = editor.reload;
  useEffect(() => {
    if (seenVersion.current === dataVersion) return;
    seenVersion.current = dataVersion;
    if (sync === 'locked') void reloadDay();
  }, [dataVersion, sync, reloadDay]);
  const liveStatus = sync === 'loading' ? null : open ? open.status : approved ? 'approved' : draft?.dirty ? 'draft' : 'missing';
  useEffect(() => {
    if (liveStatus && liveStatus !== 'superseded') onLive?.({ date, status: liveStatus });
  }, [liveStatus, date, onLive]);
  const readOnly = sync === 'locked' || sync === 'loading' || !draft;
  const savedLines = open?.lines ?? [];

  // "Как в прошлый раз": the last real report of this department before the date (a weekend or a day
  // without work is skipped). Production takes the quantities too; sales and the warehouse only the
  // positions, because their amounts change every day.
  const [copied, setCopied] = useState<string | null>(null);
  const copyPrevious = useMemo(() => {
    if (dept !== 'production' && dept !== 'sales' && dept !== 'warehouse') return null;
    return async () => {
      try {
        const { report } = await api.get<{ report: Report | null }>(`/days/${dept}/${date}/previous`);
        const active = new Set(items.map(i => i.id));
        if (!report || !draft) { setSubmitError('Прошлых отчётов участка пока нет — добавьте строки вручную.'); return; }
        const when = formatDateShort(report.date);
        if (dept === 'production') {
          const lines = report.lines.filter(l => active.has(l.itemId)).map(l => ({ id: newLineId(), itemId: l.itemId, unit: l.unit, qty: l.qty, piecesPerUnit: l.piecesPerUnit }));
          editor.edit({ ...(draft.data as ProductionData), lines });
          setCopied(`Подставлены позиции и количество из отчёта за ${when}. Проверьте количество в каждой строке.`);
        } else if (dept === 'sales') {
          const lines = report.salesLines.filter(l => active.has(l.itemId))
            .map(l => ({ id: newLineId(), itemId: l.itemId, unit: l.unit, qty: null, amountTiyn: null, customer: l.customer }));
          editor.edit({ ...(draft.data as SalesData), lines });
          setCopied(`Подставлены позиции и покупатели из отчёта за ${when}. Впишите количество и суммы.`);
        } else {
          const lines = report.warehouseLines.filter(l => active.has(l.itemId))
            .map(l => ({ id: newLineId(), itemId: l.itemId, receivedG: null, issuedG: null, countedG: null }));
          editor.edit({ ...(draft.data as WarehouseData), lines });
          setCopied(`Подставлены материалы из отчёта за ${when}. Впишите приход, выдачу и остаток.`);
        }
        setSubmitError(null);
      } catch (e) { setSubmitError(errorText(e)); }
    };
  }, [dept, date, draft, items, editor]);

  // Photos: the open report's while it is being filled, otherwise the approved one's.
  const photoSource = open ?? approved;
  const [photos, setPhotos] = useState<{ reportId: string | null; list: ReportPhoto[] } | null>(null);
  const shownPhotos = photos && photos.reportId === (photoSource?.id ?? null) ? photos.list : photoSource?.photos ?? [];
  const photosEditable = !readOnly && sync !== 'conflict' && dept !== 'accounting' && (!open || open.status === 'draft' || open.status === 'returned');

  async function submit() {
    if (!draft) return;
    if (document.querySelector('.field-invalid')) { setProblems(['Исправьте неверные значения в полях отчёта.']); return; }
    const p = dept === 'accounting' ? accountingProblems(draft.data as AccountingData)
      : dept === 'finance' ? financeProblems(draft.data as FinanceData)
      : dept === 'warehouse' ? warehouseProblems(draft.data as WarehouseData)
        : dept === 'sales' ? salesProblems(draft.data as SalesData)
          : productionProblems(draft.data as ProductionData, productionTotals(draft.data as ProductionData, savedLines, items).pieces);
    setProblems(p);
    if (p.length) return;
    setSubmitting(true);
    setSubmitError(null);
    try { await editor.submit(); refreshPulse(); window.scrollTo(0, 0); } catch (e) { setSubmitError(errorText(e)); } finally { setSubmitting(false); }
  }

  /** To the list of saved drafts; what is typed here is saved on the server first. */
  async function openDrafts() {
    if (!readOnly && document.querySelector('.field-invalid')) { setProblems(['Исправьте неверные значения, чтобы сохранить черновик перед переходом.']); return; }
    setOpeningDrafts(true);
    setSubmitError(null);
    try {
      if (!readOnly && draft?.dirty && !(await editor.ensureSaved())) {
        setSubmitError('Черновик пока сохранён только на устройстве. Дождитесь сохранения на сервере и повторите.');
        return;
      }
      window.location.hash = '/registry?status=draft';
    } catch (e) { setSubmitError(errorText(e)); } finally { setOpeningDrafts(false); }
  }

  if (sync === 'loading' && !draft) return <Skeleton kind="form" />;
  if (sync === 'error' && !draft) return <Banner tone="error" action={<button className="btn" onClick={() => void editor.reload()}>Повторить</button>}>{editor.message}</Banner>;
  if (!draft) return null;

  const status = open?.status ?? (approved ? 'approved' : null);
  const shownReport = sync === 'locked' && dept !== 'accounting' ? open ?? approved : null; // sent or accepted: read, not a grey form
  const locked = readOnly || sync === 'conflict';
  const totals = barTotals(dept, draft.data, open, items);
  const correction = open && open.revisionNo > 1;
  const newItem = mayManageCatalog ? () => setItemDialog(true) : null;

  return (
    <>
      <div className="status-line" data-guide="report-status">
        {status ? <StatusBadge status={status} /> : <span className="badge">Новый</span>}
        {correction && <span className="badge badge-correction">Исправление №{open.revisionNo - 1}</span>}
        <span className={`sync${sync === 'saved' && !open && !approved ? '' : ` sync-${sync}`}`} aria-live="polite">
          {sync === 'saved' && !open && !approved ? 'Ещё не сохранялся — начните заполнять' : SYNC_TEXT[sync]}
        </span>
        {dept !== 'accounting' && (
          <button type="button" className="link-button small drafts-link" onClick={() => void openDrafts()} disabled={submitting || openingDrafts}>
            {openingDrafts ? 'Сохраняем…' : 'Черновики'}
          </button>
        )}
      </div>

      {sync === 'conflict' && (
        <Banner tone="warn" action={
          <div className="btn-row">
            {(!editor.conflictWith || ['draft', 'returned'].includes(editor.conflictWith.status)) && (
              <button type="button" className="btn btn-primary" onClick={() => void editor.keepMine()}>Оставить мой вариант</button>
            )}
            <button type="button" className="btn" onClick={() => void editor.takeServer()}>Взять версию с сервера</button>
          </div>
        }>
          <strong>Этот отчёт изменили на другом устройстве.</strong>{' '}
          {editor.conflictWith
            ? `Версия на сервере: ${editor.conflictWith.updatedByName ?? 'сотрудник'}, статус «${editor.conflictWith.status === 'submitted' ? 'на проверке' : editor.conflictWith.status === 'approved' ? 'подтверждён' : 'черновик'}». `
            : ''}
          Ваш ввод сохранён на телефоне и не потерян.
        </Banner>
      )}
      {sync === 'error' && editor.message && <Banner tone="error" action={<button className="btn" onClick={() => void editor.flush()}>Повторить</button>}>{editor.message}</Banner>}
      {open?.status === 'returned' && open.returnReason && <Banner tone="warn"><strong>Возвращён на исправление:</strong> {open.returnReason}</Banner>}
      {correction && open?.correctionReason && <Banner tone="info"><strong>Причина исправления:</strong> {open.correctionReason}. Пока исправление не подтверждено, в показателях остаётся прежняя версия.</Banner>}
      {open?.status === 'submitted' && (
        <Banner tone="ok" action={next}>
          <strong>Отчёт отправлен и ждёт проверки.</strong>{' '}
          {open.submittedByName ? `Отправил: ${open.submittedByName}. ` : ''}Если руководитель вернёт его, здесь появится причина и отчёт можно будет исправить.
        </Banner>
      )}
      {!open && approved && (
        <Banner tone="ok" action={<button type="button" className="btn" onClick={() => setAskCorrection(true)}>Исправить</button>}>
          <strong>Отчёт принят{approved.reviewedByName ? ` (${approved.reviewedByName})` : ''}.</strong> Цифры уже в показателях. Нашли ошибку — начните исправление, его снова проверят.
        </Banner>
      )}

      {copied && <Banner tone="info" action={<button type="button" className="btn btn-small" onClick={() => setCopied(null)}>Понятно</button>}>{copied}</Banner>}
      {shownReport && <SentReport report={shownReport} items={items} />}
      {!shownReport && (dept === 'production' || dept === 'sales') && (
        <TasksPanel dept={dept} date={date} readOnly={locked} refreshKey={day?.open?.version}
          onFill={(f: TaskFill) => {
            if (dept === 'sales') {
              const data = draft.data as SalesData;
              editor.edit({ ...data, noActivity: false, lines: [...data.lines, { id: newLineId(), itemId: f.itemId, unit: f.unit, qty: f.qty, amountTiyn: null, customer: null }] });
            } else {
              const data = draft.data as ProductionData;
              editor.edit({ ...data, noActivity: false, lines: [...data.lines, { id: newLineId(), itemId: f.itemId, unit: f.unit, qty: f.qty }] });
            }
          }} />
      )}
      {!shownReport && dept === 'production' && (
        <ProductionForm data={draft.data as ProductionData} onChange={editor.edit} items={items} saved={savedLines} context={context} showMissing={problems.length > 0}
          readOnly={locked} onNewItem={newItem} onCopyPrevious={copyPrevious} />
      )}
      {!shownReport && dept === 'warehouse' && (
        <WarehouseForm context={context} showMissing={problems.length > 0} data={draft.data as WarehouseData} onChange={editor.edit} materials={items} saved={open?.warehouseLines ?? []}
          stock={stock ? new Map(stock.materials.map(m => [m.itemId, m])) : null} stockAsOf={stock?.asOf ?? null}
          readOnly={locked} onNewItem={newItem} onCopyPrevious={copyPrevious} />
      )}
      {!shownReport && dept === 'sales' && (
        <SalesForm showMissing={problems.length > 0} data={draft.data as SalesData} onChange={editor.edit} items={items} saved={open?.salesLines ?? []} parties={parties}
          readOnly={locked} onNewItem={newItem} onCopyPrevious={copyPrevious} />
      )}
      {!shownReport && dept === 'finance' && (
        <FinanceForm data={draft.data as FinanceData} onChange={editor.edit} readOnly={locked} articles={articles} parties={parties} showMissing={problems.length > 0} />
      )}
      {dept === 'accounting' && (
        <AccountingForm data={draft.data as AccountingData} onChange={editor.edit} articles={articles} saved={open?.accountingLines ?? []}
          month={date.slice(0, 7)} readOnly={locked} />
      )}

      {!shownReport && dept !== 'accounting' && (
        <ReportPhotos photos={shownPhotos} editable={photosEditable}
          ensureReport={async () => (open && open.status !== 'draft' && open.status !== 'returned' ? null : editor.ensureSaved())}
          onChanged={list => setPhotos({ reportId: editor.draft?.reportId ?? photoSource?.id ?? null, list })} />
      )}

      {!shownReport && dept === 'production' && (
        <NoActivity checked={draft.data.noActivity} disabled={locked} label="Выпуска в этот день не было"
          onChange={on => editor.edit({ ...(draft.data as ProductionData), noActivity: on, ...(on ? { defectPieces: 0, rawUsedG: 0 } : {}) })} />
      )}

      {!shownReport && dept !== 'accounting' && (
        <section className="card form-card">
          <div className="panel-head"><h2><label htmlFor="report-note">Комментарий</label></h2><span className="muted small">необязательно</span></div>
          <textarea id="report-note" rows={2} value={draft.data.note ?? ''} disabled={locked} maxLength={2000} placeholder={NOTE_HINT[dept]}
            onChange={e => editor.edit({ ...draft.data, note: e.target.value || null } as DraftData)} />
        </section>
      )}

      {problems.length > 0 && (
        <div ref={problemsRef}><Banner tone="error"><p><strong>Перед отправкой исправьте:</strong></p><ul>{problems.map(p => <li key={p}>{p}</li>)}</ul></Banner></div>
      )}
      {submitError && <Banner tone="error">{submitError}</Banner>}

      {historyItems && historyItems.length > 0 && <History events={historyItems} />}

      {!readOnly && sync !== 'conflict' && (
        <div className="action-bar" data-guide="report-submit">
          <div className="action-bar-inner">
            {totals.main && <p className="bar-totals" aria-live="polite"><strong>{totals.main}</strong><span>{totals.sub}</span></p>}
            {correction && (
              <button type="button" className="btn btn-ghost" onClick={() => setAskDiscard(true)}>Отменить<span className="bar-wide">&nbsp;исправление</span></button>
            )}
            <button type="button" className="btn btn-primary btn-wide" onClick={() => void submit()} disabled={submitting || openingDrafts}>
              {submitting ? 'Отправляем…' : 'Отправить на проверку'}{!submitting && <Icon name="send" />}
            </button>
          </div>
        </div>
      )}

      {mayManageCatalog && itemDialog && (
        <ItemDialog item={null} kind={kind} canChooseKind={false} canArchive={false}
          onClose={() => setItemDialog(false)}
          onSaved={async item => {
            setItemDialog(false);
            await loadItems();
            setItems(list => (list.some(i => i.id === item.id) ? list : [...list, item]));
            // The new item goes straight into a new line; everything typed so far stays.
            const unit = item.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.';
            if (dept === 'warehouse') {
              const data = draft.data as WarehouseData;
              editor.edit({ ...data, lines: [...data.lines, { id: newLineId(), itemId: item.id, receivedG: null, issuedG: null, countedG: null }] });
            } else if (dept === 'sales') {
              const data = draft.data as SalesData;
              editor.edit({ ...data, lines: [...data.lines, { id: newLineId(), itemId: item.id, unit, qty: null, amountTiyn: null, customer: null }] });
            } else {
              const data = draft.data as ProductionData;
              editor.edit({ ...data, lines: [...data.lines, { id: newLineId(), itemId: item.id, ...boxLine(item), qty: null }] });
            }
          }} />
      )}
      {askCorrection && (
        <Confirm title={`Исправить отчёт за ${dept === 'accounting' ? date.slice(0, 7) : formatDateShort(date)}`} reasonLabel="Что и почему нужно исправить"
          text="Будет создан новый черновик с текущими данными. После отправки его снова проверит руководитель. До подтверждения в показателях остаётся прежняя версия."
          confirmLabel="Начать исправление" onClose={() => setAskCorrection(false)}
          onConfirm={reason => editor.startCorrection(reason)} />
      )}
      {askDiscard && (
        <Confirm title="Отменить исправление?" text="Черновик исправления будет удалён. Подтверждённая версия останется без изменений."
          confirmLabel="Отменить исправление" danger onClose={() => setAskDiscard(false)}
          onConfirm={() => editor.discardCorrection()} />
      )}
    </>
  );
}
