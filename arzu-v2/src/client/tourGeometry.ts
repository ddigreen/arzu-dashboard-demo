import type { Me } from '../shared/types';

export interface GuideRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Viewport {
  width: number;
  height: number;
}

type Placement = 'left' | 'right' | 'top' | 'bottom' | 'sheet' | 'center';

interface GuidePosition {
  left: number;
  top: number;
  placement: Placement;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** Only the visible part is cut out of the backdrop, including partially scrolled targets. */
export function spotlightRect(rect: GuideRect, viewport: Viewport, padding = 6): GuideRect {
  const width = Math.max(0, viewport.width);
  const height = Math.max(0, viewport.height);
  const inset = Math.max(0, padding);
  const left = clamp(rect.left - inset, 0, width);
  const top = clamp(rect.top - inset, 0, height);
  const right = clamp(rect.left + Math.max(0, rect.width) + inset, left, width);
  const bottom = clamp(rect.top + Math.max(0, rect.height) + inset, top, height);
  return { left, top, width: right - left, height: bottom - top };
}

/** Place the explanation beside its target where possible; phones use a bottom sheet, or the space above a target at the bottom. */
export function positionGuide(rect: GuideRect | null, card: Viewport, viewport: Viewport): GuidePosition {
  const margin = viewport.width <= 700 ? 12 : 16;
  // The card also has CSS max-width/max-height. These limits keep its origin usable while measuring.
  const width = Math.max(0, Math.min(card.width, viewport.width - margin * 2));
  const height = Math.max(0, Math.min(card.height, viewport.height - margin * 2));
  const leftEdge = Math.min(margin, Math.max(0, (viewport.width - width) / 2));
  const topEdge = Math.min(margin, Math.max(0, (viewport.height - height) / 2));
  const fitLeft = (left: number) => clamp(left, leftEdge, viewport.width - width - leftEdge);
  const fitTop = (top: number) => clamp(top, topEdge, viewport.height - height - topEdge);

  if (!rect) {
    return { left: fitLeft((viewport.width - width) / 2), top: fitTop((viewport.height - height) / 2), placement: 'center' };
  }
  if (viewport.width <= 700) {
    const above = rect.top - height - margin;
    const covered = rect.top + rect.height > viewport.height - height - margin;
    if (covered && above >= topEdge) {
      return { left: fitLeft((viewport.width - width) / 2), top: above, placement: 'top' };
    }
    return { left: fitLeft((viewport.width - width) / 2), top: fitTop(viewport.height - height - margin), placement: 'sheet' };
  }

  const gap = 16;
  const centerLeft = fitLeft(rect.left + (rect.width - width) / 2);
  const centerTop = fitTop(rect.top + (rect.height - height) / 2);
  const candidates: GuidePosition[] = [
    { left: rect.left + rect.width + gap, top: centerTop, placement: 'right' },
    { left: rect.left - width - gap, top: centerTop, placement: 'left' },
    { left: centerLeft, top: rect.top + rect.height + gap, placement: 'bottom' },
    { left: centerLeft, top: rect.top - height - gap, placement: 'top' },
  ];
  const fits = (position: GuidePosition) => position.left >= leftEdge && position.top >= topEdge
    && position.left + width <= viewport.width - leftEdge && position.top + height <= viewport.height - topEdge;
  const fitting = candidates.find(fits);
  if (fitting) return fitting;

  // Large sections may leave no free side. Keep controls visible and cover as little of the target as possible.
  const overlap = (position: GuidePosition) => Math.max(0, Math.min(position.left + width, rect.left + rect.width) - Math.max(position.left, rect.left))
    * Math.max(0, Math.min(position.top + height, rect.top + rect.height) - Math.max(position.top, rect.top));
  const bounded = candidates.map(position => ({ ...position, left: fitLeft(position.left), top: fitTop(position.top) }));
  return bounded.reduce((best, position) => overlap(position) < overlap(best) ? position : best);
}

/** A changed role gets its own introduction; grant ordering from the API does not matter. */
export function guideStorageKey(me: Pick<Me, 'id' | 'grants'>): string {
  const grants = [...new Set(me.grants.map(grant => `${grant.permission}.${grant.dept}`))].sort().join(',');
  return `arzu:guide:1:${encodeURIComponent(me.id)}:${grants}`;
}

export const GUIDE_SEEN_KEY = 'arzu:guide:seen';

/** Keep the preference for this browser even when another account signs in. */
export function hasSeenGuide(storage: Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>): boolean {
  try {
    if (storage.getItem(GUIDE_SEEN_KEY) === '1') return true;
    for (let i = 0; i < storage.length; i++) {
      const oldKey = storage.key(i);
      if (oldKey?.startsWith('arzu:guide:1:') && storage.getItem(oldKey) === '1') {
        try { storage.setItem(GUIDE_SEEN_KEY, '1'); } catch { /* Existing preference is still readable. */ }
        return true;
      }
    }
    return false;
  } catch { return false; }
}

export function rememberGuide(storage: Pick<Storage, 'setItem'>): void {
  try { storage.setItem(GUIDE_SEEN_KEY, '1'); } catch { /* The guide remains available if browser storage is disabled. */ }
}
