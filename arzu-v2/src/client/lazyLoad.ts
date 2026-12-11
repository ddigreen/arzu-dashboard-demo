// Recovery after a site update. For a few seconds after a deploy some files of the new version are
// not yet on every Cloudflare server, and an open tab still knows the old file names. When a page
// part fails to load: wait a moment and load the page again with fresh files. Tries are counted per
// tab (shared with the start-up check public/boot.js), so it can never loop: after 4 tries in
// 3 minutes (2, 4, 8 and 15 seconds apart) the page shows «Обновить» instead of reloading by itself.
const KEY = 'arzu:recover';
const WINDOW_MS = 3 * 60_000;
const DELAYS_S = [2, 4, 8, 15];

function recentTries(): number[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((t): t is number => typeof t === 'number' && Date.now() - t < WINDOW_MS) : [];
  } catch {
    return [];
  }
}

/**
 * Reload with fresh files: the saved copies of the app's files are dropped first (drafts are kept:
 * they live in IndexedDB). `full` also removes the offline helper; it registers itself again on load.
 */
export async function freshReload(full = false) {
  try {
    if ('caches' in window) for (const name of await caches.keys()) await caches.delete(name);
    const reg = await navigator.serviceWorker?.getRegistration();
    if (full) await reg?.unregister();
    else await reg?.update();
  } catch { /* reload anyway */ }
  window.location.reload();
}

/** For `lazy()`: if the part does not load, retry by reloading the page; after 4 tries the error boundary shows «Обновить». */
export function reloadOnce<T>(load: () => Promise<T>): Promise<T> {
  return load().catch(async error => {
    const tries = recentTries();
    if (tries.length >= DELAYS_S.length) throw error;
    tries.push(Date.now());
    try { sessionStorage.setItem(KEY, JSON.stringify(tries)); } catch { /* private mode */ }
    await new Promise(resolve => setTimeout(resolve, 1000 * DELAYS_S[tries.length - 1]));
    await freshReload();
    return new Promise<T>(() => { /* the page is reloading */ });
  });
}
