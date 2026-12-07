import { useState } from 'react';
import { INPUT_UNITS, formatMgAsKg, piecesFor, weightMgFor } from '../../shared/numbers';
import type { Item } from '../../shared/types';
import { api, errorText } from '../api';
import { shrinkImage } from '../images';
import { Icon } from './Icon';
import { ItemThumb } from './ItemThumb';
import { Banner, Field, Modal, NumberInput, Segmented } from './ui';

interface UnitRow { unit: string; piecesPerUnit: number | null }

/** Create or edit a catalog item: name, variant, weight of one piece, packaging units. */
export function ItemDialog({ item, kind, canChooseKind, canArchive, onClose, onSaved, onPhotoChanged }: {
  item: Item | null; kind: 'finished' | 'material'; canChooseKind: boolean; canArchive: boolean;
  onClose: () => void; onSaved: (item: Item) => void;
  /** The photo is saved at once, apart from the other fields. */
  onPhotoChanged?: () => void;
}) {
  const [itemKind, setItemKind] = useState<'finished' | 'material'>(item?.kind ?? kind);
  const [name, setName] = useState(item?.name ?? '');
  const [variant, setVariant] = useState(item?.variant ?? '');
  const [sku, setSku] = useState(item?.sku ?? '');
  const [weightUnit, setWeightUnit] = useState<'g' | 'kg'>('g');
  const [mg, setMg] = useState<number | null>(item?.mgPerPiece ?? null);
  const [units, setUnits] = useState<UnitRow[]>(
    item ? item.units.filter(u => u.unit !== 'шт.').map(u => ({ ...u })) : [{ unit: 'кор.', piecesPerUnit: null }],
  );
  const [minStock, setMinStock] = useState<number | null>(item?.minStockG ?? null);
  const [status, setStatus] = useState(item?.status ?? 'active');
  const material = itemKind === 'material';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const example = units.find(u => u.piecesPerUnit);
  const exampleText = example?.piecesPerUnit
    ? (() => {
      const pieces = piecesFor(5, example.piecesPerUnit);
      const w = weightMgFor(pieces, mg);
      return `Пример: 5 ${example.unit} = ${pieces} шт.${w !== null ? ` = ${formatMgAsKg(w)}` : ' (вес неизвестен)'}`;
    })()
    : null;

  async function save() {
    setError(null);
    if (!name.trim()) { setError('Укажите название.'); return; }
    if (!material && units.some(u => !u.piecesPerUnit)) { setError('Укажите, сколько штук в каждой единице упаковки.'); return; }
    // Raw materials are counted in kg: no packaging, no weight per piece.
    const payload = {
      kind: itemKind, name: name.trim(), variant: variant.trim() || null, sku: sku.trim() || null,
      mgPerPiece: material ? null : mg,
      units: material ? [] : units.map(u => ({ unit: u.unit, piecesPerUnit: u.piecesPerUnit })),
      minStockG: material ? minStock : null,
    };
    setBusy(true);
    try {
      const saved = item
        ? await api.put<Item>(`/items/${item.id}`, { ...payload, baseVersion: item.version, status })
        : await api.post<Item>('/items', payload);
      onSaved(saved);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  const free = INPUT_UNITS.filter(u => u !== 'шт.' && !units.some(r => r.unit === u));

  return (
    <Modal title={item ? 'Позиция справочника' : material ? 'Новый материал' : 'Новая позиция'} onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
      </>
    }>
      {canChooseKind && !item && (
        <Segmented label="Группа" value={itemKind} onChange={setItemKind}
          options={[{ value: 'finished', label: 'Готовая продукция' }, { value: 'material', label: 'Сырьё и материалы' }]} />
      )}
      <Field label="Название" htmlFor="item-name">
        <input id="item-name" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder={material ? 'Мука пшеничная' : 'Печенье овсяное'} />
      </Field>
      <div className="row-2">
        <Field label={material ? 'Сорт / вариант' : 'Фасовка / вариант'} htmlFor="item-variant" hint={material ? 'Например, высший сорт' : 'Например, 300 г'}>
          <input id="item-variant" value={variant} onChange={e => setVariant(e.target.value)} maxLength={40} />
        </Field>
        <Field label="Артикул" htmlFor="item-sku" hint="Необязательно">
          <input id="item-sku" value={sku} onChange={e => setSku(e.target.value)} maxLength={40} />
        </Field>
      </div>
      {material ? (
        <NumberInput label="Минимальный запас" scale={3} suffix="кг" value={minStock} onChange={setMinStock}
          hint="Ниже этого остатка руководитель увидит предупреждение. Пусто — без порога." />
      ) : (<>
      <div className="row-2 align-end">
        <NumberInput label={`Масса одной штуки, ${weightUnit === 'g' ? 'г' : 'кг'}`} scale={weightUnit === 'g' ? 3 : 6}
          // Stored in mg: grams use 3 decimals, kilograms 6, so switching units keeps the same mass.
          value={mg}
          onChange={setMg}
          hint="Пусто — масса неизвестна, вес не будет считаться"
          key={weightUnit} />
        <Segmented label="Единица массы" value={weightUnit} onChange={setWeightUnit}
          options={[{ value: 'g', label: 'г' }, { value: 'kg', label: 'кг' }]} />
      </div>
      <fieldset className="units">
        <legend>Как оператор вводит количество</legend>
        <p className="muted small">«шт.» доступна всегда. Добавьте упаковки, в которых считают на производстве.</p>
        {units.map((u, i) => (
          <div className="unit-row" key={u.unit}>
            <span className="unit-name">1 {u.unit} =</span>
            <NumberInput label={`Штук в «${u.unit}»`} value={u.piecesPerUnit}
              onChange={v => setUnits(list => list.map((r, j) => (j === i ? { ...r, piecesPerUnit: v } : r)))} />
            <button type="button" className="btn btn-ghost" onClick={() => setUnits(list => list.filter((_, j) => j !== i))}
              aria-label={`Убрать единицу ${u.unit}`}>Убрать</button>
          </div>
        ))}
        {free.length > 0 && (
          <div className="unit-add">
            {free.map(u => (
              <button key={u} type="button" className="btn btn-small" onClick={() => setUnits(list => [...list, { unit: u, piecesPerUnit: null }])}>+ {u}</button>
            ))}
          </div>
        )}
        {exampleText && <p className="example">{exampleText}</p>}
      </fieldset>
      </>)}
      {item && canArchive && <ItemPhoto item={item} onChanged={onPhotoChanged} />}
      {item && canArchive && (
        <label className="check">
          <input type="checkbox" checked={status === 'archived'} onChange={e => setStatus(e.target.checked ? 'archived' : 'active')} />
          В архиве — не предлагать в новых отчётах
        </label>
      )}
      {item && <p className="muted small">Изменения не пересчитывают уже внесённые строки: в них сохранены прежние название{material ? '' : ', упаковка и масса'}.</p>}
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

/** Product photo of an existing item: uploaded right away, resized on the phone to 600 px. */
function ItemPhoto({ item, onChanged }: { item: Item; onChanged?: () => void }) {
  const [photo, setPhoto] = useState(item.photo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = { id: item.id, photo };
  return (
    <div className="item-photo">
      <ItemThumb item={shown} size={88} />
      <div className="item-photo-side">
        <span className="field-label">Фото упаковки</span>
        <div className="btn-row">
          <label className={`btn btn-small${busy ? ' btn-disabled' : ''}`}>
            <Icon name="upload" />{busy ? 'Загружаем…' : photo ? 'Сменить фото' : 'Загрузить фото'}
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={async e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setBusy(true); setError(null);
              try {
                const saved = await api.upload<Item>(`/items/${item.id}/photo`, await shrinkImage(file, 600, { quality: 0.82 }));
                setPhoto(saved.photo); onChanged?.();
              } catch (err) { setError(errorText(err)); }
              setBusy(false);
            }} />
          </label>
          {photo && (
            <button type="button" className="btn btn-small btn-ghost" disabled={busy} onClick={async () => {
              setBusy(true); setError(null);
              try { const saved = await api.del<Item>(`/items/${item.id}/photo`); setPhoto(saved.photo); onChanged?.(); } catch (err) { setError(errorText(err)); }
              setBusy(false);
            }}>Убрать</button>
          )}
        </div>
        {error && <Banner tone="error">{error}</Banner>}
      </div>
    </div>
  );
}
