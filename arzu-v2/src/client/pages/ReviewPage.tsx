import { useCallback, useEffect, useState } from 'react';
import { DEPT_LABEL, DEPTS, can, canReadReports, type Dept } from '../../shared/depts';
import { addDays, formatDateShort } from '../../shared/dates';
import { STATUS_LABEL, type ReportStatus, type ReportSummary } from '../../shared/types';
import { api, errorText } from '../api';
import { Icon } from '../components/Icon';
import { DEPT_ICON, useReviews, verdictOf } from '../components/Review';
import { DayDialog, reportPeriod, summaryOf } from '../components/ReportView';
import { Banner, Confirm, Empty, Help, Skeleton, StatusBadge } from '../components/ui';
import { useSession } from '../session';
import { clearHashParams, hashParam } from '../router';

export const summaryText = (r: ReportSummary): string => summaryOf(r);

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function ReviewPage() {
  const { refreshPulse } = useSession();
  const reviews = useReviews(true);
  const { list: queue, error, reload: load } = reviews;
  const [bulk, setBulk] = useState<Dept | null>(null);

  // Several days of one department at once (a month loaded from Excel): approve them in one go.
  const groups = DEPTS.map(d => ({ dept: d, reports: (queue ?? []).filter(r => r.dept === d) })).filter(g => g.reports.length > 1);
  const bulkReports = bulk ? (queue ?? []).filter(r => r.dept === bulk) : [];
  async function approveAll() {
    const failed: string[] = [];
    for (const r of bulkReports) {
      try { await api.post(`/reports/${r.id}/approve`, { baseVersion: r.version }); } catch (e) { failed.push(`${formatDateShort(r.date)}: ${errorText(e)}`); }
    }
    await load();
    refreshPulse();
    if (failed.length) throw new Error(`Не подтверждено ${failed.length}: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? '…' : ''}`);
  }

  return (
    <div className="page page-narrow">
      <header className="page-head" data-guide="review-queue">
        <div>
          <div className="title-row"><h1>Проверка отчётов</h1><Help>
            <p>Здесь отчёты, которые сотрудники отправили на проверку. «Проверить подряд» открывает их один за другим.</p>
            <p>У каждой цифры видно, сколько обычно бывает на этом участке. Жёлтым отмечено то, что стоит проверить.</p>
            <p>«Принять» — цифры попадут в «Сводку». «Вернуть» — сотрудник увидит вашу причину и исправит отчёт. Решение можно отменить сразу после нажатия.</p>
          </Help></div>
          <p className="muted">Все отправленные отчёты за любые даты, сначала самые ранние.</p>
        </div>
        {queue && queue.length > 0 && <button type="button" className="btn btn-primary" onClick={() => reviews.open()}>{queue.length > 1 ? 'Проверить подряд' : 'Проверить'}</button>}
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {!queue && !error && <Skeleton kind="list" />}
      {queue && queue.length === 0 && (
        <Empty icon="check" title="Всё проверено" action={<a className="btn btn-small" href="#/registry">Открыть реестр отчётов</a>}>
          Новые отчёты появятся здесь сразу после отправки.
        </Empty>
      )}
      {groups.length > 0 && (
        <div className="bulk-approve">
          {groups.map(g => (
            <button key={g.dept} type="button" className="btn btn-small" onClick={() => setBulk(g.dept)}>
              Подтвердить все: {DEPT_LABEL[g.dept]} ({g.reports.length})
            </button>
          ))}
        </div>
      )}
      {bulk && bulkReports.length > 0 && (
        <Confirm title={`Подтвердить все отчёты: ${DEPT_LABEL[bulk]}`} confirmLabel={`Подтвердить ${bulkReports.length}`}
          text={<>
            <p>{bulkReports.length} отч. за {formatDateShort(bulkReports[0].date)} — {formatDateShort(bulkReports.at(-1)!.date)} будут подтверждены без открытия, и их цифры сразу попадут на графики.</p>
            <p className="muted small">Чтобы проверить отдельный день, откройте его в списке. Ошибку в подтверждённом отчёте исправляют через «Реестр» — прежняя версия останется в истории.</p>
          </>}
          onConfirm={approveAll} onClose={() => setBulk(null)} />
      )}
      <ul className="queue">
        {queue?.map(r => {
          const verdict = verdictOf(r, reviews.checks.get(r.id));
          return (
          <li key={r.id} className={reviews.leaving.has(r.id) ? 'gone' : ''}>
            <button type="button" className="queue-item" onClick={() => reviews.open(r.id)}>
              <span className="queue-main">
                <span className="queue-icon" data-dept={r.dept}><Icon name={DEPT_ICON[r.dept]} /></span><strong>{DEPT_LABEL[r.dept]}</strong> · {reportPeriod(r.dept, r.date)}
                {r.revisionNo > 1 && <span className="badge badge-correction">Исправление</span>}
              </span>
              <span className="queue-sum">{summaryText(r)}</span>
              {r.dept !== 'accounting' && <span className={`flag flag-${verdict.tone}`}>{verdict.text}</span>}
              <span className="muted small">{r.submittedByName} · {time(r.submittedAt)}</span>
            </button>
          </li>
          );
        })}
      </ul>
      {reviews.ui}
    </div>
  );
}

