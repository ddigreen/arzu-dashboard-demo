// Offline-first editor for one department's daily report.
//
//  edit → IndexedDB immediately → server PUT (debounced) with this report's own
//  version and an idempotency key. Other departments' saves never interfere: there
//  is no global revision. A 409 only happens when this very report changed elsewhere.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dept } from '../shared/depts';
import type { AccountingData, DayView, DraftData, FinanceData, ProductionData, Report, SalesData, WarehouseData } from '../shared/types';
import { ApiError, api, errorText } from './api';
import { type LocalDraft, cacheGet, cacheSet, draftKey, dropLocal, newMutationId, readLocal, writeLocal } from './offline';

export type SyncState = 'loading' | 'saved' | 'pending' | 'saving' | 'offline' | 'conflict' | 'error' | 'locked';

export function emptyData(dept: Dept): DraftData {
  if (dept === 'finance') return { noActivity: false, note: null, operations: [] } satisfies FinanceData;
  if (dept === 'warehouse') return { noActivity: false, note: null, lines: [] } satisfies WarehouseData;
  if (dept === 'sales') return { noActivity: false, note: null, lines: [] } satisfies SalesData;
  if (dept === 'accounting') return { noActivity: false, note: null, lines: [] } satisfies AccountingData;
  return { noActivity: false, note: null, defectPieces: null, rawUsedG: null, lines: [] } satisfies ProductionData;
}

export function dataOf(report: Report): DraftData {
  if (report.dept === 'finance') return { noActivity: report.noActivity, note: report.note, operations: report.operations };
  if (report.dept === 'accounting') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.accountingLines.map(l => ({ id: l.id, articleId: l.articleId, amountTiyn: l.amountTiyn, comment: l.comment })),
    };
  }
  if (report.dept === 'warehouse') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.warehouseLines.map(l => ({ id: l.id, itemId: l.itemId, receivedG: l.receivedG, issuedG: l.issuedG, countedG: l.countedG })),
    };
  }
  if (report.dept === 'sales') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.salesLines.map(l => ({ id: l.id, itemId: l.itemId, unit: l.unit, qty: l.qty, amountTiyn: l.amountTiyn, customer: l.customer })),
    };
  }
  return {
    noActivity: report.noActivity, note: report.note, defectPieces: report.defectPieces, rawUsedG: report.rawUsedG,
    lines: report.lines.map(l => ({ id: l.id, itemId: l.itemId, unit: l.unit, qty: l.qty, piecesPerUnit: l.piecesPerUnit })),
  };
}

const editable = (r: Report | null) => !!r && (r.status === 'draft' || r.status === 'returned');
const SAVE_DELAY_MS = 700;
const RETRY_MS = 15_000;

