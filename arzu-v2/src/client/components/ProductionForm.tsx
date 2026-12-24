import { type ReactNode, useState } from 'react';
import {
  PRODUCTION_BOX_UNIT, formatCount, formatGramsAsKg, formatMgAsKg, formatPackagingCount, isProductionBoxUnit, piecesFor, weightMgFor,
} from '../../shared/numbers';
import type { DayContext, Item, ProductionData, ProductionLine } from '../../shared/types';
import { newLineId } from '../offline';
import { Icon } from './Icon';
import { ItemPicker } from './ItemPicker';
import { ItemThumb } from './ItemThumb';
import { NumberInput } from './ui';

export interface LineView {
  label: string;
  units: string[];
  piecesPerUnit: number | null;
  pieces: number | null;
  weightMg: number | null;
  mgPerPiece: number | null;
  snapshot: boolean;
}

const MAX_PACKS = 1_000_000; // the same limit as on the server
export const itemLabel = (i: { name: string; variant: string | null }) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

/**
 * Same rule as the server: a line keeps the snapshot it was saved with while its
 * item and unit stay the same; a new or changed line takes the current catalog.
 * The number of packs in a box typed into a production line wins over both.
 */
export function viewLine(line: ProductionData['lines'][number], saved: ProductionLine | undefined, item: Item | undefined): LineView {
  const keep = saved && saved.itemId === line.itemId && saved.unit === line.unit;
  const ppu = isProductionBoxUnit(line.unit) && line.piecesPerUnit !== undefined ? line.piecesPerUnit
    : keep ? saved.piecesPerUnit : item?.units.find(u => u.unit === line.unit)?.piecesPerUnit ?? null;
  const mg = keep ? saved.mgPerPiece : item?.mgPerPiece ?? null;
  let pieces: number | null = null;
  let weightMg: number | null = null;
  try {
    pieces = line.qty !== null && ppu !== null && ppu >= 1 && ppu <= MAX_PACKS ? piecesFor(line.qty, ppu) : null;
    weightMg = pieces !== null ? weightMgFor(pieces, mg) : null;
  } catch { /* overflow is reported by the server */ }
  const label = keep ? itemLabel({ name: saved.itemName, variant: saved.itemVariant }) : item ? itemLabel(item) : 'Позиция недоступна';
  const units = item ? item.units.map(u => u.unit) : keep ? [saved.unit] : [];
  return { label, units, piecesPerUnit: ppu, pieces, weightMg, mgPerPiece: mg, snapshot: !!keep };
}