export function RegistryPage() {
  const { me, today, dataVersion } = useSession();
  const depts = DEPTS.filter(d => canReadReports(me.grants, d));
  const asked = useState(() => (['draft', 'returned'] as const).find(s => s === hashParam('status')) ?? '')[0]; // a link to all unfinished reports
  const [from, setFrom] = useState(asked ? '2000-01-01' : addDays(today, -29));
  const [to, setTo] = useState(today);
  const [dept, setDept] = useState<string>('');
  const [status, setStatus] = useState<string>(asked);
  useEffect(() => { clearHashParams(); }, []);
  const [rows, setRows] = useState<ReportSummary[] | null>(null);
  const resumable = (r: ReportSummary) => r.status === 'draft' && r.dept !== 'accounting' && can(me.grants, 'enter', r.dept);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ dept: Dept; date: string } | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ from, to, ...(dept ? { dept } : {}), ...(status ? { status } : {}) });
    try { setRows(await api.get<ReportSummary[]>(`/reports?${q}`)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [from, to, dept, status]);
  useEffect(() => { void load(); }, [load, dataVersion]);

  return (
    <div className="page">
      <header className="page-head"><div>
        <div className="title-row"><h1>Реестр отчётов</h1><Help>
          <p>Все отчёты по датам и участкам с их статусом: черновик, на проверке, возвращён, подтверждён.</p>
          <p>Откройте любой отчёт, чтобы увидеть строки и историю: кто, когда и что менял.</p>
        </Help></div>
        <p className="muted">Каждый отчёт с историей изменений.</p>
      </div></header>
      <div className="filters filters-wrap" data-guide="registry-filters">
        <label>С <input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label>По <input type="date" value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        {depts.length > 1 && (
          <label>Участок
            <select value={dept} onChange={e => setDept(e.target.value)}>
              <option value="">Все</option>
              {depts.map(d => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}
            </select>
          </label>
        )}
        <label>Статус
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">Все действующие</option>
            {(['draft', 'submitted', 'returned', 'approved', 'superseded'] as ReportStatus[]).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {!rows && !error && <Skeleton kind="list" />}
      {rows && rows.length === 0 && (
        <Empty icon="search" title={dept || status ? 'Под эти фильтры отчётов нет' : 'За этот период отчётов нет'} action={dept || status
          ? <button type="button" className="btn btn-small" onClick={() => { setDept(''); setStatus(''); }}>Сбросить фильтры</button>
          : <button type="button" className="btn btn-small" onClick={() => setFrom(addDays(to, -89))}>Показать за 90 дней</button>}>
          {dept || status ? 'Выбран участок или статус — попробуйте без них.' : 'Попробуйте период длиннее.'}
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <div className="table-wrap card">
          <table className="table table-click table-cards">
            <thead><tr><th>Дата</th><th>Участок</th><th>Статус</th><th className="num">Итог</th><th>Отправил</th>{rows.some(resumable) && <th>Действия</th>}</tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} tabIndex={0} onClick={() => setOpen({ dept: r.dept, date: r.date })}
                  onKeyDown={e => { if (e.key === 'Enter') setOpen({ dept: r.dept, date: r.date }); }}>
                  <td>{r.dept === 'accounting' ? reportPeriod(r.dept, r.date) : formatDateShort(r.date)}</td>
                  <td>{DEPT_LABEL[r.dept]}{r.revisionNo > 1 ? ` · испр. ${r.revisionNo - 1}` : ''}</td>
                  <td><StatusBadge status={r.status} /></td>
                  <td className="num">{summaryText(r)}</td>
                  <td>{r.submittedByName ?? '—'}</td>
                  {rows.some(resumable) && <td>{resumable(r) && <a className="btn btn-small"
                    href={`#/report?dept=${r.dept}&date=${r.date}`} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                    Продолжить
                  </a>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <DayDialog dept={open.dept} date={open.date} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}