export function useDraftEditor(userId: string, dept: Dept, date: string) {
  const key = draftKey(userId, dept, date);
  const [day, setDay] = useState<DayView | null>(null);
  const [draft, setDraft] = useState<LocalDraft | null>(null);
  const [sync, setSync] = useState<SyncState>('loading');
  const [conflictWith, setConflictWith] = useState<Report | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const draftRef = useRef<LocalDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const blocked = useRef(false);
  const rejectedMutation = useRef<string | null>(null);
  const alive = useRef(true);

  const put = useCallback((next: LocalDraft | null) => {
    draftRef.current = next;
    setDraft(next);
    if (next) void writeLocal(next);
  }, []);

  const fresh = useCallback((view: DayView): LocalDraft => {
    const open = view.open;
    return {
      key, reportId: open?.id ?? null, baseVersion: open?.version ?? 0,
      data: open ? dataOf(open) : emptyData(dept), dirty: false, mutationId: newMutationId(), updatedAt: new Date().toISOString(),
    };
  }, [dept, key]);

  // ---- load: local copy first, then reconcile with the server ----
  const load = useCallback(async () => {
    setSync('loading');
    setConflictWith(null);
    setMessage(null);
    blocked.current = false;
    const local = await readLocal(key);
    let view: DayView;
    try {
      view = await api.get<DayView>(`/days/${dept}/${date}`);
      void cacheSet('day:' + key, view);
    } catch (e) {
      if (!(e instanceof ApiError) || !e.network) { setSync('error'); setMessage(errorText(e)); return; }
      const cached = await cacheGet<DayView>('day:' + key);
      setDay(cached ?? { dept, date, today: date, open: null, approved: null });
      put(local ?? (cached ? fresh(cached) : { ...fresh({ dept, date, today: date, open: null, approved: null }) }));
      setSync('offline');
      return;
    }
    if (!alive.current) return;
    setDay(view);
    const open = view.open;
    if (local?.dirty) {
      const sameBase = open ? local.baseVersion === open.version && editable(open) : local.baseVersion === 0 && !view.approved;
      if (sameBase) {
        put(local);
        setSync('pending');
        schedule(0);
        return;
      }
      if (open && open.lastClientMutation === local.mutationId) {
        put(fresh(view));
      } else {
        // The phone holds unsent changes, but the report moved on elsewhere.
        put(local);
        blocked.current = true;
        setConflictWith(open ?? view.approved);
        setSync('conflict');
        return;
      }
    } else {
      put(fresh(view));
    }
    setSync(open && !editable(open) ? 'locked' : !open && view.approved ? 'locked' : 'saved');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dept, date]);

  // ---- save ----
  const flush = useCallback(async (): Promise<void> => {
    if (inflight.current) { again.current = true; return inflight.current; }
    const current = draftRef.current;
    if (!current?.dirty || blocked.current) return;
    const run = (async () => {
      setSync('saving');
      try {
        const report = await api.put<Report>(`/days/${dept}/${date}/draft`, {
          baseVersion: current.baseVersion, clientMutationId: current.mutationId, data: current.data,
        });
        const latest = draftRef.current ?? current;
        const unchanged = latest.mutationId === current.mutationId;
        put({ ...latest, reportId: report.id, baseVersion: report.version, dirty: unchanged ? false : latest.dirty });
        setDay(d => (d ? { ...d, open: report } : d));
        setMessage(null);
        setSync(unchanged ? 'saved' : 'pending');
        if (!unchanged) again.current = true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const serverCopy = (e.body?.current as Report | null | undefined) ?? null;
          blocked.current = true;
          setConflictWith(serverCopy);
          setSync('conflict');
          setMessage(e.message);
        } else if (e instanceof ApiError && e.network) {
          setSync('offline');
        } else {
          if (e instanceof ApiError && e.status === 400) rejectedMutation.current = current.mutationId;
          setSync('error');
          setMessage(errorText(e));
        }
      }
    })();
    inflight.current = run;
    try { await run; } finally {
      inflight.current = null;
      if (again.current && alive.current) { again.current = false; await flush(); }
    }
  }, [dept, date, put]);

  function schedule(delay: number) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, delay);
  }

  const edit = useCallback((data: DraftData) => {
    const current = draftRef.current;
    if (!current) return;
    put({ ...current, data, dirty: true, mutationId: newMutationId(), updatedAt: new Date().toISOString() });
    if (!blocked.current) {
      setSync(s => (s === 'offline' ? 'offline' : 'pending'));
      schedule(SAVE_DELAY_MS);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [put, flush]);

  /** Keep my version: re-base the phone copy on the server's current version. */
  const keepMine = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return;
    const base = conflictWith && editable(conflictWith) ? conflictWith : null;
    put({ ...current, reportId: base?.id ?? null, baseVersion: base?.version ?? 0, dirty: true, mutationId: newMutationId() });
    blocked.current = false;
    setConflictWith(null);
    setMessage(null);
    await flush();
  }, [conflictWith, flush, put]);

  const takeServer = useCallback(async () => {
    await dropLocal(key);
    draftRef.current = null;
    await load();
  }, [key, load]);

  /** Save what is pending, then submit for review. */
  const submit = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    await flush();
    const current = draftRef.current;
    if (!current || current.dirty || !current.reportId) {
      throw new Error('Изменения ещё не сохранены на сервере. Проверьте связь и повторите.');
    }
    const report = await api.post<Report>(`/reports/${current.reportId}/submit`, { baseVersion: current.baseVersion });
    put({ ...current, baseVersion: report.version, dirty: false });
    setDay(d => (d ? { ...d, open: report } : d));
    setSync('locked');
  }, [flush, put]);

  const startCorrection = useCallback(async (reason: string) => {
    const report = await api.post<Report>(`/days/${dept}/${date}/correction`, { reason });
    await dropLocal(key);
    setDay(d => (d ? { ...d, open: report } : d));
    put({ key, reportId: report.id, baseVersion: report.version, data: dataOf(report), dirty: false, mutationId: newMutationId(), updatedAt: new Date().toISOString() });
    setSync('saved');
  }, [dept, date, key, put]);

  const discardCorrection = useCallback(async () => {
    const current = draftRef.current;
    const open = day?.open;
    if (!open) return;
    await api.post(`/reports/${open.id}/discard`, { baseVersion: current?.baseVersion ?? open.version });
    await dropLocal(key);
    await load();
  }, [day, key, load]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  // Retry unsent changes, but leave rejected input alone until it changes or the user retries.
  useEffect(() => {
    const retry = () => {
      const current = draftRef.current;
      if (current?.dirty && !blocked.current && current.mutationId !== rejectedMutation.current) void flush();
    };
    window.addEventListener('online', retry);
    const interval = setInterval(retry, RETRY_MS);
    return () => { window.removeEventListener('online', retry); clearInterval(interval); };
  }, [flush]);

  /** Saves the draft now, even if nothing was typed yet, and returns the report's id (null when offline). */
  const ensureSaved = useCallback(async (): Promise<string | null> => {
    const current = draftRef.current;
    if (!current) return null;
    if (current.reportId && !current.dirty) return current.reportId;
    if (!current.dirty) put({ ...current, dirty: true });
    await flush();
    return draftRef.current?.dirty ? null : draftRef.current?.reportId ?? null;
  }, [flush, put]);

  return {
    day, draft, sync, conflictWith, message, edit, flush, submit, keepMine, takeServer, startCorrection, discardCorrection, reload: load,
    ensureSaved,
  };
}
