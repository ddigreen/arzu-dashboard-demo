import { useEffect, useState } from 'react';

export type Route = 'start' | 'report' | 'overview' | 'review' | 'tasks' | 'registry' | 'accounting' | 'catalog' | 'users' | 'settings';
const ROUTES: Route[] = ['start', 'report', 'overview', 'review', 'tasks', 'registry', 'accounting', 'catalog', 'users', 'settings'];

const parse = (): Route | null => {
  const name = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (ROUTES as string[]).includes(name) ? (name as Route) : null;
};

export function navigate(route: Route, params?: Record<string, string>) {
  window.location.hash = '/' + route + (params ? '?' + new URLSearchParams(params).toString() : '');
}

/** One-shot parameters after the route (`#/users?new=staff&dept=warehouse`), removed once read. */
export function takeRouteParams(): URLSearchParams {
  const [path, query] = window.location.hash.split('?');
  if (query) history.replaceState(null, '', path);
  return new URLSearchParams(query ?? '');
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
