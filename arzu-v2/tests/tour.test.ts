import { describe, expect, it } from 'vitest';
import type { Grant } from '../src/shared/depts';
import { GUIDE_SEEN_KEY, guideStorageKey, hasSeenGuide, positionGuide, rememberGuide, spotlightRect } from '../src/client/tourGeometry';

describe('guided tour geometry', () => {
  it('pads a target and clips each edge to the visible viewport', () => {
    expect(spotlightRect({ left: -20, top: 30, width: 300, height: 900 }, { width: 390, height: 844 }))
      .toEqual({ left: 0, top: 24, width: 286, height: 820 });
    expect(spotlightRect({ left: 380, top: -20, width: 70, height: 100 }, { width: 390, height: 844 }))
      .toEqual({ left: 374, top: 0, width: 16, height: 86 });
  });

  it('never produces negative spotlight dimensions for targets beyond the viewport', () => {
    expect(spotlightRect({ left: 900, top: 900, width: 40, height: 40 }, { width: 390, height: 844 }))
      .toEqual({ left: 390, top: 844, width: 0, height: 0 });
    expect(spotlightRect({ left: -900, top: -900, width: 40, height: 40 }, { width: 390, height: 844 }))
      .toEqual({ left: 0, top: 0, width: 0, height: 0 });
    expect(spotlightRect({ left: 1, top: 1, width: -10, height: -10 }, { width: 0, height: 0 }))
      .toEqual({ left: 0, top: 0, width: 0, height: 0 });
  });

  it('uses the free side of desktop targets and keeps a card clear of the viewport edges', () => {
    const viewport = { width: 1280, height: 800 };
    const card = { width: 380, height: 280 };
    expect(positionGuide({ left: 40, top: 80, width: 220, height: 40 }, card, viewport))
      .toEqual({ left: 276, top: 16, placement: 'right' });
    expect(positionGuide({ left: 1050, top: 350, width: 150, height: 80 }, card, viewport))
      .toEqual({ left: 654, top: 250, placement: 'left' });
    expect(positionGuide({ left: 500, top: 30, width: 240, height: 40 }, card, { width: 1024, height: 800 }).placement)
      .toBe('left');
  });

  it('places explanations below a wide top target and above a wide bottom target', () => {
    const viewport = { width: 1024, height: 800 };
    const card = { width: 380, height: 250 };
    expect(positionGuide({ left: 16, top: 40, width: 992, height: 60 }, card, viewport))
      .toEqual({ left: 322, top: 116, placement: 'bottom' });
    expect(positionGuide({ left: 16, top: 690, width: 992, height: 60 }, card, viewport))
      .toEqual({ left: 322, top: 424, placement: 'top' });
  });

  it('uses a bounded bottom sheet on a phone, including a short landscape screen', () => {
    expect(positionGuide({ left: 20, top: 100, width: 350, height: 100 }, { width: 366, height: 280 }, { width: 390, height: 844 }))
      .toEqual({ left: 12, top: 552, placement: 'sheet' });
    expect(positionGuide({ left: 0, top: 0, width: 640, height: 200 }, { width: 700, height: 800 }, { width: 640, height: 360 }))
      .toEqual({ left: 12, top: 12, placement: 'sheet' });
  });

  it('moves the sheet above a target at the bottom of a phone, such as the menu or the submit button', () => {
    const phone = { width: 390, height: 844 };
    expect(positionGuide({ left: 0, top: 780, width: 390, height: 64 }, { width: 366, height: 280 }, phone))
      .toEqual({ left: 12, top: 488, placement: 'top' });
    // A tall section keeps the sheet at the bottom: there is no room above it.
    expect(positionGuide({ left: 0, top: 90, width: 390, height: 754 }, { width: 366, height: 280 }, phone).placement).toBe('sheet');
  });

  it('centers a targetless card and keeps controls visible when a large section fills the screen', () => {
    expect(positionGuide(null, { width: 380, height: 280 }, { width: 1280, height: 800 }))
      .toEqual({ left: 450, top: 260, placement: 'center' });
    const position = positionGuide({ left: 0, top: 0, width: 1280, height: 800 }, { width: 380, height: 280 }, { width: 1280, height: 800 });
    expect(position.left).toBeGreaterThanOrEqual(16);
    expect(position.top).toBeGreaterThanOrEqual(16);
    expect(position.left + 380).toBeLessThanOrEqual(1264);
    expect(position.top + 280).toBeLessThanOrEqual(784);
  });
});

describe('guided tour first-visit preference', () => {
  const grants: Grant[] = [{ permission: 'enter', dept: 'production' }, { permission: 'review', dept: 'finance' }];

  it('is stable across reordered grants and isolated between users and changed access', () => {
    const key = guideStorageKey({ id: 'worker:one', grants });
    expect(guideStorageKey({ id: 'worker:one', grants: [...grants].reverse() })).toBe(key);
    expect(guideStorageKey({ id: 'worker:one', grants: [...grants, grants[0]] })).toBe(key);
    expect(guideStorageKey({ id: 'worker:two', grants })).not.toBe(key);
    expect(guideStorageKey({ id: 'worker:one', grants: [grants[0]] })).not.toBe(key);
  });

  it('remembers a seen guide for the browser and migrates existing preferences', () => {
    const entries = new Map<string, string>();
    const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); },
      key: (index: number) => [...entries.keys()][index] ?? null, get length() { return entries.size; } };
    expect(hasSeenGuide(storage)).toBe(false);
    rememberGuide(storage);
    expect(hasSeenGuide(storage)).toBe(true);
    entries.clear();
    entries.set('arzu:guide:1:worker:enter.production', '1');
    expect(hasSeenGuide(storage)).toBe(true);
    expect(entries.get(GUIDE_SEEN_KEY)).toBe('1');
  });

  it('does not break the interface when storage is denied', () => {
    const storage = {
      getItem: () => { throw new Error('Storage denied'); },
      setItem: () => { throw new Error('Storage denied'); },
      key: () => null,
      length: 0,
    };
    expect(hasSeenGuide(storage)).toBe(false);
    expect(() => rememberGuide(storage)).not.toThrow();
  });
});
