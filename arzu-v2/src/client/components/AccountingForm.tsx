import { useId, useState } from 'react';
import { formatTiyn } from '../../shared/numbers';
import type { AccountingData, AccountingLine, Article, Cashflow } from '../../shared/types';
import { api, errorText } from '../api';
import { newLineId } from '../offline';
import { Banner, Field, NumberInput } from './ui';

/**
 * Monthly accounting report: expenses (and other income) of the month by article.
 * This is the only source of expenses in profit and loss, so cash payments are never
 * counted twice. "Fill from payments" pre-fills it from the month's approved payouts.
 */
export function AccountingForm({ data, onChange, articles, saved, month, readOnly }: {
  data: AccountingData; onChange: (d: AccountingData) => void; articles: Article[]; saved: AccountingLine[]; month: string; readOnly: boolean;
}) {
  const noteId = useId();
  const [hint, setHint] = useState<string | null>(null);
  const active = articles.filter(a => a.status === 'active');
  const byId = new Map(articles.map(a => [a.id, a]));
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const set = (patch: Partial<AccountingData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<AccountingData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  const kindOf = (l: AccountingData['lines'][number]) => byId.get(l.articleId)?.kind ?? savedBy.get(l.id)?.articleKind ?? 'expense';
  const expense = data.lines.reduce((s, l) => s + (kindOf(l) === 'expense' ? l.amountTiyn ?? 0 : 0), 0);
  const income = data.lines.reduce((s, l) => s + (kindOf(l) === 'income' ? l.amountTiyn ?? 0 : 0), 0);

  async function fillFromPayments() {
    setHint(null);
    try {
      const cf = await api.get<Cashflow>(`/accounting/cashflow?month=${month}`);
      const have = new Set(data.lines.map(l => l.articleId));
      const add = cf.byArticle.filter(a => a.articleId && a.outflowTiyn > 0 && byId.get(a.articleId)?.kind === 'expense' && !have.has(a.articleId));
      const unclassified = cf.byArticle.find(a => a.articleId === null)?.outflowTiyn ?? 0;
      set({ noActivity: false, lines: [...data.lines, ...add.map(a => ({ id: newLineId(), articleId: a.articleId!, amountTiyn: a.outflowTiyn, comment: 'По выплатам месяца' }))] });
      setHint(`Добавлено статей: ${add.length}.${unclassified ? ` Выплаты без статьи на ${formatTiyn(unclassified)} не перенесены — укажите им статью во вкладке «Движение денег».` : ''} Проверьте суммы: здесь нужны расходы, относящиеся к месяцу, а не только оплаченные.`);
    } catch (e) { setHint(errorText(e)); }
  }

  return (
    <div className="form-stack">
      <label className="check check-large">
        <input type="checkbox" checked={data.noActivity} disabled={readOnly} onChange={e => set({ noActivity: e.target.checked })} />
        Начислений за месяц не было
      </label>
      {!data.noActivity && (
        <section className="card">
          <div className="card-head">
            <h3>Расходы и доходы месяца</h3>
            {!readOnly && <button type="button" className="btn btn-small" onClick={() => void fillFromPayments()}>Подставить из выплат месяца</button>}
          </div>
          {hint && <Banner tone="info">{hint}</Banner>}
          {data.lines.length === 0 && <p className="muted">Внесите расходы, относящиеся к месяцу: сырьё, зарплату, налоги, аренду и прочее. Они попадут в отчёт о прибыли после проверки руководителем.</p>}
          <ol className="lines">
            {data.lines.map((line, index) => {
              const archived = !byId.has(line.articleId) || byId.get(line.articleId)!.status !== 'active';
              return (
                <li className={`line ${kindOf(line) === 'income' ? 'op-in' : 'op-out'}`} key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Статья, строка ${index + 1}`} value={line.articleId} disabled={readOnly} onChange={e => setLine(line.id, { articleId: e.target.value })}>
                      {archived && <option value={line.articleId}>{savedBy.get(line.id)?.articleName ?? 'Статья'}</option>}
                      <optgroup label="Расходы">{active.filter(a => a.kind === 'expense').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
                      <optgroup label="Прочие доходы">{active.filter(a => a.kind === 'income' && a.id !== 'ar_sales_in').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
                    </select>
                    {!readOnly && <button type="button" className="btn btn-ghost btn-small" onClick={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}>Удалить</button>}
                  </div>
                  <div className="line-body">
                    <NumberInput label="Сумма" scale={2} suffix="₸" value={line.amountTiyn} disabled={readOnly} onChange={amountTiyn => setLine(line.id, { amountTiyn })} />
                    <Field label="Комментарий">
                      <input value={line.comment ?? ''} disabled={readOnly} maxLength={300} onChange={e => setLine(line.id, { comment: e.target.value || null })} />
                    </Field>
                  </div>
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" disabled={!active.length}
                onClick={() => set({ lines: [...data.lines, { id: newLineId(), articleId: active.find(a => a.kind === 'expense')?.id ?? active[0].id, amountTiyn: null, comment: null }] })}>
                + Статья
              </button>
            </div>
          )}
        </section>
      )}
      <Field label="Комментарий к месяцу" htmlFor={noteId}>
        <textarea id={noteId} rows={2} value={data.note ?? ''} disabled={readOnly} maxLength={2000} onChange={e => set({ note: e.target.value || null })} />
      </Field>
      {!data.noActivity && data.lines.length > 0 && (
        <div className="summary">
          <div><span className="muted">Расходы месяца</span><strong>{formatTiyn(expense)}</strong></div>
          <div><span className="muted">Прочие доходы</span><strong>{formatTiyn(income)}</strong></div>
        </div>
      )}
    </div>
  );
}
