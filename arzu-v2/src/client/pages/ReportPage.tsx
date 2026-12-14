import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { DEPT_LABEL, LIVE_DEPTS, deptsWith, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import { formatDateLong, formatDateShort, isIsoDate } from '../../shared/dates';
import { accountingProblems, financeProblems, productionProblems, salesProblems, warehouseProblems } from '../../shared/rules';
import type {
  AccountingData, Article, Counterparty, FinanceData, HistoryEvent, Item, MaterialStock, ProductionData, Report, ReportPhoto, SalesData,
  WarehouseData,
} from '../../shared/types';
import { AccountingForm } from '../components/AccountingForm';
import { api, errorText } from '../api';
import { FinanceForm } from '../components/FinanceForm';
import { History } from '../components/History';
import { ItemDialog } from '../components/ItemDialog';
import { ProductionForm, productionTotals } from '../components/ProductionForm';
import { ReportPhotos } from '../components/ReportPhotos';
import { SalesForm } from '../components/SalesForm';
import { type TaskFill, TasksPanel } from '../components/TasksPanel';
import { WarehouseForm } from '../components/WarehouseForm';
import { Banner, Confirm, Help, Skeleton, StatusBadge } from '../components/ui';
import { Icon } from '../components/Icon';
import { reloadOnce } from '../lazyLoad';
import { cacheGet, cacheSet, newLineId } from '../offline';
import { useSession } from '../session';
import { clearHashParams, hashParam } from '../router';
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

export function ReportPage() {
  const { me, today } = useSession();
  const depts = deptsWith(me.grants, 'enter').filter(d => LIVE_DEPTS.includes(d));
  const [dept, setDept] = useState<Dept | null>(() => depts.find(d => d === hashParam('dept')) ?? depts[0] ?? null);
  const [date, setDate] = useState(() => {
    const requested = hashParam('date');
    return isIsoDate(requested) && requested <= today && requested >= '2000-01-01' ? requested : today;
  });
  useEffect(() => { clearHashParams(); }, []);
  const [importing, setImporting] = useState(false);
  const [reload, setReload] = useState(0);
  if (!dept) return <Banner tone="info">Вам не назначен участок для ввода отчёта. Обратитесь к администратору.</Banner>;
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Отчёт за день</h1><Help>
            <p>Заполняйте в конце смены. Черновик сохраняется сам, даже без интернета, — его можно дописать позже, и он отправится, когда появится связь.</p>
            <p>Когда всё готово — «Отправить на проверку». Руководитель подтвердит отчёт или вернёт с пояснением, что исправить.</p>
            <p>Если работы не было, отметьте это соответствующей галочкой. Нашли ошибку в подтверждённом отчёте — «Исправить»: прежняя версия останется в истории.</p>
          </Help></div>
          <p className="muted">{DEPT_LABEL[dept]} · {formatDateLong(date)}</p>
        </div>
        <div className="head-controls" data-guide="report-date">
          {(dept === 'sales' || dept === 'finance') && (
            <button type="button" className="btn btn-small" onClick={() => setImporting(true)} title="Загрузить отчёт за день, неделю или месяц из таблицы Excel">
              <Icon name="upload" />Загрузить из Excel
            </button>
          )}
          <label className="sr-only" htmlFor="report-date">Дата отчёта</label>
          <input id="report-date" type="date" value={date} max={today} min="2000-01-01"
            onChange={e => e.target.value && setDate(e.target.value > today ? today : e.target.value)} />
        </div>
      </header>
      {depts.length > 1 && (
        <nav className="tabs" aria-label="Участок">
          {depts.map(d => (
            <button key={d} type="button" className={d === dept ? 'active' : ''} aria-current={d === dept} onClick={() => setDept(d)}>{DEPT_LABEL[d]}</button>
          ))}
        </nav>
      )}
      <DayEditor key={`${dept}:${date}:${reload}`} dept={dept} date={date} />
      {importing && (dept === 'sales' || dept === 'finance') && (
        <Suspense fallback={null}>
          <ImportDialog dept={dept} onClose={() => setImporting(false)} onDone={() => setReload(r => r + 1)} />
        </Suspense>
      )}
    </div>
  );
}

