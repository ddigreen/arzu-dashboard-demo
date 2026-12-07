import type { Item } from '../../shared/types';
import { Icon } from './Icon';

/** The product photo as a small square; a neutral box when the item has none. */
export function ItemThumb({ item, size = 40 }: { item: Pick<Item, 'id' | 'photo'>; size?: number }) {
  const style = { width: size, height: size };
  return item.photo
    ? <img className="item-thumb" style={style} src={`/api/items/${item.id}/photo?v=${encodeURIComponent(item.photo)}`} alt="" loading="lazy" />
    : <span className="item-thumb item-thumb-empty" style={style} aria-hidden="true"><Icon name="box" /></span>;
}
