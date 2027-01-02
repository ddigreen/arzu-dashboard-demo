import { useSyncExternalStore } from 'react';

// Light or dark. Until the person chooses, the phone's own setting decides; the choice is
// remembered on this device only.
export type Theme = 'light' | 'dark';
const KEY = 'arzu:theme';
const EVENT = 'arzu:theme';
const system = () => window.matchMedia('(prefers-color-scheme: dark)');

function chosen(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch { return null; }
}

export const currentTheme = (): Theme => chosen() ?? (system().matches ? 'dark' : 'light');

function apply() {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme;
  // The phone's own bar above the site takes the colour of the top menu.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#171a20' : '#ffffff');
  window.dispatchEvent(new Event(EVENT));
}

/** Called once at start-up, before the first render. */
export function initTheme() {
  apply();
  system().addEventListener('change', () => { if (!chosen()) apply(); });
}

/** What the person chose: a fixed theme, or "system" (follow the phone). */
export const themeChoice = (): Theme | 'system' => chosen() ?? 'system';

export function setTheme(theme: Theme | 'system') {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* private mode: applies for this visit only */ }
  apply();
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, currentTheme);
