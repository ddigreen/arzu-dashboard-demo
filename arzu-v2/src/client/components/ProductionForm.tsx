import { useId } from 'react';
import { formatCount, formatMgAsKg, piecesFor, weightMgFor } from '../../shared/numbers';
import type { Item, ProductionData, ProductionLine } from '../../shared/types';
import { newLineId } from '../offline';
import { Icon } from './Icon';
import { Field, NumberInput } from './ui';

export interface LineView {
  label: string;
  units: string[];
  piecesPerUnit: number | null;
  pieces: number | null;
  weightMg: number | null;
  snapshot: boolean;
}

export const itemLabel = (i: { name: string; variant: string | null }) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

/**
 * Same rule as the server: a line keeps the snapshot it was saved with while its
 * item and unit stay the same; a new or changed line takes the current catalog.
 */
export function viewLine(line: ProductionData['lines'][number], saved: ProductionLine | undefined, item: Item | undefined): LineView {
  const keep = saved && saved.itemId === line.itemId && saved.unit === line.unit;
  const ppu = keep ? saved.piecesPerUnit : item?.units.find(u => u.unit === line.unit)?.piecesPerUnit ?? null;
  const mg = keep ? saved.mgPerPiece : item?.mgPerPiece ?? null;
  let pieces: number | null = null;
  let weightMg: number | null = null;
  try {
    pieces = line.qty !== null && ppu !== null ? piecesFor(line.qty, ppu) : null;
    weightMg = pieces !== null ? weightMgFor(pieces, mg) : null;
  } catch { /* overflow is reported by the server */ }
  const label = keep ? itemLabel({ name: saved.itemName, variant: saved.itemVariant }) : item ? itemLabel(item) : 'Позиция недоступна';
  const units = item ? item.units.map(u => u.unit) : keep ? [saved.unit] : [];
  return { label, units, piecesPerUnit: ppu, pieces, weightMg, snapshot: !!keep };
}

export function productionTotals(data: ProductionData, saved: ProductionLine[], items: Item[]) {
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  let pieces = 0;
  let weightMg = 0;
  let withoutWeight = 0;
  let complete = true;
  for (const line of data.lines) {
    const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
    if (v.pieces === null) { complete = false; continue; }
    pieces += v.pieces;
    if (v.weightMg === null) withoutWeight += v.pieces; else weightMg += v.weightMg;
  }
  return { pieces: data.lines.length ? pieces : null, weightMg, withoutWeight, complete };
}

export function ProductionForm({ data, onChange, items, saved, readOnly, onNewItem, onCopyPrevious }: {
  data: ProductionData; onChange: (d: ProductionData) => void; items: Item[]; saved: ProductionLine[]; readOnly: boolean;
  onNewItem: (lineId: string | null) => void; onCopyPrevious: (() => void) | null;
}) {
  const noteId = useId();
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  const totals = productionTotals(data, saved, items);
  const set = (patch: Partial<ProductionData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<ProductionData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });

  const addLine = () => {
    const first = items[0];
    const unit = first?.units.find(u => u.unit !== 'шт.')?.unit ?? first?.units[0]?.unit ?? 'шт.';
    set({ lines: [...data.lines, { id: newLineId(), itemId: first?.id ?? '', unit, qty: null }] });
  };

  return (
    <div className="form-stack" data-guide="report-fields">
      <label className="check check-large">
        <input type="checkbox" checked={data.noActivity} disabled={readOnly}
          onChange={e => set({ noActivity: e.target.checked, ...(e.target.checked ? { defectPieces: 0, rawUsedG: 0 } : {}) })} />
        Выпуска сегодня не было
      </label>

      {!data.noActivity && (
        <section className="card">
          <div className="card-head">
            <h3>Выпуск продукции</h3>
            {!readOnly && onCopyPrevious && data.lines.length === 0 && (
              <button type="button" className="btn btn-small" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>
            )}
          </div>
          {data.lines.length === 0 && <p className="muted">Добавьте позиции, которые выпустили за день.</p>}
          <ol className="lines">
            {data.lines.map((line, index) => {
              const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
              const inCatalog = itemBy.has(line.itemId);
              return (
                <li className="line" key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Позиция, строка ${index + 1}`} value={line.itemId} disabled={readOnly}
                      onChange={e => {
                        const item = itemBy.get(e.target.value);
                        const unit = item?.units.some(u => u.unit === line.unit) ? line.unit : item?.units.find(u => u.unit !== 'шт.')?.unit ?? 'шт.';
                        setLine(line.id, { itemId: e.target.value, unit });
                      }}>
                      {!inCatalog && <option value={line.itemId}>{v.label}</option>}
                      {!line.itemId && <option value="">Выберите позицию</option>}
                      {items.map(i => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
                    </select>
                    {!readOnly && (
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Удалить строку ${index + 1}`}
                        onClick={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}>Удалить</button>
                    )}
                  </div>
                  <div className="line-body">
                    <NumberInput label="Количество" value={line.qty} disabled={readOnly} stepper
                      onChange={qty => setLine(line.id, { qty })} placeholder="0" />
                    <Field label="Единица">
                      <select value={line.unit} disabled={readOnly} aria-label={`Единица, строка ${index + 1}`}
                        onChange={e => setLine(line.id, { unit: e.target.value })}>
                        {v.units.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </Field>
                  </div>
                  <p className="line-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        = <strong>{formatCount(v.pieces)} шт.</strong>
                        {v.piecesPerUnit && v.piecesPerUnit > 1 ? <span className="muted"> ({line.qty} × {v.piecesPerUnit})</span> : null}
                        {' · '}
                        {v.weightMg !== null ? <strong>{formatMgAsKg(v.weightMg)}</strong> : <span className="muted">вес неизвестен</span>}
                      </>
                    ) : <span className="muted">Введите количество</span>}
                    {v.snapshot && !inCatalog && <span className="muted"> · позиция в архиве, данные сохранены</span>}
                  </p>
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" onClick={addLine} disabled={!items.length}>+ Добавить строку</button>
              <button type="button" className="btn btn-ghost" onClick={() => onNewItem(null)}>Новая позиция в справочник</button>
            </div>
          )}
          {!items.length && <p className="muted small">Справочник пуст. Добавьте первую позицию.</p>}
        </section>
      )}

      {!data.noActivity && (
        <section className="card">
          <h3>Брак и сырьё</h3>
          <div className="row-2">
            <NumberInput label="Брак, шт." value={data.defectPieces} disabled={readOnly}
              onChange={defectPieces => set({ defectPieces })} hint="0, если брака не было" />
            <NumberInput label="Сырьё в производство" scale={3} suffix="кг" value={data.rawUsedG} disabled={readOnly}
              onChange={rawUsedG => set({ rawUsedG })} hint="Общий расход за день" />
          </div>
        </section>
      )}

      <Field label="Комментарий" htmlFor={noteId}>
        <textarea id={noteId} rows={2} value={data.note ?? ''} disabled={readOnly} maxLength={2000}
          onChange={e => set({ note: e.target.value || null })} />
      </Field>

      {!data.noActivity && data.lines.length > 0 && (
        <div className="summary">
          <div><span className="muted">Итого выпуск</span><strong>{totals.pieces !== null ? `${formatCount(totals.pieces)} шт.` : '—'}</strong></div>
          <div><span className="muted">Вес нетто</span><strong>{formatMgAsKg(totals.weightMg)}</strong></div>
          {totals.withoutWeight > 0 && <p className="muted small">Вес неизвестен для {formatCount(totals.withoutWeight)} шт. — у позиции не указана масса.</p>}
        </div>
      )}
    </div>
  );
}
