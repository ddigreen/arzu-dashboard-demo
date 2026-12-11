import { useId } from 'react';
import { formatTiyn } from '../../shared/numbers';
import type { Article, CashOperation, Counterparty, FinanceData } from '../../shared/types';
import { newLineId } from '../offline';
import { Field, NumberInput, Segmented } from './ui';

const DIRECTION_LABEL = { in: 'Поступление', out: 'Выплата', transfer: 'Перевод' } as const;

export function financeTotals(data: FinanceData) {
  const sum = (f: (o: CashOperation) => boolean) => data.operations.reduce((s, o) => s + (f(o) ? o.amountTiyn ?? 0 : 0), 0);
  return {
    inflow: sum(o => o.direction === 'in'),
    outflow: sum(o => o.direction === 'out'),
    opex: sum(o => o.direction === 'out' && o.isOpex),
    transfer: sum(o => o.direction === 'transfer'),
  };
}

export function FinanceForm({ data, onChange, readOnly, articles = [], parties = [] }: {
  data: FinanceData; onChange: (d: FinanceData) => void; readOnly: boolean; articles?: Article[]; parties?: Counterparty[];
}) {
  const noteId = useId();
  const listId = useId();
  const active = articles.filter(a => a.status === 'active');
  const set = (patch: Partial<FinanceData>) => onChange({ ...data, ...patch });
  const setOp = (id: string, patch: Partial<CashOperation>) =>
    set({ operations: data.operations.map(o => (o.id === id ? { ...o, ...patch } : o)) });
  const add = (direction: CashOperation['direction']) =>
    set({ operations: [...data.operations, { id: newLineId(), direction, amountTiyn: null, purpose: '', counterparty: null, isOpex: false }] });
  const t = financeTotals(data);

  return (
    <div className="form-stack" data-guide="report-fields">
      <label className="check check-large">
        <input type="checkbox" checked={data.noActivity} disabled={readOnly} onChange={e => set({ noActivity: e.target.checked })} />
        Движений денег сегодня не было
      </label>

      {!data.noActivity && (
        <section className="card">
          <h3>Денежные операции</h3>
          {data.operations.length === 0 && <p className="muted">Добавьте поступления и выплаты за день. Внутренние переводы между кассой и счетами не считаются ни поступлением, ни выплатой.</p>}
          <ol className="lines">
            {data.operations.map((op, index) => (
              <li className={`line op-${op.direction}`} key={op.id}>
                <div className="line-head">
                  <span className="line-no">{index + 1}</span>
                  {readOnly ? <strong>{DIRECTION_LABEL[op.direction]}</strong> : (
                    <Segmented label={`Тип операции ${index + 1}`} value={op.direction}
                      onChange={direction => setOp(op.id, { direction, isOpex: direction === 'out' ? op.isOpex : false, articleId: null })}
                      options={(['in', 'out', 'transfer'] as const).map(v => ({ value: v, label: DIRECTION_LABEL[v] }))} />
                  )}
                  {!readOnly && (
                    <button type="button" className="btn btn-ghost btn-small" aria-label={`Удалить операцию ${index + 1}`}
                      onClick={() => set({ operations: data.operations.filter(o => o.id !== op.id) })}>Удалить</button>
                  )}
                </div>
                <div className="line-body">
                  <NumberInput label="Сумма" scale={2} suffix="₸" value={op.amountTiyn} disabled={readOnly}
                    onChange={amountTiyn => setOp(op.id, { amountTiyn })} />
                  <Field label="Назначение">
                    <input value={op.purpose} disabled={readOnly} maxLength={200} placeholder={op.direction === 'in' ? 'Оплата за товар' : 'Аренда, сырьё, зарплата…'}
                      onChange={e => setOp(op.id, { purpose: e.target.value })} />
                  </Field>
                </div>
                {op.direction !== 'transfer' && (
                  <div className="line-body">
                    <Field label={op.direction === 'in' ? 'Плательщик' : 'Получатель (необязательно)'}>
                      <input value={op.counterparty ?? ''} disabled={readOnly} maxLength={200} list={listId}
                        onChange={e => setOp(op.id, { counterparty: e.target.value || null })} />
                    </Field>
                    {active.length > 0 && (
                      <Field label="Статья (необязательно)">
                        <select value={op.articleId ?? ''} disabled={readOnly} onChange={e => setOp(op.id, { articleId: e.target.value || null })}>
                          <option value="">— бухгалтер укажет —</option>
                          {active.filter(a => a.kind === (op.direction === 'in' ? 'income' : 'expense')).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </Field>
                    )}
                  </div>
                )}
                {op.direction === 'out' && (
                  <label className="check">
                    <input type="checkbox" checked={op.isOpex} disabled={readOnly} onChange={e => setOp(op.id, { isOpex: e.target.checked })} />
                    Операционный расход
                  </label>
                )}
              </li>
            ))}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" onClick={() => add('in')}>+ Поступление</button>
              <button type="button" className="btn" onClick={() => add('out')}>+ Выплата</button>
              <button type="button" className="btn btn-ghost" onClick={() => add('transfer')}>+ Перевод</button>
            </div>
          )}
        </section>
      )}

      <datalist id={listId}>{parties.filter(p => p.status === 'active').map(p => <option key={p.id} value={p.name} />)}</datalist>
      <Field label="Комментарий" htmlFor={noteId}>
        <textarea id={noteId} rows={2} value={data.note ?? ''} disabled={readOnly} maxLength={2000}
          onChange={e => set({ note: e.target.value || null })} />
      </Field>

      {!data.noActivity && data.operations.length > 0 && (
        <div className="summary">
          <div><span className="muted">Поступило</span><strong>{formatTiyn(t.inflow)}</strong></div>
          <div><span className="muted">Выплачено</span><strong>{formatTiyn(t.outflow)}</strong></div>
          {t.opex > 0 && <div><span className="muted">из них операционные</span><strong>{formatTiyn(t.opex)}</strong></div>}
          {t.transfer > 0 && <div><span className="muted">Внутренние переводы</span><strong>{formatTiyn(t.transfer)}</strong></div>}
        </div>
      )}
    </div>
  );
}
