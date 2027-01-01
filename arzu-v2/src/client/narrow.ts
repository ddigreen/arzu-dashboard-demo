import { useSyncExternalStore } from 'react';

// The same width as «phones» in the styles.
const query = window.matchMedia('(max-width: 760px)');
const subscribe = (changed: () => void) => {
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** A phone: one chart at a time, the less urgent blocks folded. */
export const useNarrow = () => useSyncExternalStore(subscribe, () => query.matches);
