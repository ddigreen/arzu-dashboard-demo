import { useCallback, useEffect, useState } from 'react';
import { DEPT_LABEL, can, type Dept } from '../../shared/depts';
import { formatDateLong } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatPackagingCount, formatTiyn, isProductionBoxUnit } from '../../shared/numbers';
import type { DayView, HistoryEvent, Report } from '../../shared/types';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { History } from './History';
import { ReportPhotos } from './ReportPhotos';
import { Banner, Confirm, Modal, Skeleton, StatusBadge } from './ui';

/** One-line summary of a report's totals, shared by the queue, registry and dialogs. */
export function summaryOf(r: { dept: Dept; noActivity: boolean; totals: Report['totals'] }): string {
  if (r.noActivity) return NO_ACTIVITY[r.dept].replace(' (подтверждённый ноль).', '');
  const t = r.totals;
  if (r.dept === 'finance') return `+${formatTiyn(t.inflowTiyn)} / −${formatTiyn(t.outflowTiyn)}`;
  if (r.dept === 'accounting') return `расходы ${formatTiyn(t.expenseTiyn)}${t.otherIncomeTiyn ? ` · доходы ${formatTiyn(t.otherIncomeTiyn)}` : ''}`;
  if (r.dept === 'warehouse') return `приход ${formatGramsAsKg(t.receivedG)} · выдано ${formatGramsAsKg(t.issuedG)}`;
  const w = t.weightMg ? ` · ${formatMgAsKg(t.weightMg)}` : '';
  if (r.dept === 'sales') return `${formatCount(t.pieces ?? 0)} шт.${w} · ${formatTiyn(t.revenueTiyn)}`;
  return `${formatCount(t.pieces ?? 0)} шт.${w}`;
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** Read-only report body: lines, totals, operations. */
export const NO_ACTIVITY: Record<Dept, string> = {
  production: 'Выпуска не было (подтверждённый ноль).',
  warehouse: 'Движений сырья не было (подтверждённый ноль).',
  sales: 'Продаж не было (подтверждённый ноль).',
  finance: 'Движений денег не было (подтверждённый ноль).',
  accounting: 'Начислений за месяц не было (подтверждённый ноль).',
};

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
/** "ноябрь 2026" for a month key or the first day of a month. */
export const monthTitle = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
/** Day for daily reports, month for the monthly accounting report. */
export const reportPeriod = (dept: Dept, date: string) => (dept === 'accounting' ? monthTitle(date) : formatDateLong(date));

/** A report's content as the reviewer sees it, with its document photos. */
export function ReportBody({ report }: { report: Report }) {
  return (
    <>
      <ReportLines report={report} />
      <ReportPhotos photos={report.photos ?? []} editable={false} />
    </>
  );
}

function ReportLines({ report }: { report: Report }) {
  if (report.noActivity) return <p className="muted">{NO_ACTIVITY[report.dept]}</p>;
  if (report.dept === 'accounting') {
    return (
      <>
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Статья</th><th>Тип</th><th className="num">Сумма</th><th>Комментарий</th></tr></thead>
            <tbody>
              {report.accountingLines.map(l => (
                <tr key={l.id}>
                  <td>{l.articleName}</td><td>{l.articleKind === 'expense' ? 'Расход' : 'Доход'}</td>
                  <td className="num">{l.amountTiyn !== null ? formatTiyn(l.amountTiyn) : '—'}</td><td>{l.comment ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="summary">
          <div><span className="muted">Расходы месяца</span><strong>{formatTiyn(report.totals.expenseTiyn)}</strong></div>
          <div><span className="muted">Прочие доходы</span><strong>{formatTiyn(report.totals.otherIncomeTiyn)}</strong></div>
        </div>
      </>
    );
  }
  if (report.dept === 'warehouse') {
    const kg = (g: number | null) => (g === null ? '—' : formatGramsAsKg(g));
    return (
      <>
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Материал</th><th className="num">Приход</th><th className="num">Выдано в цех</th><th className="num">Факт остаток</th></tr></thead>
            <tbody>
              {report.warehouseLines.map(l => (
                <tr key={l.id}>
                  <td>{l.itemName}{l.itemVariant ? ` · ${l.itemVariant}` : ''}</td>
                  <td className="num">{kg(l.receivedG)}</td><td className="num">{kg(l.issuedG)}</td>
                  <td className="num">{l.countedG === null ? <span className="muted">не пересчитывали</span> : kg(l.countedG)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="summary">
          <div><span className="muted">Приход</span><strong>{formatGramsAsKg(report.totals.receivedG)}</strong></div>
          <div><span className="muted">Выдано в производство</span><strong>{formatGramsAsKg(report.totals.issuedG)}</strong></div>
          <div><span className="muted">Пересчитано позиций</span><strong>{report.totals.countedLines}</strong></div>
        </div>
      </>
    );
  }
  if (report.dept === 'sales') {
    const t = report.totals;
    return (
      <>
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Позиция</th><th className="num">Ввод</th><th className="num">Штук</th><th className="num">Сумма</th><th>Покупатель</th></tr></thead>
            <tbody>
              {report.salesLines.map(l => (
                <tr key={l.id}>
                  <td>{l.itemName}{l.itemVariant ? ` · ${l.itemVariant}` : ''}</td>
                  <td className="num">{l.qty ?? '—'} {l.unit}{l.piecesPerUnit > 1 ? ` × ${l.piecesPerUnit}` : ''}</td>
                  <td className="num">{l.pieces !== null ? formatCount(l.pieces) : '—'}</td>
                  <td className="num">{l.amountTiyn !== null ? formatTiyn(l.amountTiyn) : '—'}</td>
                  <td>{l.customer ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="summary">
          <div><span className="muted">Продано</span><strong>{t.pieces !== null ? `${formatCount(t.pieces)} шт.` : '—'}</strong></div>
          <div><span className="muted">Вес нетто</span><strong>{t.weightMg !== null ? formatMgAsKg(t.weightMg) : '—'}</strong></div>
          <div><span className="muted">Выручка</span><strong>{formatTiyn(t.revenueTiyn)}</strong></div>
        </div>
      </>
    );
  }
  if (report.dept === 'finance') {
    const t = report.totals;
    return (
      <>
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Тип</th><th className="num">Сумма</th><th>Назначение</th><th>Контрагент</th></tr></thead>
            <tbody>
              {report.operations.map(o => (
                <tr key={o.id}>
                  <td>{o.direction === 'in' ? 'Поступление' : o.direction === 'out' ? (o.isOpex ? 'Выплата · опер.' : 'Выплата') : 'Перевод'}</td>
                  <td className="num">{o.amountTiyn !== null ? formatTiyn(o.amountTiyn) : '—'}</td>
                  <td>{o.purpose || '—'}</td>
                  <td>{o.counterparty ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="summary">
          <div><span className="muted">Поступило</span><strong>{formatTiyn(t.inflowTiyn)}</strong></div>
          <div><span className="muted">Выплачено</span><strong>{formatTiyn(t.outflowTiyn)}</strong></div>
          {t.opexTiyn > 0 && <div><span className="muted">из них операционные</span><strong>{formatTiyn(t.opexTiyn)}</strong></div>}
          {t.transferTiyn > 0 && <div><span className="muted">Переводы (не учитываются)</span><strong>{formatTiyn(t.transferTiyn)}</strong></div>}
        </div>
      </>
    );
  }
  const t = report.totals;
  const boxedLines = report.lines.filter(l => isProductionBoxUnit(l.unit));
  const boxes = boxedLines.reduce((total, line) => total + (line.qty ?? 0), 0);
  const packs = boxedLines.reduce((total, line) => total + (line.pieces ?? 0), 0);
  const hasBoxes = boxedLines.length > 0;
  return (
    <>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead><tr><th>Позиция</th><th className="num">Ввод</th><th className="num">Количество</th><th className="num">Вес нетто</th></tr></thead>
          <tbody>
            {report.lines.map(l => {
              const inBoxes = isProductionBoxUnit(l.unit);
              return (
                <tr key={l.id}>
                  <td>{l.itemName}{l.itemVariant ? ` · ${l.itemVariant}` : ''}</td>
                  <td className="num">{inBoxes
                    ? `${l.qty === null ? '— коробок' : formatPackagingCount(l.qty, 'box')} × ${l.piecesPerUnit === null ? '— пачек' : formatPackagingCount(l.piecesPerUnit, 'pack')}`
                    : <>{l.qty ?? '—'} {l.unit}{l.piecesPerUnit !== null && l.piecesPerUnit > 1 ? ` × ${l.piecesPerUnit}` : ''}</>}</td>
                  <td className="num">{l.pieces === null ? '—' : inBoxes ? formatPackagingCount(l.pieces, 'pack') : `${formatCount(l.pieces)} шт.`}</td>
                  <td className="num">{l.weightMg !== null ? formatMgAsKg(l.weightMg) : <span className="muted">неизв.</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="summary">
        {hasBoxes && <>
          <div><span className="muted">Выпуск</span><strong>{boxes > 0 ? formatPackagingCount(boxes, 'box') : '—'}</strong></div>
          <div><span className="muted">Пачек в коробках</span><strong>{boxedLines.every(l => l.pieces !== null) ? formatPackagingCount(packs, 'pack') : '—'}</strong></div>
        </>}
        {(!hasBoxes || boxedLines.length < report.lines.length) && <div><span className="muted">{hasBoxes ? 'Остальной выпуск' : 'Выпуск'}</span><strong>{t.pieces !== null ? `${formatCount(t.pieces - packs)} шт.` : '—'}</strong></div>}
        <div><span className="muted">Вес нетто</span><strong>{t.weightMg !== null && report.lines.every(l => l.weightMg !== null) ? formatMgAsKg(t.weightMg) : '—'}</strong></div>
        <div><span className="muted">Брак</span><strong>{report.defectPieces ?? '—'} шт.</strong></div>
        <div><span className="muted">Сырьё</span><strong>{report.rawUsedG !== null ? formatGramsAsKg(report.rawUsedG) : '—'}</strong></div>
        {t.piecesWithoutWeight > 0 && <p className="muted small">Вес неизвестен для {formatCount(t.piecesWithoutWeight)} шт.</p>}
      </div>
    </>
  );
}

/** A department's day for a reviewer: the pending/open revision, the approved one, actions, history. */
export function DayDialog({ dept, date, onClose, onChanged }: { dept: Dept; date: string; onClose: () => void; onChanged?: () => void }) {
  const { me } = useSession();
  const [day, setDay] = useState<DayView | null>(null);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askReturn, setAskReturn] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, h] = await Promise.all([api.get<DayView>(`/days/${dept}/${date}`), api.get<HistoryEvent[]>(`/days/${dept}/${date}/history`)]);
      setDay(d); setEvents(h); setError(null);
    } catch (e) { setError(errorText(e)); }
  }, [dept, date]);
  useEffect(() => { void load(); }, [load]);

  const mayReview = can(me.grants, 'review', dept);
  const pending = day?.open?.status === 'submitted' ? day.open : null;
  const shown = pending ?? day?.approved ?? day?.open ?? null;

  async function approve() {
    if (!pending) return;
    setBusy(true);
    try { await api.post(`/reports/${pending.id}/approve`, { baseVersion: pending.version }); await load(); onChanged?.(); } catch (e) { setError(errorText(e)); await load(); } finally { setBusy(false); }
  }

  return (
    <Modal title={`${DEPT_LABEL[dept]} · ${reportPeriod(dept, date)}`} onClose={onClose} wide footer={
      pending && mayReview ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setAskReturn(true)}>Вернуть</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void approve()}>{busy ? 'Подождите…' : 'Принять'}</button>
        </>
      ) : <button type="button" className="btn" onClick={onClose}>Закрыть</button>
    }>
      {error && <Banner tone="error">{error}</Banner>}
      {!day && !error && <Skeleton kind="list" />}
      {day && !shown && <Banner tone="info">За этот день отчёта нет. В показателях день отмечен как «нет данных», а не как ноль.</Banner>}
      {shown && (
        <>
          <div className="status-line">
            <StatusBadge status={shown.status} />
            {shown.revisionNo > 1 && <span className="badge badge-correction">Исправление №{shown.revisionNo - 1}</span>}
            <span className="muted small">
              {shown.submittedByName ? `Отправил: ${shown.submittedByName} ${time(shown.submittedAt)}` : `Изменён ${time(shown.updatedAt)}`}
              {shown.status === 'approved' && shown.reviewedByName ? ` · Принял: ${shown.reviewedByName} ${time(shown.reviewedAt)}` : ''}
            </span>
          </div>
          {shown.correctionReason && <Banner tone="info"><strong>Причина исправления:</strong> {shown.correctionReason}</Banner>}
          {pending && day?.approved && (
            <Banner tone="info">
              Сейчас в показателях подтверждённая версия: {summaryOf(day.approved)}. После принятия её заменит новая.
            </Banner>
          )}
          {shown.status === 'returned' && shown.returnReason && <Banner tone="warn"><strong>Возвращён:</strong> {shown.returnReason}</Banner>}
          <ReportBody report={shown} />
          {shown.note && <p className="note"><span className="muted">Комментарий:</span> {shown.note}</p>}
        </>
      )}
      {events.length > 0 && <History events={events} />}
      {askReturn && pending && (
        <Confirm title="Вернуть на исправление" reasonLabel="Что нужно исправить" confirmLabel="Вернуть"
          onClose={() => setAskReturn(false)}
          onConfirm={async reason => {
            await api.post(`/reports/${pending.id}/return`, { baseVersion: pending.version, reason });
            await load(); onChanged?.();
          }} />
      )}
    </Modal>
  );
}
