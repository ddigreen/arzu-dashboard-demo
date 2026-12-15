import { useId } from 'react';
import { formatDateShort } from '../../shared/dates';
import { formatGramsAsKg } from '../../shared/numbers';
import type { Item, MaterialStock, WarehouseData, WarehouseLine } from '../../shared/types';
import { newLineId } from '../offline';
import { itemLabel } from './ProductionForm';
import { Icon } from './Icon';
import { Field, NumberInput } from './ui';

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
export function WarehouseForm({ data, onChange, materials, saved, stock, stockAsOf, readOnly, onNewItem, onCopyPrevious = null }: {
  data: WarehouseData; onChange: (d: WarehouseData) => void; materials: Item[]; saved: WarehouseLine[];
  stock: Map<string, MaterialStock> | null; stockAsOf: string | null; readOnly: boolean; onNewItem: (() => void) | null;
  /** Same materials as the last warehouse report, all amounts left empty. */
  onCopyPrevious?: (() => void) | null;
}) {
  const noteId = useId();
  const set = (patch: Partial<WarehouseData>) => onChange({ ...data, ...patch });
  const setLine = (id: string, patch: Partial<WarehouseData['lines'][number]>) =>
    set({ lines: data.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) });
  const used = new Set(data.lines.map(l => l.itemId));
  const free = materials.filter(m => !used.has(m.id));
  const savedBy = new Map(saved.map(l => [l.id, l]));
  const byId = new Map(materials.map(m => [m.id, m]));
  const blank = (itemId: string) => ({ id: newLineId(), itemId, receivedG: null, issuedG: null, countedG: null });
  const t = warehouseTotals(data);

  return (
    <div className="form-stack" data-guide="report-fields">
      <label className="check check-large">
        <input type="checkbox" checked={data.noActivity} disabled={readOnly} onChange={e => set({ noActivity: e.target.checked })} />
        Движений сырья сегодня не было
      </label>

      {!data.noActivity && (
        <section className="card">
          <div className="card-head">
            <h3>Сырьё и материалы, кг</h3>
            <div className="btn-row">
              {!readOnly && onCopyPrevious && data.lines.length === 0 && (
                <button type="button" className="btn btn-small" onClick={onCopyPrevious}><Icon name="copy" />Как в прошлый раз</button>
              )}
              {!readOnly && free.length > 0 && (
                <button type="button" className="btn btn-small" onClick={() => set({ lines: [...data.lines, ...free.map(m => blank(m.id))] })}>
                  Добавить все материалы
                </button>
              )}
            </div>
          </div>
          {data.lines.length === 0 && <p className="muted">Укажите приход, выдачу в производство и, если пересчитывали, фактический остаток.</p>}
          <ol className="lines">
            {data.lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const snap = savedBy.get(line.id);
              const label = item ? itemLabel(item) : snap ? itemLabel({ name: snap.itemName, variant: snap.itemVariant }) : 'Материал недоступен';
              const before = stock?.get(line.itemId) ?? null;
              const expected = before?.stockG !== null && before?.stockG !== undefined
                ? before.stockG + (line.receivedG ?? 0) - (line.issuedG ?? 0) : null;
              const diff = expected !== null && line.countedG !== null ? line.countedG - expected : null;
              return (
                <li className="line" key={line.id}>
                  <div className="line-head">
                    <span className="line-no">{index + 1}</span>
                    <select aria-label={`Материал, строка ${index + 1}`} value={line.itemId} disabled={readOnly}
                      onChange={e => setLine(line.id, { itemId: e.target.value })}>
                      {!item && <option value={line.itemId}>{label}</option>}
                      {materials.filter(m => m.id === line.itemId || !used.has(m.id)).map(m => <option key={m.id} value={m.id}>{itemLabel(m)}</option>)}
                    </select>
                    {!readOnly && (
                      <button type="button" className="btn btn-ghost btn-small" aria-label={`Удалить строку ${index + 1}`}
                        onClick={() => set({ lines: data.lines.filter(l => l.id !== line.id) })}>Удалить</button>
                    )}
                  </div>
                  <div className="line-body line-body-3">
                    <NumberInput label="Приход" scale={3} suffix="кг" value={line.receivedG} disabled={readOnly} onChange={receivedG => setLine(line.id, { receivedG })} />
                    <NumberInput label="Выдано в цех" scale={3} suffix="кг" value={line.issuedG} disabled={readOnly} onChange={issuedG => setLine(line.id, { issuedG })} />
                    <NumberInput label="Остаток по факту" scale={3} suffix="кг" value={line.countedG} disabled={readOnly}
                      onChange={countedG => setLine(line.id, { countedG })} hint="Если пересчитали" />
                  </div>
                  <p className="line-result" aria-live="polite">
                    {expected !== null ? (
                      <>
                        Расчётный остаток: <strong>{formatGramsAsKg(expected)}</strong>
                        <span className="muted"> (на конец {formatDateShort(stockAsOf!)}: {formatGramsAsKg(before!.stockG!)})</span>
                        {diff !== null && (
                          <> · <strong className={diff === 0 ? '' : 'diff-warn'}>{diff === 0 ? 'совпадает с фактом' : `расхождение ${signedKg(diff)}`}</strong></>
                        )}
                        {expected < 0 && <span className="diff-warn"> · выдано больше, чем было — проверьте цифры</span>}
                      </>
                    ) : (
                      <span className="muted">
                        Расчётный остаток неизвестен{before?.reason ? `: ${before.reason.toLowerCase()}` : ''}
                        {line.countedG === null ? ' Пересчитайте и укажите факт — от него начнётся учёт.' : ' Фактический остаток станет точкой отсчёта.'}
                      </span>
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="line-actions">
              <button type="button" className="btn" disabled={!free.length} onClick={() => set({ lines: [...data.lines, blank(free[0].id)] })}>+ Материал</button>
              {onNewItem && <button type="button" className="btn btn-ghost" onClick={onNewItem}>Новый материал в справочник</button>}
            </div>
          )}
          {!materials.length && <p className="muted small">{onNewItem ? 'Справочник материалов пуст. Добавьте первый материал.' : 'Справочник материалов пуст. Попросите руководителя или администратора добавить материал.'}</p>}
        </section>
      )}

      <Field label="Комментарий" htmlFor={noteId}>
        <textarea id={noteId} rows={2} value={data.note ?? ''} disabled={readOnly} maxLength={2000}
          onChange={e => set({ note: e.target.value || null })} />
      </Field>

      {!data.noActivity && data.lines.length > 0 && (
        <div className="summary">
          <div><span className="muted">Приход за день</span><strong>{formatGramsAsKg(t.receivedG)}</strong></div>
          <div><span className="muted">Выдано в производство</span><strong>{formatGramsAsKg(t.issuedG)}</strong></div>
        </div>
      )}
    </div>
  );
}
