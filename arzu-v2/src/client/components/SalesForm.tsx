import { useId, useState } from 'react';
import { formatCount, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Counterparty, Item, SalesData, SalesLine } from '../../shared/types';
import { newLineId } from '../offline';
import { Icon } from './Icon';
import { ItemPicker } from './ItemPicker';
import { LineHead, NoActivity, QtyRow, defaultUnit, viewLine } from './ProductionForm';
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
export function SalesForm({ data, onChange, items, saved, readOnly, onNewItem, parties = [], onCopyPrevious = null, showMissing = false }: {
  data: SalesData; onChange: (d: SalesData) => void; items: Item[]; saved: SalesLine[]; readOnly: boolean; onNewItem: (() => void) | null;
  parties?: Counterparty[];
  /** Same items and customers as the last sales report, quantities and sums left empty. */
  onCopyPrevious?: (() => void) | null;
  showMissing?: boolean;
}) {
  const listId = useId();
  const [picking, setPicking] = useState<{ replace: string | null } | null>(null);
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  const set = (patch: Partial<SalesData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<SalesData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  // The buyer of the last line continues: one delivery usually has several products.
  const add = (i: Item) => set({
    lines: [...data.lines, { id: newLineId(), itemId: i.id, unit: defaultUnit(i), qty: null, amountTiyn: null, customer: data.lines.at(-1)?.customer ?? null }],
  });
  const inReport = new Map<string, number>();
  for (const l of data.lines) inReport.set(l.itemId, (inReport.get(l.itemId) ?? 0) + 1);

  return (
    <div className="form-stack" data-guide="report-fields">
      <NoActivity checked={data.noActivity} disabled={readOnly} label="Продаж в этот день не было" onChange={noActivity => set({ noActivity })} />

      {!data.noActivity && (
        <section className="card form-card">
          <div className="panel-head"><h2>Продажи</h2><span className="muted small">одна строка — один товар в отгрузке</span></div>
          {data.lines.length === 0 && (
            <div className="form-start">
              <p className="muted">Добавьте проданные товары. Оплату покупателя вносит финансист отдельно.</p>
              {!readOnly && onCopyPrevious && <button type="button" className="btn" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>}
            </div>
          )}
          <ol className="item-lines">
            {data.lines.map((line, index) => {
              const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
              const price = v.pieces && line.amountTiyn ? Math.round(line.amountTiyn / v.pieces) : null;
              return (
                <li key={line.id}>
                  <LineHead index={index} item={itemBy.get(line.itemId)} label={v.label} readOnly={readOnly} meta={line.customer ?? undefined}
                    onReplace={() => setPicking({ replace: line.id })} onRemove={() => set({ lines: data.lines.filter(l => l.id !== line.id) })} />
                  <QtyRow index={index} qty={line.qty} unit={line.unit} units={v.units} step={1} readOnly={readOnly} missing={showMissing && line.qty === null}
                    onQty={qty => setLine(line.id, { qty })} onUnit={unit => setLine(line.id, { unit })} />
                  <div className="pair-row">
                    <div className={showMissing && line.amountTiyn === null ? 'qty-missing' : undefined}>
                      <NumberInput label="Сумма продажи" scale={2} suffix="₸" value={line.amountTiyn} disabled={readOnly} onChange={amountTiyn => setLine(line.id, { amountTiyn })} placeholder="0" />
                    </div>
                    <Field label="Покупатель">
                      <input value={line.customer ?? ''} disabled={readOnly} maxLength={200} list={listId} placeholder="необязательно"
                        onChange={e => setLine(line.id, { customer: e.target.value || null })} />
                    </Field>
                  </div>
                  <p className="item-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        {v.piecesPerUnit && v.piecesPerUnit > 1 ? <><span className="muted">{formatCount(line.qty ?? 0)} × {v.piecesPerUnit} =</span> <strong>{formatCount(v.pieces)} шт.</strong> · </> : null}
                        {v.weightMg !== null ? <>≈ <strong>{formatMgAsKg(v.weightMg)}</strong></> : <span className="muted">вес неизвестен</span>}
                        {price !== null && <> · <strong>{formatTiyn(price)}</strong> за шт.</>}
                      </>
                    ) : <span className={showMissing ? 'diff-warn' : 'muted'}>Впишите количество и сумму</span>}
                  </p>
                </li>
              );
            })}
          </ol>
          {!readOnly && <button type="button" className="add-line" onClick={() => setPicking({ replace: null })}><Icon name="plus" />Добавить товар</button>}
        </section>
      )}

      <datalist id={listId}>{parties.filter(p => p.status === 'active' && p.kind !== 'supplier').map(p => <option key={p.id} value={p.name} />)}</datalist>
      {picking && (
        <ItemPicker title={picking.replace ? 'Выберите другой товар' : 'Добавить товар'} items={items} inReport={inReport} replace={!!picking.replace}
          newLabel="Новый товар" onClose={() => setPicking(null)} onNew={onNewItem && (() => { setPicking(null); onNewItem(); })}
          onPick={i => {
            const line = data.lines.find(l => l.id === picking.replace);
            if (!line) { add(i); return; }
            setLine(line.id, { itemId: i.id, unit: i.units.some(u => u.unit === line.unit) ? line.unit : defaultUnit(i) });
            setPicking(null);
          }} />
      )}
    </div>
  );
}
