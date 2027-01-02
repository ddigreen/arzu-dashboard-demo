import { useEffect, useRef, useState } from 'react';

const ROUTES = [
  'profile', 'report', 'overview', 'review', 'production', 'warehouse', 'sales', 'money',
  'tasks', 'registry', 'accounting', 'catalog', 'users', 'settings',
] as const;
export type Route = (typeof ROUTES)[number];

const parse = (): Route | null => {
  const name = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (ROUTES as readonly string[]).includes(name) ? (name as Route) : null;
};

export function navigate(route: Route, replace = false) {
  if (replace) {
    history.replaceState(history.state, '', window.location.pathname + window.location.search + '#/' + route);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else window.location.hash = '/' + route;
}

/** A value after `?` inside the hash, e.g. `new` in `#/users?new=sales`. */
export function hashParam(name: string): string | null {
  const query = window.location.hash.split('?')[1];
  return query ? new URLSearchParams(query).get(name) : null;
}

/** Drops the `?…` part of the hash without a new history step, so a reload does not repeat it. */
export function clearHashParams() {
  const base = window.location.hash.split('?')[0];
  history.replaceState(history.state, '', window.location.pathname + window.location.search + base);
}

/**
 * What a link brings to its page after `?`, also when that page is already open. Taken once: the
 * address is clean afterwards, so a reload starts from the plain page.
 */
export function useLinkParams<K extends string>(route: Route, names: readonly K[], take: (found: Partial<Record<K, string>>) => void) {
  const current = useRef(take);
  current.current = take;
  const key = names.join();
  useEffect(() => {
    const read = () => {
      if (parse() !== route) return; // the next page's link is not ours
      const found: Partial<Record<K, string>> = {};
      for (const name of key.split(',') as K[]) { const value = hashParam(name); if (value) found[name] = value; }
      if (!Object.keys(found).length) return;
      clearHashParams();
      current.current(found);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [route, key]);
}

/** `#/welcome/<token>`: the one-time link a new employee gets to choose a password. */
const parseWelcome = (): string | null => /^#\/welcome\/([a-f0-9]{64})$/.exec(window.location.hash)?.[1] ?? null;

export function useWelcomeToken(): string | null {
  const [token, setToken] = useState(parseWelcome);
  useEffect(() => {
    const on = () => setToken(parseWelcome());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return token;
}

/** Hash routing: works offline from the cached app shell and with SPA fallback. */
export function useRoute(): Route | null {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
