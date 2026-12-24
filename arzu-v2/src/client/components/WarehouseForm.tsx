import { useState } from 'react';
import { formatDateShort } from '../../shared/dates';
import { formatGramsAsKg } from '../../shared/numbers';
import type { DayContext, Item, MaterialStock, WarehouseData, WarehouseLine } from '../../shared/types';
import { newLineId } from '../offline';
import { Icon } from './Icon';
import { ItemPicker } from './ItemPicker';
import { LineHead, NoActivity, itemLabel } from './ProductionForm';
import { NumberInput } from './ui';

const signedKg = (g: number) => (g > 0 ? '+' : g < 0 ? '−' : '') + formatGramsAsKg(Math.abs(g));

export function warehouseTotals(data: WarehouseData) {
  return {
    receivedG: data.lines.reduce((s, l) => s + (l.receivedG ?? 0), 0),
    issuedG: data.lines.reduce((s, l) => s + (l.issuedG ?? 0), 0),
  };
}

/**
 * Daily raw-material movements. The book stock is never typed in: it is the end of
 * yesterday plus today's receipts minus issues. A physical count, when entered, is
 * compared with it and the difference is shown immediately.
 */
export function WarehouseForm({ data, onChange, materials, saved, stock, stockAsOf, readOnly, onNewItem, onCopyPrevious = null, context = null, showMissing = false }: {
  data: WarehouseData; onChange: (d: WarehouseData) => void; materials: Item[]; saved: WarehouseLine[];
  stock: Map<string, MaterialStock> | null; stockAsOf: string | null; readOnly: boolean; onNewItem: (() => void) | null;
  /** Same materials as the last warehouse report, all amounts left empty. */
  onCopyPrevious?: (() => void) | null;
  /** How much raw material production says it used that day. */
  context?: DayContext | null;
  showMissing?: boolean;
}) {
  const [picking, setPicking] = useState<{ replace: string | null } | null>(null);
  const set = (patch: Partial<WarehouseData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<WarehouseData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  const inReport = new Map(data.lines.map(l => [l.itemId, 1]));
  const free = materials.filter(m => !inReport.has(m.id));
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const byId = new Map(materials.map(m => [m.id, m]));
  const add = (list: Item[]) => set({ lines: [...data.lines, ...list.map(m => ({ id: newLineId(), itemId: m.id, receivedG: null, issuedG: null, countedG: null }))] });
  const t = warehouseTotals(data);
  const used = context?.used ?? null;

  return (
    <div className="form-stack" data-guide="report-fields">
      <NoActivity checked={data.noActivity} disabled={readOnly} label="Движений сырья в этот день не было" onChange={noActivity => set({ noActivity })} />

      {!data.noActivity && (
        <section className="card form-card">
          <div className="panel-head">
            <h2>Сырьё и материалы</h2><span className="muted small">все цифры в килограммах</span>
          </div>
          {data.lines.length === 0 && (
            <div className="form-start">
              <p className="muted">Выберите материалы, по которым был приход, выдача в цех или пересчёт.</p>
              {!readOnly && (
                <div className="btn-row">
                  {onCopyPrevious && <button type="button" className="btn" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>}
                  {free.length > 1 && <button type="button" className="btn" onClick={() => add(free)}>Добавить все материалы ({free.length})</button>}
                </div>
              )}
            </div>
          )}
          <ol className="item-lines">
            {data.lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const snap = savedBy.get(line.id);
              const label = item ? itemLabel(item) : snap ? itemLabel({ name: snap.itemName, variant: snap.itemVariant }) : 'Материал недоступен';
              const before = stock?.get(line.itemId) ?? null;
              const expected = before?.stockG !== null && before?.stockG !== undefined
                ? before.stockG + (line.receivedG ?? 0) - (line.issuedG ?? 0) : null;
              const diff = expected !== null && line.countedG !== null ? line.countedG - expected : null;
              const end = line.countedG ?? expected;
              const min = item?.minStockG ?? null;
              const blank = line.receivedG === null && line.issuedG === null && line.countedG === null;
              return (
                <li key={line.id}>
                  <LineHead index={index} item={item} label={label} readOnly={readOnly} onReplace={() => setPicking({ replace: line.id })}
                    onRemove={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}
                    meta={before?.stockG !== null && before?.stockG !== undefined ? `на начало дня ${formatGramsAsKg(before.stockG)}`
                      : before?.lastKnownG != null ? `последний известный остаток ${formatGramsAsKg(before.lastKnownG)}, на конец ${formatDateShort(before.lastKnownDate!)}` : 'остаток на начало дня неизвестен'} />
                  <div className={`stock-row${showMissing && blank ? ' qty-missing' : ''}`}>
                    <NumberInput label="Приход" scale={3} suffix="кг" value={line.receivedG} disabled={readOnly} onChange={receivedG => setLine(line.id, { receivedG })} />
                    <NumberInput label="Выдано в цех" scale={3} suffix="кг" value={line.issuedG} disabled={readOnly} onChange={issuedG => setLine(line.id, { issuedG })} />
                    <NumberInput label="Остаток по факту" scale={3} suffix="кг" value={line.countedG} disabled={readOnly}
                      onChange={countedG => setLine(line.id, { countedG })} hint="только если пересчитали" />
                  </div>
                  <p className="item-result" aria-live="polite">
                    {expected !== null ? (
                      <>
                        По учёту на конец дня: <strong>{formatGramsAsKg(expected)}</strong>
                        {diff !== null && (
                          <> · <strong className={diff === 0 ? 'num-good' : 'diff-warn'}>{diff === 0 ? 'совпадает с фактом' : `расхождение ${signedKg(diff)}`}</strong></>
                        )}
                        {expected < 0 && <span className="diff-warn"> · выдано больше, чем было, — проверьте цифры</span>}
                      </>
                    ) : (
                      <span className="muted">
                        {before?.reason ? `${before.reason} ` : stockAsOf ? 'Остаток по учёту неизвестен. ' : ''}
                        {line.countedG === null ? 'Пересчитайте и укажите факт — от него начнётся учёт.' : 'Фактический остаток станет точкой отсчёта.'}
                      </span>
                    )}
                    {end !== null && min !== null && end >= 0 && end < min && <span className="num-warn"> · ниже минимума {formatGramsAsKg(min)}</span>}
                  </p>
                </li>
              );
            })}
          </ol>
          {used && data.lines.length > 0 && (
            <p className="form-note"><Icon name="factory" /><span>Цех указал сырьё в работу: <strong>{formatGramsAsKg(used.grams)}</strong>{used.approved ? '' : ' (ещё не проверено)'}.
              {' '}{t.issuedG === used.grams ? <b className="num-good">Совпадает с вашей выдачей.</b> : <>У вас выдано {formatGramsAsKg(t.issuedG)}, разница {signedKg(t.issuedG - used.grams)}.</>}</span></p>
          )}
          {!readOnly && <button type="button" className="add-line" onClick={() => setPicking({ replace: null })}><Icon name="plus" />Добавить материал</button>}
        </section>
      )}

      {picking && (
        <ItemPicker title={picking.replace ? 'Выберите другой материал' : 'Добавить материал'} items={materials} inReport={inReport} single replace={!!picking.replace}
          newLabel="Новый материал" onClose={() => setPicking(null)} onNew={onNewItem && (() => { setPicking(null); onNewItem(); })}
          onPick={m => { if (picking.replace) { setLine(picking.replace, { itemId: m.id }); setPicking(null); } else add([m]); }} />
      )}
    </div>
  );
}