export function productionTotals(data: ProductionData, saved: ProductionLine[], items: Item[]) {
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  let pieces = 0;
  let boxes = 0;
  let packs = 0; // pieces that were counted in boxes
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

/** Sales: the packaging of the product when it has one. */
export const defaultUnit = (item: Item | undefined) => item?.units.find(u => u.unit !== 'шт.')?.unit ?? item?.units[0]?.unit ?? 'шт.';
const PIECE_STEP = 10;
/** Production counts in boxes; how many packs a box holds comes from the catalogue and can be corrected in the line. */
const boxFactor = (item: Item | undefined) => item?.units.find(u => isProductionBoxUnit(u.unit))?.piecesPerUnit ?? null;
export const boxLine = (item: Item | undefined) => ({ unit: PRODUCTION_BOX_UNIT as string, piecesPerUnit: boxFactor(item) });

/** Photo, name (a tap changes the product), a hint under it and the button that removes the line. */
export function LineHead({ index, item, label, meta, readOnly, onReplace, onRemove }: {
  index: number; item: Item | undefined; label: string; meta?: ReactNode; readOnly: boolean; onReplace: (() => void) | null; onRemove: () => void;
}) {
  return (
    <div className="item-head">
      <ItemThumb item={item ?? { id: '', photo: null }} size={52} />
      <div className="item-name">
        {readOnly || !onReplace ? <strong>{index + 1}. {label}</strong> : (
          <button type="button" onClick={onReplace} title="Выбрать другую позицию" aria-label={`${label}: выбрать другую позицию`}>
            <strong>{index + 1}. {label}</strong><Icon name="chevron" />
          </button>
        )}
        {meta && <span className="muted small">{meta}</span>}
      </div>
      {!readOnly && <button type="button" className="icon-button item-remove" aria-label={`Удалить строку ${index + 1}: ${label}`} title="Удалить строку" onClick={onRemove}><Icon name="trash" /></button>}
    </div>
  );
}

/** Quantity with − and + and the unit it is counted in. */
export function QtyRow({ index, qty, unit, units, step, readOnly, missing, onQty, onUnit, unitName = u => u, label = 'Количество' }: {
  index: number; qty: number | null; unit: string; units: string[]; step: number; readOnly: boolean; missing?: boolean;
  onQty: (v: number | null) => void; onUnit: (u: string) => void; unitName?: (u: string) => string; label?: string;
}) {
  return (
    <div className={`qty-row${missing ? ' qty-missing' : ''}`}>
      <NumberInput label={`${label}, строка ${index + 1}`} hideLabel value={qty} disabled={readOnly} stepper step={step} onChange={onQty} placeholder="0" />
      {units.length > 1 ? (
        <select value={unit} disabled={readOnly} aria-label={`Единица, строка ${index + 1}`} onChange={e => onUnit(e.target.value)}>
          {units.map(u => <option key={u} value={u}>{unitName(u)}</option>)}
        </select>
      ) : <span className="qty-unit">{unitName(unit)}</span>}
    </div>
  );
}

export function NoActivity({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label className={`check no-activity${checked ? ' no-activity-on' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />{label}
    </label>
  );
}

export function ProductionForm({ data, onChange, items, saved, readOnly, onNewItem, onCopyPrevious, context = null, showMissing = false }: {
  data: ProductionData; onChange: (d: ProductionData) => void; items: Item[]; saved: ProductionLine[]; readOnly: boolean;
  onNewItem: (() => void) | null; onCopyPrevious: (() => void) | null;
  /** The plan of the day and what the warehouse issued to the shop floor. */
  context?: DayContext | null;
  /** After a refused submit: mark what is not filled in. */
  showMissing?: boolean;
}) {
  const [picking, setPicking] = useState<{ replace: string | null } | null>(null);
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const itemBy = new Map(items.map(i => [i.id, i]));
  const views = data.lines.map(l => viewLine(l, savedBy.get(l.id), itemBy.get(l.itemId)));
  const totals = productionTotals(data, saved, items);
  const set = (patch: Partial<ProductionData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<ProductionData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  const add = (list: Item[]) => set({ lines: [...data.lines, ...list.map(i => ({ id: newLineId(), itemId: i.id, ...boxLine(i), qty: null }))] });

  const plan = new Map((context?.plan?.lines ?? []).map(l => [l.itemId, l.dailyPieces]));
  const inReport = new Map<string, number>();
  const made = new Map<string, number>();
  data.lines.forEach((l, i) => {
    inReport.set(l.itemId, (inReport.get(l.itemId) ?? 0) + 1);
    made.set(l.itemId, (made.get(l.itemId) ?? 0) + (views[i].pieces ?? 0));
  });
  const planned = readOnly ? [] : items.filter(i => plan.has(i.id) && !inReport.has(i.id));
  const issued = context?.issued ?? null;
  const defectPct = totals.pieces && data.defectPieces !== null ? (data.defectPieces / totals.pieces) * 100 : null;

  return (
    <div className="form-stack" data-guide="report-fields">
      {data.noActivity && <p className="form-note"><Icon name="check" /><span>Отмечено, что выпуска в этот день не было. Чтобы внести выпуск, снимите отметку под фотографиями.</span></p>}

      {!data.noActivity && (
        <section className="card form-card">
          <div className="panel-head">
            <h2>Выпуск</h2>
            {context?.plan && <span className="muted small">план на день {formatCount(context.plan.dailyPieces)} шт.</span>}
          </div>
          {data.lines.length === 0 && (
            <div className="form-start">
              <p className="muted">Добавьте товары, которые выпустили за день, и впишите количество.</p>
              {!readOnly && onCopyPrevious && <button type="button" className="btn" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>}
            </div>
          )}
          <ol className="item-lines">
            {data.lines.map((line, index) => {
              const v = views[index];
              const item = itemBy.get(line.itemId);
              const target = plan.get(line.itemId);
              const inBoxes = isProductionBoxUnit(line.unit);
              // An older line keeps its own box code, so opening or editing it does not change its snapshot.
              const units = [...(inBoxes || item || v.snapshot ? [inBoxes ? line.unit : PRODUCTION_BOX_UNIT] : []), ...v.units.filter(u => !isProductionBoxUnit(u))];
              const packsMissing = inBoxes && (v.piecesPerUnit === null || v.piecesPerUnit < 1 || v.piecesPerUnit > MAX_PACKS);
              return (
                <li key={line.id}>
                  <LineHead index={index} item={item} label={v.label} readOnly={readOnly}
                    meta={[target ? `план ${formatCount(target)} шт.` : '', v.snapshot && !item ? 'позиция в архиве, данные сохранены' : ''].filter(Boolean).join(' · ')}
                    onReplace={() => setPicking({ replace: line.id })} onRemove={() => set({ lines: data.lines.filter(l => l.id !== line.id) })} />
                  <QtyRow index={index} qty={line.qty} unit={line.unit} units={units} step={line.unit === 'шт.' ? PIECE_STEP : 1} readOnly={readOnly}
                    label={inBoxes ? 'Количество коробок' : 'Количество'} unitName={u => (isProductionBoxUnit(u) ? 'коробки' : u)}
                    missing={showMissing && line.qty === null} onQty={qty => setLine(line.id, { qty })}
                    onUnit={unit => setLine(line.id, isProductionBoxUnit(unit) ? boxLine(item) : { unit, piecesPerUnit: undefined })} />
                  {inBoxes && (
                    <div className={`pack-row${showMissing && packsMissing ? ' qty-missing' : ''}`}>
                      <div><span>Пачек в одной коробке</span>
                        <small className="muted">{v.mgPerPiece !== null ? `масса одной пачки — ${formatMgAsKg(v.mgPerPiece)}` : 'массы пачки нет в справочнике: попросите руководителя указать её, чтобы считался вес'}</small>
                      </div>
                      <NumberInput label={`Пачек в одной коробке, строка ${index + 1}`} hideLabel value={v.piecesPerUnit} disabled={readOnly} placeholder="0"
                        onChange={n => setLine(line.id, { piecesPerUnit: n || null })} />
                    </div>
                  )}
                  <p className="item-result" aria-live="polite">
                    {v.pieces !== null ? (
                      <>
                        {inBoxes || (v.piecesPerUnit && v.piecesPerUnit > 1) ? <><span className="muted">{formatCount(line.qty ?? 0)} × {formatCount(v.piecesPerUnit ?? 0)} =</span> <strong>{inBoxes ? formatPackagingCount(v.pieces, 'pack') : `${formatCount(v.pieces)} шт.`}</strong> · </> : null}
                        {v.weightMg !== null ? <>≈ <strong>{formatMgAsKg(v.weightMg)}</strong></> : <span className="muted">вес неизвестен</span>}
                        {target ? <span className={(made.get(line.itemId) ?? 0) >= target ? 'num-good' : 'muted'}> · {Math.round(((made.get(line.itemId) ?? 0) / target) * 100)}% плана</span> : null}
                      </>
                    ) : <span className={showMissing ? 'diff-warn' : 'muted'}>{line.qty !== null && packsMissing ? 'Впишите, сколько пачек в одной коробке' : inBoxes ? 'Впишите количество коробок' : 'Впишите количество'}</span>}
                  </p>
                </li>
              );
            })}
          </ol>
          {planned.length > 0 && (
            <div className="planned">
              <p className="muted small">{data.lines.length ? 'Ещё по плану:' : 'По плану на этот день:'}</p>
              {planned.map(i => (
                <button key={i.id} type="button" onClick={() => add([i])}>
                  <ItemThumb item={i} size={36} /><span>{itemLabel(i)}<small className="muted"> · {formatCount(plan.get(i.id)!)} шт.</small></span><Icon name="plus" />
                </button>
              ))}
              {planned.length > 1 && <button type="button" className="planned-all" onClick={() => add(planned)}>Добавить все {planned.length}</button>}
            </div>
          )}
          {!readOnly && <button type="button" className="add-line" onClick={() => setPicking({ replace: null })}><Icon name="plus" />Добавить товар</button>}
        </section>
      )}

      {!data.noActivity && (
        <section className="card form-card">
          <h2 className="sr-only">Брак и сырьё</h2>
          <div className={`fact-row${showMissing && data.defectPieces === null ? ' qty-missing' : ''}`}>
            <div><strong>Брак, шт.</strong>
              <span className="muted small">{data.defectPieces === null ? 'если брака не было, поставьте 0' : defectPct !== null ? `${defectPct.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% от выпуска` : ' '}</span>
              {!readOnly && data.defectPieces === null && <button type="button" className="link-button small" onClick={() => set({ defectPieces: 0 })}>Брака не было</button>}
            </div>
            <NumberInput label="Брак, шт." hideLabel stepper zero value={data.defectPieces} disabled={readOnly} onChange={defectPieces => set({ defectPieces })} placeholder="0" />
          </div>
          <div className={`fact-row${showMissing && data.rawUsedG === null ? ' qty-missing' : ''}`}>
            <div><strong>Сырьё в работу, кг</strong>
              <span className="muted small">{issued ? `склад выдал ${formatGramsAsKg(issued.grams)}${issued.approved ? '' : ' (ещё не проверено)'}` : 'сколько сырья ушло за день'}</span>
              {!readOnly && issued && issued.grams > 0 && data.rawUsedG !== issued.grams && <button type="button" className="link-button small" onClick={() => set({ rawUsedG: issued.grams })}>Поставить {formatGramsAsKg(issued.grams)}</button>}
            </div>
            <NumberInput label="Сырьё в работу, кг" hideLabel stepper zero step={5000} scale={3} value={data.rawUsedG} disabled={readOnly} onChange={rawUsedG => set({ rawUsedG })} placeholder="0" />
          </div>
        </section>
      )}

      {picking && (
        <ItemPicker title={picking.replace ? 'Выберите другой товар' : 'Добавить товар'} items={items} inReport={inReport} plan={plan} replace={!!picking.replace}
          newLabel="Новый товар" onClose={() => setPicking(null)} onNew={onNewItem && (() => { setPicking(null); onNewItem(); })}
          onPick={i => {
            const line = data.lines.find(l => l.id === picking.replace);
            if (!line) { add([i]); return; }
            const same = !isProductionBoxUnit(line.unit) && i.units.some(u => u.unit === line.unit);
            setLine(line.id, { itemId: i.id, ...(same ? { unit: line.unit, piecesPerUnit: undefined } : boxLine(i)) });
            setPicking(null);
          }} />
      )}
    </div>
  );
}
