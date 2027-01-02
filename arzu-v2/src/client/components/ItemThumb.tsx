import type { Item } from '../../shared/types';
import { Icon } from './Icon';

/** The product photo as a square: `size` px, or the full width of its card (`fill`); a neutral box without a photo. */
export function ItemThumb({ item, size = 40, fill = false }: { item: Pick<Item, 'id' | 'photo'>; size?: number; fill?: boolean }) {
  const style = fill ? undefined : { width: size, height: size };
  const cls = `item-thumb${fill ? ' item-thumb-fill' : ''}`;
  return item.photo
    ? <img className={cls} style={style} src={`/api/items/${item.id}/photo?v=${encodeURIComponent(item.photo)}`} alt="" loading="lazy" />
    : <span className={`${cls} item-thumb-empty`} style={style} aria-hidden="true"><Icon name="box" /></span>;
}
