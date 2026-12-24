// Choosing a product or a material with its photo instead of a long drop-down list. When adding,
// the list stays open so several items can be taken in a row; when replacing, one tap closes it.
import { useMemo, useState } from 'react';
import { formatCount } from '../../shared/numbers';
import type { Item } from '../../shared/types';
import { Icon } from './Icon';
import { ItemThumb } from './ItemThumb';
import { itemLabel } from './ProductionForm';
import { Empty, Modal } from './ui';

const SEARCH_FROM = 8; // a shorter list is seen at once

export function ItemPicker({ title, items, inReport, plan, replace = false, single = false, newLabel, onPick, onNew, onClose }: {
  title: string; items: Item[];
  /** How many lines of the report already use the item. */
  inReport: Map<string, number>;
  /** Planned pieces per day: planned products come first. */
  plan?: Map<string, number>;
  replace?: boolean;
  /** An item may appear in the report only once (materials). */
  single?: boolean;
  newLabel: string; onPick: (item: Item) => void;
  /** Only managers add items to the catalogue; without it the button is not shown. */
  onNew: (() => void) | null; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter(i => words.every(w => `${itemLabel(i)} ${i.sku ?? ''}`.toLowerCase().includes(w)));
    return plan?.size ? [...list.filter(i => plan.has(i.id)), ...list.filter(i => !plan.has(i.id))] : list;
  }, [items, query, plan]);
  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        {onNew && <button type="button" className="btn btn-ghost" onClick={onNew}><Icon name="plus" />{newLabel}</button>}
        <button type="button" className={replace ? 'btn' : 'btn btn-primary'} onClick={onClose}>{replace ? 'Отмена' : 'Готово'}</button>
      </>
    }>
      {items.length >= SEARCH_FROM && (
        <label className="picker-search"><Icon name="search" /><span className="sr-only">Поиск</span>
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Поиск по названию" autoComplete="off" />
        </label>
      )}
      <ul className="picker">
        {shown.map(i => {
          const n = inReport.get(i.id) ?? 0;
          const planned = plan?.get(i.id);
          return (
            <li key={i.id}>
              <button type="button" className={n ? 'picked' : ''} disabled={single && n > 0} onClick={() => onPick(i)}>
                <ItemThumb item={i} size={48} />
                <span className="picker-text"><strong>{itemLabel(i)}</strong>
                  {(planned || n > 0) && <small>{[planned ? `по плану ${formatCount(planned)} шт. в день` : '', n ? (single ? 'уже в отчёте' : `в отчёте${n > 1 ? `: ${n} строки` : ''}`) : ''].filter(Boolean).join(' · ')}</small>}
                </span>
                <span className="picker-mark" aria-hidden="true"><Icon name={n ? 'done' : replace ? 'right' : 'plus'} /></span>
              </button>
            </li>
          );
        })}
      </ul>
      {!shown.length && (
        <Empty icon="search" title={items.length ? 'Ничего не нашли' : 'Справочник пуст'}>{onNew ? (items.length ? 'Проверьте название или добавьте новую позицию.' : 'Добавьте первую позицию — она сразу появится в отчёте.')
            : 'Попросите руководителя или администратора добавить позицию в справочник.'}</Empty>
      )}
    </Modal>
  );
}
