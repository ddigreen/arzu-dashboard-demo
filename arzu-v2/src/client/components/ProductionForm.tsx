import { useId } from 'react';
import { formatCount, formatMgAsKg, formatPackagingCount, piecesFor, weightMgFor } from '../../shared/numbers';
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
  mgPerPiece: number | null;
  snapshot: boolean;
}

export const itemLabel = (i: { name: string; variant: string | null }) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

/**
 * Same rule as the server: a line keeps the snapshot it was saved with while its
 * item and unit stay the same; a new or changed line takes the current catalog.
 */
export function viewLine(line: ProductionData['lines'][number], saved: ProductionLine | undefined, item: Item | undefined, allowCorrugated = false): LineView {
  const keep = saved && saved.itemId === line.itemId && saved.unit === line.unit;
  const ppu = (line.unit === 'кор.' || line.unit === 'гофр.') && line.piecesPerUnit !== undefined
    ? line.piecesPerUnit
    : keep ? saved.piecesPerUnit : item?.units.find(u => u.unit === line.unit)?.piecesPerUnit ?? null;
  const mg = keep ? saved.mgPerPiece : item?.mgPerPiece ?? null;
  let pieces: number | null = null;
  let weightMg: number | null = null;
  try {
    pieces = line.qty !== null && ppu !== null && ppu >= 1 && ppu <= 1_000_000 ? piecesFor(line.qty, ppu) : null;
    weightMg = pieces !== null ? weightMgFor(pieces, mg) : null;
  } catch { /* overflow is reported by the server */ }
  const label = keep ? itemLabel({ name: saved.itemName, variant: saved.itemVariant }) : item ? itemLabel(item) : 'Позиция недоступна';
  const units = item ? item.units.map(u => u.unit) : keep ? [saved.unit] : [];
  if (!units.includes('кор.') && (item || keep)) units.push('кор.');
  if (allowCorrugated && !units.includes('гофр.') && (item || keep)) units.unshift('гофр.');
  return { label, units, piecesPerUnit: ppu, pieces, weightMg, mgPerPiece: mg, snapshot: !!keep };
}

export function productionTotals(data: ProductionData, saved: ProductionLine[], items: Item[]) {
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  let pieces = 0;
  let boxes = 0;
  let packs = 0;
  let weightMg = 0;
  let withoutWeight = 0;
  let complete = true;
  for (const line of data.lines) {
    const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId), true);
    if (line.unit === 'гофр.') boxes += line.qty ?? 0;
    if (v.pieces === null) { complete = false; continue; }
    pieces += v.pieces;
    if (line.unit === 'гофр.') packs += v.pieces;
    if (v.weightMg === null) withoutWeight += v.pieces; else weightMg += v.weightMg;
  }
  return { pieces: data.lines.length ? pieces : null, boxes, packs, weightMg, withoutWeight, complete };
}

