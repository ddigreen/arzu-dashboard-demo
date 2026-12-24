import { useId } from 'react';
import type { Article, CashOperation, Counterparty, FinanceData } from '../../shared/types';
import { newLineId } from '../offline';
import { Icon } from './Icon';
import { NoActivity } from './ProductionForm';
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

const SIGN = { in: '+', out: '−', transfer: '⇄' } as const;
/** Common reasons as one tap; the text stays editable. */
const PURPOSES = {
  in: ['Оплата за товар', 'Предоплата', 'Возврат денег'], out: ['Сырьё', 'Зарплата', 'Аренда', 'Коммунальные', 'Доставка', 'Налоги'], transfer: ['Касса → счёт', 'Счёт → касса'],
} as const;

export function FinanceForm({ data, onChange, readOnly, articles = [], parties = [], showMissing = false }: {
  data: FinanceData; onChange: (d: FinanceData) => void; readOnly: boolean; articles?: Article[]; parties?: Counterparty[]; showMissing?: boolean;
}) {
  const listId = useId();
  const active = articles.filter(a => a.status === 'active');
  const set = (patch: Partial<FinanceData>) => onChange({ ...data, ...patch });
  const setOp = (id: string, patch: Partial<CashOperation>) =>
    set({ operations: data.operations.map(o => (o.id === id ? { ...o, ...patch } : o)) });
  const add = (direction: CashOperation['direction']) =>
    set({ operations: [...data.operations, { id: newLineId(), direction, amountTiyn: null, purpose: '', counterparty: null, isOpex: false }] });

  return (
    <div className="form-stack" data-guide="report-fields">
      <NoActivity checked={data.noActivity} disabled={readOnly} label="Движений денег в этот день не было" onChange={noActivity => set({ noActivity })} />

      {!data.noActivity && (
        <section className="card form-card">
          <div className="panel-head"><h2>Денежные операции</h2>{data.operations.length > 0 && <span className="muted small">записей: {data.operations.length}</span>}</div>
          {data.operations.length === 0 && (
            <div className="form-start"><p className="muted">Добавьте поступления и выплаты за день. Переводы между своей кассой и счетами не считаются ни поступлением, ни выплатой.</p></div>
          )}
          <ol className="item-lines">
            {data.operations.map((op, index) => (
              <li key={op.id}>
                <div className="op-head">
                  <span className={`op-sign op-sign-${op.direction}`} aria-hidden="true">{SIGN[op.direction]}</span>
                  {readOnly ? <strong>{DIRECTION_LABEL[op.direction]}</strong> : (
                    <Segmented label={`Тип операции ${index + 1}`} value={op.direction}
                      onChange={direction => setOp(op.id, { direction, isOpex: direction === 'out' ? op.isOpex : false, articleId: null })}
                      options={(['in', 'out', 'transfer'] as const).map(v => ({ value: v, label: DIRECTION_LABEL[v] }))} />
                  )}
                  {!readOnly && (
                    <button type="button" className="icon-button item-remove" aria-label={`Удалить операцию ${index + 1}`} title="Удалить операцию"
                      onClick={() => set({ operations: data.operations.filter(o => o.id !== op.id) })}><Icon name="trash" /></button>
                  )}
                </div>
                <div className="pair-row">
                  <div className={showMissing && op.amountTiyn === null ? 'qty-missing' : undefined}>
                    <NumberInput label={`${index + 1}. Сумма`} scale={2} suffix="₸" value={op.amountTiyn} disabled={readOnly} placeholder="0" onChange={amountTiyn => setOp(op.id, { amountTiyn })} />
                  </div>
                  <div className={showMissing && !op.purpose.trim() ? 'qty-missing' : undefined}>
                    <Field label="Назначение">
                      <input value={op.purpose} disabled={readOnly} maxLength={200} placeholder={op.direction === 'in' ? 'За что пришли деньги' : op.direction === 'out' ? 'На что потратили' : 'Откуда и куда'}
                        onChange={e => setOp(op.id, { purpose: e.target.value })} />
                    </Field>
                  </div>
                </div>
                {!readOnly && !op.purpose && (
                  <div className="chips" role="group" aria-label="Частые назначения">
                    {PURPOSES[op.direction].map(p => <button key={p} type="button" onClick={() => setOp(op.id, { purpose: p })}>{p}</button>)}
                  </div>
                )}
                {op.direction !== 'transfer' && (
                  <div className="pair-row">
                    <div className={showMissing && op.direction === 'in' && !op.counterparty?.trim() ? 'qty-missing' : undefined}>
                      <Field label={op.direction === 'in' ? 'Плательщик' : 'Получатель'}>
                        <input value={op.counterparty ?? ''} disabled={readOnly} maxLength={200} list={listId} placeholder={op.direction === 'in' ? 'от кого' : 'необязательно'}
                          onChange={e => setOp(op.id, { counterparty: e.target.value || null })} />
                      </Field>
                    </div>
                    {active.length > 0 && (
                      <Field label="Статья">
                        <select value={op.articleId ?? ''} disabled={readOnly} onChange={e => setOp(op.id, { articleId: e.target.value || null })}>
                          <option value="">бухгалтер укажет</option>
                          {active.filter(a => a.kind === (op.direction === 'in' ? 'income' : 'expense')).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </Field>
                    )}
                  </div>
                )}
                {op.direction === 'out' && (
                  <label className="check op-opex">
                    <input type="checkbox" checked={op.isOpex} disabled={readOnly} onChange={e => setOp(op.id, { isOpex: e.target.checked })} />
                    <span>Операционный расход <span className="muted small">— текущая работа: аренда, свет, доставка</span></span>
                  </label>
                )}
              </li>
            ))}
          </ol>
          {!readOnly && (
            <div className="add-ops">
              <button type="button" className="add-line" onClick={() => add('in')}><Icon name="plus" />Поступление</button>
              <button type="button" className="add-line" onClick={() => add('out')}><Icon name="plus" />Выплата</button>
              <button type="button" className="add-line" onClick={() => add('transfer')}><Icon name="plus" />Перевод</button>
            </div>
          )}
        </section>
      )}
      <datalist id={listId}>{parties.filter(p => p.status === 'active').map(p => <option key={p.id} value={p.name} />)}</datalist>
    </div>
  );
}