/** The draft → submit editor for one department and period; also used for the monthly accounting report. */
export function DayEditor({ dept, date }: { dept: Dept; date: string }) {
  const { me, refreshPulse } = useSession();
  const mayManageCatalog = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const editor = useDraftEditor(me.id, dept, date);
  const { day, draft, sync } = editor;
  const [items, setItems] = useState<Item[]>([]);
  const [itemDialog, setItemDialog] = useState<{ lineId: string | null } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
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

  const open = day?.open ?? null;
  const approved = day?.approved ?? null;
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
        if (!report || !draft) { setSubmitError('Прошлых отчётов участка пока нет — заполните строки вручную.'); return; }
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
    if (document.querySelector('.field-invalid')) {
      setProblems(['Исправьте неверные значения в полях отчёта.']);
      return;
    }
    const p = dept === 'accounting' ? accountingProblems(draft.data as AccountingData)
      : dept === 'finance' ? financeProblems(draft.data as FinanceData)
      : dept === 'warehouse' ? warehouseProblems(draft.data as WarehouseData)
        : dept === 'sales' ? salesProblems(draft.data as SalesData)
          : productionProblems(draft.data as ProductionData, productionTotals(draft.data as ProductionData, savedLines, items).pieces);
    setProblems(p);
    if (p.length) return;
    setSubmitting(true);
    setSubmitError(null);
    try { await editor.submit(); refreshPulse(); } catch (e) { setSubmitError(errorText(e)); } finally { setSubmitting(false); }
  }

  async function openDrafts() {
    if (document.querySelector('.field-invalid')) {
      setProblems(['Исправьте неверные значения, чтобы сохранить черновик перед переходом.']);
      return;
    }
    setOpeningDrafts(true);
    setSubmitError(null);
    try {
      const id = await editor.ensureSaved();
      if (!id) { setSubmitError('Черновик пока сохранён только на устройстве. Заполните обязательные поля упаковки и проверьте связь перед переходом.'); return; }
      window.location.hash = '/registry?status=draft';
    } catch (e) { setSubmitError(errorText(e)); } finally { setOpeningDrafts(false); }
  }

  if (sync === 'loading' && !draft) return <Skeleton kind="form" />;
  if (sync === 'error' && !draft) return <Banner tone="error" action={<button className="btn" onClick={() => void editor.reload()}>Повторить</button>}>{editor.message}</Banner>;
  if (!draft) return null;

  const status = open?.status ?? (approved ? 'approved' : null);
  const correction = open && open.revisionNo > 1;

  return (
    <>
      <div className="status-line" data-guide="report-status">
        {status ? <StatusBadge status={status} /> : <span className="badge">Новый</span>}
        {correction && <span className="badge badge-correction">Исправление №{open.revisionNo - 1}</span>}
        <span className={`sync${sync === 'saved' && !open && !approved ? '' : ` sync-${sync}`}`} aria-live="polite">
          {sync === 'saved' && !open && !approved ? 'Ещё не сохранялся — начните заполнять' : SYNC_TEXT[sync]}
        </span>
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
      {open?.status === 'submitted' && <Banner tone="info">Отчёт отправлен и ждёт проверки{open.submittedByName ? `. Отправил: ${open.submittedByName}` : ''}. Изменить его можно после возврата.</Banner>}
      {!open && approved && (
        <Banner tone="ok" action={<button type="button" className="btn" onClick={() => setAskCorrection(true)}>Исправить</button>}>
          Отчёт подтверждён{approved.reviewedByName ? ` (${approved.reviewedByName})` : ''}. Данные уже в показателях. Чтобы изменить их, начните исправление — его снова проверят.
        </Banner>
      )}

      {copied && <Banner tone="info" action={<button type="button" className="btn btn-small" onClick={() => setCopied(null)}>Понятно</button>}>{copied}</Banner>}
      {(dept === 'production' || dept === 'sales') && (
        <TasksPanel dept={dept} date={date} readOnly={readOnly || sync === 'conflict'} refreshKey={day?.open?.version}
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
      {dept === 'production' && (
        <ProductionForm data={draft.data as ProductionData} onChange={editor.edit} items={items} saved={savedLines}
          readOnly={readOnly || sync === 'conflict'} onNewItem={mayManageCatalog ? lineId => setItemDialog({ lineId }) : null} onCopyPrevious={copyPrevious} />
      )}
      {dept === 'warehouse' && (
        <WarehouseForm data={draft.data as WarehouseData} onChange={editor.edit} materials={items} saved={open?.warehouseLines ?? []}
          stock={stock ? new Map(stock.materials.map(m => [m.itemId, m])) : null} stockAsOf={stock?.asOf ?? null}
          readOnly={readOnly || sync === 'conflict'} onNewItem={mayManageCatalog ? () => setItemDialog({ lineId: null }) : null} onCopyPrevious={copyPrevious} />
      )}
      {dept === 'sales' && (
        <SalesForm data={draft.data as SalesData} onChange={editor.edit} items={items} saved={open?.salesLines ?? []} parties={parties}
          readOnly={readOnly || sync === 'conflict'} onNewItem={mayManageCatalog ? () => setItemDialog({ lineId: null }) : null} onCopyPrevious={copyPrevious} />
      )}
      {dept === 'finance' && (
        <FinanceForm data={draft.data as FinanceData} onChange={editor.edit} readOnly={readOnly || sync === 'conflict'} articles={articles} parties={parties} />
      )}
      {dept === 'accounting' && (
        <AccountingForm data={draft.data as AccountingData} onChange={editor.edit} articles={articles} saved={open?.accountingLines ?? []}
          month={date.slice(0, 7)} readOnly={readOnly || sync === 'conflict'} />
      )}

      {dept !== 'accounting' && (
        <ReportPhotos photos={shownPhotos} editable={photosEditable}
          ensureReport={async () => (open && open.status !== 'draft' && open.status !== 'returned' ? null : editor.ensureSaved())}
          onChanged={list => setPhotos({ reportId: editor.draft?.reportId ?? photoSource?.id ?? null, list })} />
      )}
      {dept === 'production' && <label className="check no-production">
        <input type="checkbox" checked={draft.data.noActivity} disabled={readOnly || sync === 'conflict'}
          onChange={e => editor.edit({ ...(draft.data as ProductionData), noActivity: e.target.checked,
            ...(e.target.checked ? { defectPieces: 0, rawUsedG: 0 } : {}) })} />
        Выпуска сегодня не было
      </label>}

      {problems.length > 0 && (
        <Banner tone="error"><p><strong>Перед отправкой исправьте:</strong></p><ul>{problems.map(p => <li key={p}>{p}</li>)}</ul></Banner>
      )}
      {submitError && <Banner tone="error">{submitError}</Banner>}

      {historyItems && historyItems.length > 0 && <History events={historyItems} />}

      {!readOnly && sync !== 'conflict' && (
        <div className="action-bar" data-guide="report-submit">
          <div className="action-bar-inner">
            {correction && (
              <button type="button" className="btn btn-ghost" onClick={() => setAskDiscard(true)}>Отменить исправление</button>
            )}
            {dept !== 'accounting' && <button type="button" className="btn" onClick={() => void openDrafts()} disabled={submitting || openingDrafts}>
              {openingDrafts ? 'Сохраняем…' : 'Черновики'}
            </button>}
            <button type="button" className="btn btn-primary btn-wide" onClick={() => void submit()} disabled={submitting || openingDrafts}>
              {submitting ? 'Отправляем…' : 'Отправить на проверку'}
            </button>
          </div>
        </div>
      )}

      {mayManageCatalog && itemDialog && (
        <ItemDialog item={null} kind={kind} canChooseKind={false} canArchive={false}
          onClose={() => setItemDialog(null)}
          onSaved={async item => {
            setItemDialog(null);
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
              editor.edit({ ...data, lines: [...data.lines, { id: newLineId(), itemId: item.id, unit, qty: null }] });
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