export function ProductionForm({ data, onChange, items, saved, readOnly, onNewItem, onCopyPrevious }: {
  data: ProductionData; onChange: (d: ProductionData) => void; items: Item[]; saved: ProductionLine[]; readOnly: boolean;
  onNewItem: ((lineId: string | null) => void) | null; onCopyPrevious: (() => void) | null;
}) {
  const noteId = useId();
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  const totals = productionTotals(data, saved, items);
  const hasBoxes = data.lines.some(line => line.unit === 'гофр.');
  const hasOtherUnits = data.lines.some(line => line.unit !== 'гофр.');
  const set = (patch: Partial<ProductionData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<ProductionData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });

  const addLine = () => {
    const first = items[0];
    set({ lines: [...data.lines, { id: newLineId(), itemId: first?.id ?? '', unit: 'гофр.', qty: null,
      piecesPerUnit: first?.units.find(u => u.unit === 'гофр.')?.piecesPerUnit ?? null }] });
  };

  return (
    <div className="form-stack" data-guide="report-fields">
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
              const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId), true);
              const inCatalog = itemBy.has(line.itemId);
              return (
                <li className="line" key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Позиция, строка ${index + 1}`} value={line.itemId} disabled={readOnly}
                      onChange={e => {
                        const item = itemBy.get(e.target.value);
                        const unit = line.unit === 'гофр.' ? 'гофр.' : item?.units.some(u => u.unit === line.unit) ? line.unit : 'гофр.';
                        const piecesPerUnit = unit === 'кор.' || unit === 'гофр.' ? item?.units.find(u => u.unit === unit)?.piecesPerUnit ?? null : undefined;
                        setLine(line.id, { itemId: e.target.value, unit, piecesPerUnit });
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
                    <NumberInput label={line.unit === 'гофр.' || line.unit === 'кор.' ? 'Количество коробок' : 'Количество'} value={line.qty} disabled={readOnly} stepper
                      onChange={qty => setLine(line.id, { qty })} placeholder="0" />
                    <Field label="Единица">
                      <select value={line.unit} disabled={readOnly} aria-label={`Единица, строка ${index + 1}`}
                        onChange={e => setLine(line.id, { unit: e.target.value,
                          piecesPerUnit: e.target.value === 'кор.' || e.target.value === 'гофр.' ? itemBy.get(line.itemId)?.units.find(u => u.unit === e.target.value)?.piecesPerUnit ?? null : undefined })}>
                        {v.units.map(u => <option key={u} value={u}>{u === 'гофр.' ? 'Коробки' : u === 'кор.' ? 'кор. (со штуками)' : u}</option>)}
                      </select>
                    </Field>
                  </div>
                  {(line.unit === 'кор.' || line.unit === 'гофр.') && <div className="line-body">
                    <NumberInput label={line.unit === 'гофр.' ? 'Пачек в одной коробке' : 'Штук в одной коробке'} value={v.piecesPerUnit} disabled={readOnly} placeholder="Укажите количество"
                      hint={line.unit === 'гофр.' ? undefined : 'Для этой строки отчёта'}
                      onChange={piecesPerUnit => setLine(line.id, { piecesPerUnit })} />
                  </div>}
                  <p className="line-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        = <strong>{line.unit === 'гофр.' ? formatPackagingCount(v.pieces, 'pack') : `${formatCount(v.pieces)} шт.`}</strong>
                        {v.piecesPerUnit ? <span className="muted"> ({line.qty} × {v.piecesPerUnit})</span> : null}
                        {' · '}
                        {v.weightMg !== null ? <strong>{formatMgAsKg(v.weightMg)}</strong> : <span className="muted">вес неизвестен</span>}
                      </>
                    ) : <span className="muted">{(line.unit === 'кор.' || line.unit === 'гофр.') && v.piecesPerUnit === null
                      ? line.unit === 'гофр.' ? 'Укажите количество пачек в коробке' : 'Укажите количество штук в коробке'
                      : 'Введите количество'}</span>}
                    {v.snapshot && !inCatalog && <span className="muted"> · позиция в архиве, данные сохранены</span>}
                  </p>
                  {line.unit === 'гофр.' && <p className="muted small">
                    {v.mgPerPiece !== null ? `Масса одной пачки — ${formatMgAsKg(v.mgPerPiece)}.`
                      : 'Попросите руководителя указать массу пачки в справочнике для расчёта веса.'}
                  </p>}
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" onClick={addLine} disabled={!items.length}>+ Добавить строку</button>
              {onNewItem && <button type="button" className="btn btn-ghost" onClick={() => onNewItem(null)}>Новая позиция в справочник</button>}
            </div>
          )}
          {!items.length && <p className="muted small">{onNewItem ? 'Справочник пуст. Добавьте первую позицию.' : 'Справочник пуст. Попросите руководителя или администратора добавить продукцию.'}</p>}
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
          <div><span className="muted">Итого выпуск</span><strong>{hasBoxes
            ? totals.boxes > 0 ? formatPackagingCount(totals.boxes, 'box') : '—'
            : totals.complete && totals.pieces !== null ? `${formatCount(totals.pieces)} шт.` : '—'}</strong></div>
          {hasBoxes && <div><span className="muted">Пачек в коробках</span><strong>{totals.complete ? formatPackagingCount(totals.packs, 'pack') : '—'}</strong></div>}
          {hasBoxes && hasOtherUnits && <div><span className="muted">Остальной выпуск</span><strong>{totals.complete && totals.pieces !== null ? `${formatCount(totals.pieces - totals.packs)} шт.` : '—'}</strong></div>}
          <div><span className="muted">Вес нетто</span><strong>{totals.complete && totals.withoutWeight === 0 ? formatMgAsKg(totals.weightMg) : '—'}</strong></div>
          {totals.withoutWeight > 0 && <p className="muted small">Для некоторых позиций в справочнике требуется указать массу.</p>}
        </div>
      )}
    </div>
  );
}
