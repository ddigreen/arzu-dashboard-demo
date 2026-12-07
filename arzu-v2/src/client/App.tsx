import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEPTS, LIVE_DEPTS, can, canReadReports, deptsWith, isAdmin, isCompanyReviewer } from '../shared/depts';
import type { Me, Pulse, SetupStatus } from '../shared/types';
import { ApiError, api, errorText } from './api';
import { Banner, BrandLogo } from './components/ui';
import { CatalogPage, SettingsPage, UsersPage } from './pages/AdminPages';
import { ReportPage } from './pages/ReportPage';
import { RegistryPage, ReviewPage } from './pages/ReviewPage';
import { StartPage, setupProgress } from './pages/StartPage';
import { TasksPage } from './pages/TasksPage';
import { WelcomePage } from './pages/WelcomePage';
import { type Route, navigate, useRoute, useWelcomeToken } from './router';
import { SessionContext, type SessionValue } from './session';
import { setTheme, useTheme } from './theme';

const PULSE_MS = 20_000;
// Charts are heavy; load them only for people who open the dashboard.
const OverviewPage = lazy(() => import('./pages/OverviewPage').then(m => ({ default: m.OverviewPage })));
const AccountingPage = lazy(() => import('./pages/AccountingPage').then(m => ({ default: m.AccountingPage })));

interface NavItem { route: Route; label: string }

const managesPeople = (me: Me) => isAdmin(me.grants) || isCompanyReviewer(me.grants);

function navFor(me: Me, setup: SetupStatus | null): NavItem[] {
  const g = me.grants;
  const items: NavItem[] = [];
  // "Первые шаги" stays in the menu until the required setup is done: first for the administrator
  // (it is their start page), right after "Обзор" for the director.
  const setupOpen = managesPeople(me) && (setup ? !setupProgress(setup).complete : isAdmin(g));
  const start: NavItem = { route: 'start', label: 'Первые шаги' };
  if (setupOpen && !can(g, 'view', 'production')) items.push(start);
  if (deptsWith(g, 'enter').some(d => LIVE_DEPTS.includes(d))) items.push({ route: 'report', label: 'Мой отчёт' });
  if (can(g, 'view', 'production') || can(g, 'view', 'finance')) items.push({ route: 'overview', label: 'Обзор' });
  if (setupOpen && can(g, 'view', 'production')) items.push(start);
  if (deptsWith(g, 'review').length) items.push({ route: 'review', label: 'Проверка' });
  if (DEPTS.some(d => canReadReports(g, d))) items.push({ route: 'tasks', label: 'Задания' });
  if (DEPTS.some(d => canReadReports(g, d))) items.push({ route: 'registry', label: 'Реестр' });
  if (can(g, 'enter', 'accounting') || can(g, 'view', 'accounting')) items.push({ route: 'accounting', label: 'Бухгалтерия' });
  items.push({ route: 'catalog', label: 'Номенклатура' });
  if (isAdmin(g) || isCompanyReviewer(g)) items.push({ route: 'users', label: 'Сотрудники' });
  if (isAdmin(g) || isCompanyReviewer(g) || can(g, 'review', 'finance')) items.push({ route: 'settings', label: 'Настройки' });
  return items;
}

