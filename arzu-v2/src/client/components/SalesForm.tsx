import { useId } from 'react';
import { formatCount, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Counterparty, Item, SalesData, SalesLine } from '../../shared/types';
import { newLineId } from '../offline';
import { itemLabel, viewLine } from './ProductionForm';
import { Icon } from './Icon';
import { Field, NumberInput } from './ui';

export function salesTotals(data: SalesData, saved: SalesLine[], items: Item[]) {
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  let pieces = 0;
  let weightMg = 0;
  let withoutWeight = 0;
  let revenue = 0;
  for (const line of data.lines) {
    revenue += line.amountTiyn ?? 0;
    const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
    if (v.pieces === null) continue;
    pieces += v.pieces;
    if (v.weightMg === null) withoutWeight += v.pieces; else weightMg += v.weightMg;
  }
  return { pieces, weightMg, withoutWeight, revenue };
}

/** Sales by item: quantity in the operator's unit (same packaging rules as production) and the amount of the sale. */
export function SalesForm({ data, onChange, items, saved, readOnly, onNewItem, parties = [], onCopyPrevious = null }: {
  data: SalesData; onChange: (d: SalesData) => void; items: Item[]; saved: SalesLine[]; readOnly: boolean; onNewItem: (() => void) | null;
  parties?: Counterparty[];
  /** Same items and customers as the last sales report, quantities and sums left empty. */
  onCopyPrevious?: (() => void) | null;
}) {
  const noteId = useId();
  const listId = useId();
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  const set = (patch: Partial<SalesData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<SalesData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  const add = () => {
    const first = items[0];
    const unit = first?.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.';
    const lastCustomer = data.lines.at(-1)?.customer ?? null;
    set({ lines: [...data.lines, { id: newLineId(), itemId: first?.id ?? '', unit, qty: null, amountTiyn: null, customer: lastCustomer }] });
  };
  const t = salesTotals(data, saved, items);

  return (
    <div className="form-stack" data-guide="report-fields">
      <label className="check check-large">
        <input type="checkbox" checked={data.noActivity} disabled={readOnly} onChange={e => set({ noActivity: e.target.checked })} />
        Продаж сегодня не было
      </label>

      {!data.noActivity && (
        <section className="card">
          <div className="card-head">
            <h3>Продажи</h3>
            {!readOnly && onCopyPrevious && data.lines.length === 0 && (
              <button type="button" className="btn btn-small" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>
            )}
          </div>
          {data.lines.length === 0 && <p className="muted">Одна строка — одна позиция в отгрузке. Оплату покупателя вносит финансист отдельно.</p>}
          <ol className="lines">
            {data.lines.map((line, index) => {
              const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
              const inCatalog = itemBy.has(line.itemId);
              const price = v.pieces && line.amountTiyn ? Math.round(line.amountTiyn / v.pieces) : null;
              return (
                <li className="line op-in" key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Позиция, строка ${index + 1}`} value={line.itemId} disabled={readOnly}
                      onChange={e => {
                        const item = itemBy.get(e.target.value);
                        const unit = item?.units.some(u => u.unit === line.unit) ? line.unit : item?.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.';
                        setLine(line.id, { itemId: e.target.value, unit });
                      }}>
                      {!inCatalog && <option value={line.itemId}>{v.label}</option>}
                      {items.map(i => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
                    </select>
                    {!readOnly && (
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Удалить строку ${index + 1}`}
                        onClick={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}>Удалить</button>
                    )}
                  </div>
                  <div className="line-body">
                    <NumberInput label="Количество" value={line.qty} disabled={readOnly} stepper onChange={qty => setLine(line.id, { qty })} placeholder="0" />
                    <Field label="Единица">
                      <select value={line.unit} disabled={readOnly} aria-label={`Единица, строка ${index + 1}`} onChange={e => setLine(line.id, { unit: e.target.value })}>
                        {v.units.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div className="line-body">
                    <NumberInput label="Сумма продажи" scale={2} suffix="₸" value={line.amountTiyn} disabled={readOnly}
                      onChange={amountTiyn => setLine(line.id, { amountTiyn })} />
                    <Field label="Покупатель">
                      <input value={line.customer ?? ''} disabled={readOnly} maxLength={200} list={listId}
                        onChange={e => setLine(line.id, { customer: e.target.value || null })} />
                    </Field>
                  </div>
                  <p className="line-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        = <strong>{formatCount(v.pieces)} шт.</strong>
                        {' · '}{v.weightMg !== null ? <strong>{formatMgAsKg(v.weightMg)}</strong> : <span className="muted">вес неизвестен</span>}
                        {price !== null && <span className="muted"> · {formatTiyn(price)} за шт.</span>}
                      </>
                    ) : <span className="muted">Введите количество</span>}
                  </p>
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" onClick={add} disabled={!items.length}>+ Продажа</button>
              {onNewItem && <button type="button" className="btn btn-ghost" onClick={onNewItem}>Новая позиция в справочник</button>}
            </div>
          )}
          {!items.length && <p className="muted small">{onNewItem ? 'Добавьте продукцию в справочник.' : 'Попросите руководителя или администратора добавить продукцию в справочник.'}</p>}
        </section>
      )}

      <datalist id={listId}>{parties.filter(p => p.status === 'active' && p.kind !== 'supplier').map(p => <option key={p.id} value={p.name} />)}</datalist>
      <Field label="Комментарий" htmlFor={noteId}>
        <textarea id={noteId} rows={2} value={data.note ?? ''} disabled={readOnly} maxLength={2000} onChange={e => set({ note: e.target.value || null })} />
      </Field>

      {!data.noActivity && data.lines.length > 0 && (
        <div className="summary">
          <div><span className="muted">Продано</span><strong>{formatCount(t.pieces)} шт.</strong></div>
          <div><span className="muted">Вес нетто</span><strong>{formatMgAsKg(t.weightMg)}</strong></div>
          <div><span className="muted">Выручка</span><strong>{formatTiyn(t.revenue)}</strong></div>
          {t.withoutWeight > 0 && <p className="muted small">Вес неизвестен для {formatCount(t.withoutWeight)} шт.</p>}
        </div>
      )}
    </div>
  );
}
