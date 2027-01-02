import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { monthEnd } from '../../shared/accounting';
import { can } from '../../shared/depts';
import { formatDateShort } from '../../shared/dates';
import { formatTiyn, parseMoneyToTiyn, scaledToInput } from '../../shared/numbers';
import type { Article, Cashflow, Counterparty, PnlMonth, Receivable } from '../../shared/types';
import { api, errorText } from '../api';
import { COLORS, Chart, SECTION } from '../components/Chart';
import { useFoundRow } from '../components/Detail';
import { monthTitle } from '../components/ReportView';
import { Banner, Empty, Field, Help, Modal, Segmented, Skeleton } from '../components/ui';
import { hashParam, useLinkParams } from '../router';
import { useSession } from '../session';
import { DayEditor } from './ReportPage';

type Tab = 'pnl' | 'cash' | 'debts' | 'month' | 'dirs';

const tiyn = (v: number | null) => (v === null ? '—' : formatTiyn(v));
// ECharts hands an empty month to the tooltip as '-' (or undefined), not null.
const chartValue = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const axis = (v: number) => {
  const t = v / 100;
  return Math.abs(t) >= 1e6 ? `${(t / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн` : `${Math.round(t / 1000)} тыс`;
};

// ---------------- profit and loss ----------------

function PnlTab() {
  const { today, dataVersion } = useSession();
  const current = today.slice(0, 7);
  const [from, setFrom] = useState(shiftMonth(current, -5));
  const [rows, setRows] = useState<PnlMonth[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    api.get<PnlMonth[]>(`/accounting/pnl?from=${from}&to=${current}`).then(r => { setRows(r); setError(null); }, e => setError(errorText(e)));
  }, [from, current, dataVersion]);

  const option = useMemo(() => rows && ({
    tooltip: { trigger: 'axis' },
    legend: { show: false },
    grid: { left: 64, right: 16, top: 16, bottom: 28 },
    xAxis: { type: 'category', data: rows.map(r => monthTitle(r.month)), axisLabel: { color: COLORS.muted } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: COLORS.grid } }, axisLabel: { color: COLORS.muted, formatter: axis } },
    series: [
      { name: 'Выручка', type: 'bar', data: rows.map(r => r.revenueTiyn), itemStyle: { color: SECTION.sales.main, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 26,
        tooltip: { valueFormatter: (v: unknown) => tiyn(chartValue(v)) } },
      { name: 'Расходы', type: 'bar', data: rows.map(r => r.expensesTiyn), itemStyle: { color: SECTION.finance.main, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 26,
        tooltip: { valueFormatter: (v: unknown) => tiyn(chartValue(v)) } },
      { name: 'Прибыль', type: 'line', data: rows.map(r => r.profitTiyn), lineStyle: { color: COLORS.graphite, width: 3 }, itemStyle: { color: COLORS.graphite },
        connectNulls: false, tooltip: { valueFormatter: (v: unknown) => (chartValue(v) === null ? 'не подтверждена' : tiyn(chartValue(v))) } },
    ],
  }), [rows]);

  return (
    <>
      <div className="filters">
        <Segmented label="Период" value={from} onChange={setFrom} options={[
          { value: shiftMonth(current, -2), label: '3 месяца' }, { value: shiftMonth(current, -5), label: '6 месяцев' }, { value: shiftMonth(current, -11), label: '12 месяцев' },
        ]} />
        <a className="btn btn-small" href={`/api/export/pnl.csv?from=${from}-01&to=${current}-01`}>Выгрузить CSV</a>
      </div>
      <Banner tone="info">
        Прибыль = выручка по отчётам продаж + прочие доходы − расходы из месячного отчёта бухгалтерии. Деньги, поступившие и выплаченные,
        сюда не входят — они во вкладке «Движение денег». Прибыль показывается только когда месячный отчёт подтверждён руководителем.
      </Banner>
      {error && <Banner tone="error">{error}</Banner>}
      {!rows && !error && <Skeleton kind="list" />}
      {rows && option && <section className="card chart-card">
        <p className="keys pnl-keys">
          <span><i className="key" style={{ background: 'var(--sales)' }} />Выручка</span>
          <span><i className="key" style={{ background: 'var(--finance)' }} />Расходы</span>
          <span><i className="key key-solid" />Прибыль (после подтверждения месяца)</span>
        </p>
        <Chart option={option} label="Выручка, расходы и прибыль по месяцам" />
      </section>}
      {rows && (
        <div className="table-wrap card">
          <table className="table table-cards">
            <thead><tr><th>Месяц</th><th className="num">Выручка</th><th className="num">Прочие доходы</th><th className="num">Расходы</th><th className="num">Прибыль</th><th className="num">Рентаб.</th><th>Месячный отчёт</th></tr></thead>
            <tbody>
              {[...rows].reverse().map(r => (
                <Fragment key={r.month}>
                  <tr className="table-click" onClick={() => setOpen(open === r.month ? null : r.month)}>
                    <td>{monthTitle(r.month)}</td>
                    <td className="num">{tiyn(r.revenueTiyn)}{r.revenueDays.expected > r.revenueDays.approved && <div className="muted small">продажи за {r.revenueDays.approved} из {r.revenueDays.expected} дн.</div>}</td>
                    <td className="num">{tiyn(r.otherIncomeTiyn)}</td>
                    <td className="num">{tiyn(r.expensesTiyn)}</td>
                    <td className="num"><strong className={r.profitTiyn !== null && r.profitTiyn < 0 ? 'diff-warn' : ''}>{tiyn(r.profitTiyn)}</strong>
                      {r.incompleteReason && <div className="muted small">{r.incompleteReason}</div>}</td>
                    <td className="num">{r.marginPct === null ? '—' : `${r.marginPct.toLocaleString('ru-RU')}%`}</td>
                    <td>{r.accrualStatus === 'approved' ? 'подтверждён' : r.accrualStatus === 'pending' ? <span className="kpi-note-warn">не подтверждён</span> : <span className="muted">нет</span>}</td>
                  </tr>
                  {open === r.month && r.expenses.length > 0 && (
                    <tr><td colSpan={7}>
                      <ul className="plain-list">{r.expenses.map(e => <li key={e.articleId}>{e.name}: <strong>{formatTiyn(e.amountTiyn)}</strong></li>)}</ul>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---------------- cash flow ----------------

function CashTab({ articles }: { articles: Article[] }) {
  const { me, today, dataVersion } = useSession();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [cf, setCf] = useState<Cashflow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mayClassify = can(me.grants, 'enter', 'accounting') || me.grants.some(g => g.permission === 'review' && g.dept === '*');
  const load = useCallback(async () => {
    try { setCf(await api.get<Cashflow>(`/accounting/cashflow?month=${month}`)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [month]);
  useEffect(() => { void load(); }, [load, dataVersion]);
  const names = new Map(articles.map(a => [a.id, a.name]));

  async function classify(reportId: string, opId: string, articleId: string) {
    try { await api.put(`/accounting/operations/${reportId}/${opId}`, { articleId: articleId || null }); await load(); } catch (e) { setError(errorText(e)); }
  }

  return (
    <>
      <div className="filters">
        <label>Месяц <input type="month" value={month} max={today.slice(0, 7)} onChange={e => e.target.value && setMonth(e.target.value)} /></label>
        <a className="btn btn-small" href={`/api/export/cash.csv?from=${month}-01&to=${monthEnd(month) < today ? monthEnd(month) : today}`}>Выгрузить CSV</a>
        <a className="btn btn-small" href={`/api/export/sales.csv?from=${month}-01&to=${monthEnd(month) < today ? monthEnd(month) : today}`}>Продажи CSV</a>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {!cf && !error && <Skeleton kind="list" />}
      {cf && (
        <>
          <section className="kpis">
            <article className="kpi"><h2>Остаток на начало</h2><p className="kpi-value">{tiyn(cf.openingTiyn)}</p></article>
            <article className="kpi"><h2>Поступило</h2><p className="kpi-value">{formatTiyn(cf.inflowTiyn)}</p></article>
            <article className="kpi"><h2>Выплачено</h2><p className="kpi-value">{formatTiyn(cf.outflowTiyn)}</p></article>
            <article className="kpi"><h2>Остаток на конец</h2><p className="kpi-value">{tiyn(cf.closingTiyn)}</p>
              {cf.balanceReason && <p className="kpi-note kpi-note-warn">{cf.balanceReason}</p>}</article>
          </section>
          {cf.daysApproved < cf.daysExpected && <Banner tone="warn">Подтверждены финансовые отчёты за {cf.daysApproved} из {cf.daysExpected} дн. — суммы неполные.</Banner>}
          <section className="card">
            <h3>По статьям</h3>
            {cf.byArticle.length === 0 ? <p className="muted">Нет подтверждённых операций.</p> : (
              <div className="table-wrap">
                <table className="table table-cards">
                  <thead><tr><th>Статья</th><th className="num">Поступило</th><th className="num">Выплачено</th></tr></thead>
                  <tbody>{cf.byArticle.map(a => (
                    <tr key={a.articleId ?? 'none'}><td>{a.articleId ? a.name : <span className="kpi-note-warn">{a.name}</span>}</td>
                      <td className="num">{a.inflowTiyn ? formatTiyn(a.inflowTiyn) : '—'}</td><td className="num">{a.outflowTiyn ? formatTiyn(a.outflowTiyn) : '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
          <section className="card">
            <h3>Операции</h3>
            <p className="muted small">Сумма и назначение — как в подтверждённом отчёте финансов. {mayClassify ? 'Бухгалтер может указать статью; это записывается в историю отчёта.' : ''}</p>
            <div className="table-wrap">
              <table className="table table-cards">
                <thead><tr><th>Дата</th><th>Тип</th><th className="num">Сумма</th><th>Назначение / контрагент</th><th>Статья</th></tr></thead>
                <tbody>{cf.operations.map(o => (
                  <tr key={o.reportId + o.opId}>
                    <td>{formatDateShort(o.date)}</td>
                    <td>{o.direction === 'in' ? 'Поступление' : o.direction === 'out' ? 'Выплата' : 'Перевод'}</td>
                    <td className="num">{formatTiyn(o.amountTiyn)}</td>
                    <td>{o.purpose}{o.counterparty ? <div className="muted small">{o.counterparty}</div> : null}</td>
                    <td>
                      {o.direction === 'transfer' ? <span className="muted">не учитывается</span> : mayClassify ? (
                        <select aria-label="Статья" value={o.articleId ?? ''} onChange={e => void classify(o.reportId, o.opId, e.target.value)}>
                          <option value="">Без статьи</option>
                          {articles.filter(a => a.status === 'active' && a.kind === (o.direction === 'in' ? 'income' : 'expense')).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      ) : (o.articleId ? names.get(o.articleId) : 'Без статьи')}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

// ---------------- customer debts ----------------

function DebtsTab({ found }: { found: string | null }) {
  const { today, dataVersion } = useSession();
  const [asOf, setAsOf] = useState(today);
  const [rows, setRows] = useState<Receivable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<Receivable[]>(`/accounting/receivables?asOf=${asOf}`).then(r => { setRows(r); setError(null); }, e => setError(errorText(e)));
  }, [asOf, dataVersion]);
  const total = rows?.reduce((s, r) => s + Math.max(0, r.debtTiyn), 0) ?? 0;
  useFoundRow(found, !!rows);
  return (
    <>
      <div className="filters"><label>На дату <input type="date" value={asOf} max={today} onChange={e => e.target.value && setAsOf(e.target.value)} /></label></div>
      <Banner tone="info">Долг = начальный долг + продажи (отчёты продаж) − оплаты (поступления в отчётах финансов). Покупатель и плательщик сопоставляются по названию — выбирайте названия из подсказок, чтобы они совпадали.</Banner>
      {error && <Banner tone="error">{error}</Banner>}
      {!rows && !error && <Skeleton kind="list" />}
      {rows && rows.length === 0 && (
        <Empty icon="wallet" title="Долгов покупателей нет">
          Здесь появятся покупатели, когда в отчётах продаж будет указан покупатель или в справочнике — начальный долг.
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <>
          <section className="kpis"><article className="kpi"><h2>Покупатели должны</h2><p className="kpi-value">{formatTiyn(total)}</p></article></section>
          <div className="table-wrap card">
            <table className="table table-cards">
              <thead><tr><th>Покупатель</th><th className="num">Начальный</th><th className="num">Продано</th><th className="num">Оплачено</th><th className="num">Долг</th><th>Последняя оплата</th></tr></thead>
              <tbody>{rows.map(r => (
                <tr key={r.key} data-found={r.key === found || undefined}>
                  <td>{r.name}{r.bin && <div className="muted small">БИН {r.bin}</div>}{!r.counterpartyId && <div className="muted small">нет в справочнике</div>}</td>
                  <td className="num">{r.openingTiyn ? formatTiyn(r.openingTiyn) : '—'}</td>
                  <td className="num">{formatTiyn(r.salesTiyn)}</td>
                  <td className="num">{formatTiyn(r.paidTiyn)}</td>
                  <td className="num"><strong className={r.debtTiyn > 0 ? 'diff-warn' : ''}>{r.debtTiyn < 0 ? `аванс ${formatTiyn(-r.debtTiyn)}` : formatTiyn(r.debtTiyn)}</strong></td>
                  <td>{r.lastPayment ? formatDateShort(r.lastPayment) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ---------------- monthly report ----------------

function MonthTab() {
  const { me, today } = useSession();
  const [month, setMonth] = useState(today.slice(0, 7));
  if (!can(me.grants, 'enter', 'accounting')) {
    return <Banner tone="info">Месячный отчёт заполняет бухгалтер. Отправленные отчёты появляются в разделе «Проверка».</Banner>;
  }
  return (
    <>
      <div className="filters">
        <label>Месяц <input type="month" value={month} max={today.slice(0, 7)} onChange={e => e.target.value && setMonth(e.target.value)} /></label>
        <span className="muted">{monthTitle(month)}</span>
      </div>
      <DayEditor key={month} dept="accounting" date={`${month}-01`} />
    </>
  );
}

// ---------------- directories ----------------

function PartyDialog({ party, onClose, onSaved }: { party: Counterparty | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(party?.name ?? '');
  const [bin, setBin] = useState(party?.bin ?? '');
  const [kind, setKind] = useState<Counterparty['kind']>(party?.kind ?? 'customer');
  const [debt, setDebt] = useState(party ? scaledToInput(party.openingDebtTiyn, 2) : '');
  const [debtDate, setDebtDate] = useState(party?.openingDate ?? '');
  const [status, setStatus] = useState<Counterparty['status']>(party?.status ?? 'active');
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setError(null);
    try {
      const openingDebtTiyn = debt.trim() ? parseMoneyToTiyn(debt.replace('-', '')) ?? 0 : 0;
      const body = { name, bin: bin.trim() || null, kind, openingDebtTiyn: debt.trim().startsWith('-') ? -openingDebtTiyn : openingDebtTiyn, openingDate: debtDate || null, status };
      if (party) await api.put(`/counterparties/${party.id}`, { ...body, baseVersion: party.version });
      else await api.post('/counterparties', body);
      onSaved();
    } catch (e) { setError(errorText(e)); }
  }
  return (
    <Modal title={party ? 'Контрагент' : 'Новый контрагент'} onClose={onClose} footer={
      <><button type="button" className="btn" onClick={onClose}>Отмена</button><button type="button" className="btn btn-primary" onClick={() => void save()}>Сохранить</button></>
    }>
      <Field label="Название" htmlFor="cp-name"><input id="cp-name" value={name} onChange={e => setName(e.target.value)} maxLength={200} placeholder="ТОО «Магнум»" /></Field>
      <div className="row-2">
        <Field label="БИН / ИИН" htmlFor="cp-bin" hint="12 цифр, необязательно"><input id="cp-bin" inputMode="numeric" value={bin} onChange={e => setBin(e.target.value)} maxLength={12} /></Field>
        <Field label="Тип" htmlFor="cp-kind">
          <select id="cp-kind" value={kind} onChange={e => setKind(e.target.value as Counterparty['kind'])}>
            <option value="customer">Покупатель</option><option value="supplier">Поставщик</option><option value="both">Покупатель и поставщик</option>
          </select>
        </Field>
      </div>
      <div className="row-2">
        <Field label="Начальный долг покупателя, ₸" htmlFor="cp-debt" hint="Сколько был должен на дату. Минус — аванс."><input id="cp-debt" inputMode="decimal" value={debt} onChange={e => setDebt(e.target.value)} /></Field>
        <Field label="На дату" htmlFor="cp-date"><input id="cp-date" type="date" value={debtDate} onChange={e => setDebtDate(e.target.value)} /></Field>
      </div>
      {party && <label className="check"><input type="checkbox" checked={status === 'archived'} onChange={e => setStatus(e.target.checked ? 'archived' : 'active')} /> В архиве</label>}
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

function DirectoriesTab({ articles, reloadArticles }: { articles: Article[]; reloadArticles: () => void }) {
  const [parties, setParties] = useState<Counterparty[]>([]);
  const [editing, setEditing] = useState<Counterparty | 'new' | null>(null);
  const [newArticle, setNewArticle] = useState('');
  const [newKind, setNewKind] = useState<'expense' | 'income'>('expense');
  const [error, setError] = useState<string | null>(null);
  const loadParties = useCallback(() => { api.get<Counterparty[]>('/counterparties').then(setParties, e => setError(errorText(e))); }, []);
  useEffect(() => { loadParties(); }, [loadParties]);
  async function addArticle() {
    setError(null);
    try { await api.post('/articles', { name: newArticle, kind: newKind, status: 'active' }); setNewArticle(''); reloadArticles(); } catch (e) { setError(errorText(e)); }
  }
  async function toggle(a: Article) {
    try { await api.put(`/articles/${a.id}`, { name: a.name, kind: a.kind, status: a.status === 'active' ? 'archived' : 'active', baseVersion: a.version }); reloadArticles(); } catch (e) { setError(errorText(e)); }
  }
  return (
    <>
      {error && <Banner tone="error">{error}</Banner>}
      <section className="card">
        <h3>Статьи расходов и доходов</h3>
        <div className="row-3 align-end">
          <Field label="Новая статья" htmlFor="ar-new"><input id="ar-new" value={newArticle} onChange={e => setNewArticle(e.target.value)} maxLength={80} /></Field>
          <Field label="Тип" htmlFor="ar-kind"><select id="ar-kind" value={newKind} onChange={e => setNewKind(e.target.value as 'expense' | 'income')}><option value="expense">Расход</option><option value="income">Доход</option></select></Field>
          <button type="button" className="btn btn-primary" disabled={newArticle.trim().length < 2} onClick={() => void addArticle()}>Добавить</button>
        </div>
        <ul className="plain-list">
          {articles.map(a => (
            <li key={a.id} className={a.status === 'archived' ? 'muted' : ''}>
              {a.name} <span className="muted small">· {a.kind === 'expense' ? 'расход' : 'доход'}{a.status === 'archived' ? ' · в архиве' : ''}</span>{' '}
              <button type="button" className="btn btn-ghost btn-small" onClick={() => void toggle(a)}>{a.status === 'active' ? 'В архив' : 'Вернуть'}</button>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <div className="card-head"><h3>Покупатели и поставщики</h3><button type="button" className="btn btn-small btn-primary" onClick={() => setEditing('new')}>Добавить</button></div>
        {parties.length === 0 ? (
          <Empty icon="users" title="Справочник пуст">Добавьте покупателей — их названия появятся в подсказках у продавцов и финансиста.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table table-click table-cards">
              <thead><tr><th>Название</th><th>БИН</th><th>Тип</th><th className="num">Начальный долг</th></tr></thead>
              <tbody>{parties.map(p => (
                <tr key={p.id} tabIndex={0} onClick={() => setEditing(p)} onKeyDown={e => { if (e.key === 'Enter') setEditing(p); }}>
                  <td>{p.name}{p.status === 'archived' && <span className="muted small"> · в архиве</span>}</td><td>{p.bin ?? '—'}</td>
                  <td>{p.kind === 'customer' ? 'Покупатель' : p.kind === 'supplier' ? 'Поставщик' : 'Оба'}</td>
                  <td className="num">{p.openingDebtTiyn ? `${formatTiyn(p.openingDebtTiyn)} на ${formatDateShort(p.openingDate!)}` : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      {editing && <PartyDialog party={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); loadParties(); }} />}
    </>
  );
}

const tabOf = (name: string | null): Tab | null => (['pnl', 'cash', 'debts', 'month', 'dirs'] as const).find(t => t === name) ?? null;

export function AccountingPage() {
  const { me } = useSession();
  const accountant = can(me.grants, 'enter', 'accounting');
  const director = me.grants.some(g => (g.permission === 'review' && g.dept === '*') || g.permission === 'admin');
  const [tab, setTab] = useState<Tab>(() => tabOf(hashParam('tab')) ?? 'pnl');
  const [found, setFound] = useState<string | null>(null); // the customer a search result points at
  useLinkParams('accounting', ['tab', 'who'], link => { const t = tabOf(link.tab ?? null); if (t) setTab(t); setFound(link.who ?? null); });
  // On a phone the tabs are wider than the screen: the open one comes into view.
  useEffect(() => { document.querySelector('.tabs .active')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [tab]);
  const [articles, setArticles] = useState<Article[]>([]);
  const loadArticles = useCallback(() => { api.get<Article[]>('/articles').then(setArticles, () => setArticles([])); }, []);
  useEffect(() => { loadArticles(); }, [loadArticles]);
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'pnl', label: 'Прибыль и убытки' },
    { value: 'cash', label: 'Движение денег' },
    { value: 'debts', label: 'Долги покупателей' },
    { value: 'month', label: 'Отчёт за месяц' },
    ...(accountant || director ? [{ value: 'dirs' as Tab, label: 'Справочники' }] : []),
  ];
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Бухгалтерия</h1><Help>
            <p><strong>Прибыль</strong> = выручка из отчётов продаж − расходы из месячного отчёта бухгалтерии. Она появляется, когда месяц закончился и все его отчёты подтверждены.</p>
            <p><strong>Движение денег</strong> — поступления и выплаты из ежедневных отчётов финансов, по статьям. <strong>Долги</strong> — кто из покупателей сколько должен.</p>
            <p>Месячный отчёт с начислениями (зарплата, налоги, аренда) заполняет бухгалтер на вкладке «Месяц».</p>
          </Help></div>
          <p className="muted">Управленческий учёт: только подтверждённые руководителем отчёты.</p>
        </div>
      </header>
      <nav className="tabs" aria-label="Разделы бухгалтерии" data-guide="accounting-tabs">
        {tabs.map(t => <button key={t.value} type="button" className={t.value === tab ? 'active' : ''} aria-current={t.value === tab} onClick={() => setTab(t.value)}>{t.label}</button>)}
      </nav>
      {tab === 'pnl' && <PnlTab />}
      {tab === 'cash' && <CashTab articles={articles} />}
      {tab === 'debts' && <DebtsTab found={found} />}
      {tab === 'month' && <MonthTab />}
      {tab === 'dirs' && <DirectoriesTab articles={articles} reloadArticles={loadArticles} />}
    </div>
  );
}
