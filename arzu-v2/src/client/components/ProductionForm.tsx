import { useId } from 'react';
import { PRODUCTION_BOX_UNIT, formatCount, formatMgAsKg, formatPackagingCount, isProductionBoxUnit, piecesFor, weightMgFor } from '../../shared/numbers';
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
export function viewLine(line: ProductionData['lines'][number], saved: ProductionLine | undefined, item: Item | undefined): LineView {
  const keep = saved && saved.itemId === line.itemId && saved.unit === line.unit;
  const ppu = isProductionBoxUnit(line.unit) && line.piecesPerUnit !== undefined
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
  return { label, units, piecesPerUnit: ppu, pieces, weightMg, mgPerPiece: mg, snapshot: !!keep };
}

const boxFactor = (item: Item | undefined) => item?.units.find(u => isProductionBoxUnit(u.unit))?.piecesPerUnit ?? null;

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
    const v = viewLine(line, savedBy.get(line.id), itemBy.get(line.itemId));
    const inBoxes = isProductionBoxUnit(line.unit);
    if (inBoxes) boxes += line.qty ?? 0;
    if (v.pieces === null) { complete = false; continue; }
    pieces += v.pieces;
    if (inBoxes) packs += v.pieces;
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
  const hasBoxes = data.lines.some(line => isProductionBoxUnit(line.unit));
  const hasOtherUnits = data.lines.some(line => !isProductionBoxUnit(line.unit));
  const set = (patch: Partial<ProductionData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<ProductionData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });

  const addLine = () => {
    const first = items[0];
    set({ lines: [...data.lines, { id: newLineId(), itemId: first?.id ?? '', unit: PRODUCTION_BOX_UNIT, qty: null,
      piecesPerUnit: boxFactor(first) }] });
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
              const item = itemBy.get(line.itemId);
              const v = viewLine(line, savedBy.get(line.id), item);
              const inBoxes = isProductionBoxUnit(line.unit);
              // Use a legacy row's own code as the option value so viewing or editing it preserves its snapshot.
              const boxOption = inBoxes ? line.unit : PRODUCTION_BOX_UNIT;
              return (
                <li className="line" key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Позиция, строка ${index + 1}`} value={line.itemId} disabled={readOnly}
                      onChange={e => {
                        const item = itemBy.get(e.target.value);
                        const unit = !inBoxes && item?.units.some(u => u.unit === line.unit) ? line.unit : PRODUCTION_BOX_UNIT;
                        setLine(line.id, { itemId: e.target.value, unit, piecesPerUnit: isProductionBoxUnit(unit) ? boxFactor(item) : undefined });
                      }}>
                      {!item && <option value={line.itemId}>{v.label}</option>}
                      {!line.itemId && <option value="">Выберите позицию</option>}
                      {items.map(i => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
                    </select>
                    {!readOnly && (
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Удалить строку ${index + 1}`}
                        onClick={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}>Удалить</button>
                    )}
                  </div>
                  <div className="line-body">
                    <NumberInput label={inBoxes ? 'Количество коробок' : 'Количество'} value={line.qty} disabled={readOnly} stepper
                      onChange={qty => setLine(line.id, { qty })} placeholder="0" />
                    <Field label="Единица">
                      <select value={line.unit} disabled={readOnly} aria-label={`Единица, строка ${index + 1}`}
                        onChange={e => setLine(line.id, { unit: e.target.value,
                          piecesPerUnit: isProductionBoxUnit(e.target.value) ? boxFactor(item) : undefined })}>
                        {(inBoxes || item || v.snapshot) && <option value={boxOption}>Коробки</option>}
                        {v.units.filter(u => !isProductionBoxUnit(u)).map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </Field>
                  </div>
                  {inBoxes && <div className="line-body">
                    <NumberInput label="Пачек в одной коробке" value={v.piecesPerUnit} disabled={readOnly} placeholder="Укажите количество"
                      onChange={piecesPerUnit => setLine(line.id, { piecesPerUnit })} />
                  </div>}
                  <p className="line-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        = <strong>{inBoxes ? formatPackagingCount(v.pieces, 'pack') : `${formatCount(v.pieces)} шт.`}</strong>
                        {v.piecesPerUnit ? <span className="muted"> ({line.qty} × {v.piecesPerUnit})</span> : null}
                        {' · '}
                        {v.weightMg !== null ? <strong>{formatMgAsKg(v.weightMg)}</strong> : <span className="muted">вес неизвестен</span>}
                      </>
                    ) : <span className="muted">{inBoxes && v.piecesPerUnit === null
                      ? 'Укажите количество пачек в коробке'
                      : 'Введите количество'}</span>}
                    {v.snapshot && !item && <span className="muted"> · позиция в архиве, данные сохранены</span>}
                  </p>
                  {inBoxes && <p className="muted small">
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
