// After a site update an open tab still knows the old file names: if a page part fails to load,
// reload once to get the new version (not more often than once a minute, so it cannot loop).
export function reloadOnce<T>(load: () => Promise<T>): Promise<T> {
  return load().catch(error => {
    const last = Number(sessionStorage.getItem('arzu:reloaded-at') ?? 0);
    if (Date.now() - last > 60_000) {
      sessionStorage.setItem('arzu:reloaded-at', String(Date.now()));
      window.location.reload();
    }
    throw error;
  });
}