function Login({ onLogin }: { onLogin: (me: Me, today: string) => void }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <form className="login-card" onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setError(null);
        try {
          const r = await api.post<{ user: Me; today: string }>('/auth/login', { login, password });
          onLogin(r.user, r.today);
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        <BrandLogo large />
        <p className="muted">Учёт производства «Та-мак»</p>
        <label className="field"><span className="field-label">Логин</span>
          <input value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" required />
        </label>
        <label className="field"><span className="field-label">Пароль</span>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <Banner tone="error">{error}</Banner>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button>
        <p className="muted small">Нет пароля или забыли его? Попросите руководителя прислать ссылку для входа.</p>
      </form>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [today, setToday] = useState('');
  const [state, setState] = useState<'checking' | 'ready' | 'offline-unknown'>('checking');
  const [pulse, setPulse] = useState<Pulse>({ queue: 0, changedAt: null });
  const [dataVersion, setDataVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [setup, setSetup] = useState<SetupStatus | null>(null);
  const lastChange = useRef<string | null>(null);
  const route = useRoute();
  const theme = useTheme();
  const welcomeToken = useWelcomeToken();
  const [welcomeUsed, setWelcomeUsed] = useState(false);

  useEffect(() => {
    api.get<{ user: Me; today: string }>('/me')
      .then(r => { setMe(r.user); setToday(r.today); localStorage.setItem('arzu:last-me', JSON.stringify(r)); setState('ready'); })
      .catch(e => {
        if (e instanceof ApiError && e.network) {
          // Offline start: reuse the last known profile so the daily form still opens.
          const cached = localStorage.getItem('arzu:last-me');
          if (cached) { const r = JSON.parse(cached); setMe(r.user); setToday(r.today); setState('ready'); return; }
          setState('offline-unknown');
          return;
        }
        setState('ready');
      });
    const onUnauthorized = () => { setMe(null); localStorage.removeItem('arzu:last-me'); };
    window.addEventListener('arzu:unauthorized', onUnauthorized);
    return () => window.removeEventListener('arzu:unauthorized', onUnauthorized);
  }, []);

  const refreshPulse = useCallback(async () => {
    try {
      const p = await api.get<Pulse>('/pulse');
      setPulse(p);
      if (lastChange.current !== null && p.changedAt !== lastChange.current) setDataVersion(v => v + 1);
      lastChange.current = p.changedAt;
    } catch { /* offline: try again later */ }
  }, []);

  useEffect(() => {
    if (!me) return;
    void refreshPulse();
    const tick = () => { if (!document.hidden) void refreshPulse(); };
    const interval = setInterval(tick, PULSE_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', tick); };
  }, [me, refreshPulse]);

  // Setup status for the director and the administrator. The pulse only follows reports, so it is
  // also re-read on every move between sections (people and items are added on other pages).
  useEffect(() => {
    if (!me || !managesPeople(me)) { setSetup(null); return; }
    let live = true;
    api.get<SetupStatus>('/setup').then(s => { if (live) setSetup(s); }, () => undefined);
    return () => { live = false; };
  }, [me, dataVersion, route]);

  const nav = useMemo(() => (me ? navFor(me, setup) : []), [me, setup]);
  const welcomeOpen = !!welcomeToken && !welcomeUsed;
  useEffect(() => {
    // Leave a one-time link alone even if someone is already signed in on this device.
    if (welcomeOpen) return;
    if (me && nav.length && (!route || !nav.some(n => n.route === route))) navigate(nav[0].route);
  }, [me, nav, route, welcomeOpen]);
  useEffect(() => { setMenuOpen(false); }, [route]);

  const session: SessionValue | null = useMemo(
    () => (me ? { me, today, dataVersion, queue: pulse.queue, refreshPulse: () => void refreshPulse(), setup } : null),
    [me, today, dataVersion, pulse.queue, refreshPulse, setup],
  );

  const signedIn = (user: Me, t: string) => { setMe(user); setToday(t); localStorage.setItem('arzu:last-me', JSON.stringify({ user, today: t })); };
  // A one-time link opens its own page, signed in or not: setting the password signs that person in.
  if (welcomeOpen) {
    return <WelcomePage token={welcomeToken} onDone={(user, t) => { signedIn(user, t); setState('ready'); setWelcomeUsed(true); }} />;
  }
  if (state === 'checking') return <div className="splash"><BrandLogo large /></div>;
  if (state === 'offline-unknown') return <main className="login"><Banner tone="warn">Нет связи с сервером. Подключитесь к интернету для первого входа.</Banner></main>;
  if (!me || !session) return <Login onLogin={signedIn} />;

  const current = route && nav.some(n => n.route === route) ? route : nav[0]?.route;

  return (
    <SessionContext.Provider value={session}>
      <div className="shell">
        <header className="topbar">
          <button type="button" className="menu-toggle" aria-expanded={menuOpen} aria-controls="main-nav" onClick={() => setMenuOpen(o => !o)}>
            <span aria-hidden="true">☰</span><span className="sr-only">Меню</span>
          </button>
          <BrandLogo />
          <nav id="main-nav" className={`nav${menuOpen ? ' nav-open' : ''}`} aria-label="Разделы">
            {nav.map(n => (
              <a key={n.route} href={`#/${n.route}`} className={n.route === current ? 'active' : ''} aria-current={n.route === current ? 'page' : undefined}>
                {n.label}
                {n.route === 'review' && pulse.queue > 0 && <span className="count" aria-label={`${pulse.queue} на проверке`}>{pulse.queue}</span>}
              </a>
            ))}
          </nav>
          <div className="user">
            <button type="button" className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
              <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
            </button>
            <span className="user-name">{me.name}</span>
            <button type="button" className="btn btn-ghost btn-small" onClick={async () => {
              try { await api.post('/auth/logout'); } catch { /* ignore */ }
              localStorage.removeItem('arzu:last-me');
              setMe(null);
            }}>Выйти</button>
          </div>
        </header>
        <main className="content">
          {current === 'start' && <StartPage />}
          {current === 'report' && <ReportPage />}
          {current === 'overview' && <Suspense fallback={<p className="muted">Загружаем графики…</p>}><OverviewPage /></Suspense>}
          {current === 'review' && <ReviewPage />}
          {current === 'tasks' && <TasksPage />}
          {current === 'registry' && <RegistryPage />}
          {current === 'accounting' && <Suspense fallback={<p className="muted">Загружаем бухгалтерию…</p>}><AccountingPage /></Suspense>}
          {current === 'catalog' && <CatalogPage />}
          {current === 'users' && <UsersPage />}
          {current === 'settings' && <SettingsPage />}
        </main>
      </div>
    </SessionContext.Provider>
  );
}
