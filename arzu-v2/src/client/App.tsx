import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Me, Pulse } from '../shared/types';
import { ApiError, api, errorText } from './api';
import { Icon } from './components/Icon';
import { GuidedTour } from './components/GuidedTour';
import { BottomTabs, TopBar, navFor } from './components/Nav';
import { Reminders } from './components/Reminders';
import { SearchDialog } from './components/SearchDialog';
import { Banner, Skeleton } from './components/ui';
import { reloadOnce } from './lazyLoad';
import { LoadErrorBoundary } from './components/LoadError';
import { CatalogPage, SettingsPage, UsersPage } from './pages/AdminPages';
import { ProfilePage } from './pages/ProfilePage';
import { ReportPage } from './pages/ReportPage';
import { RegistryPage, ReviewPage } from './pages/ReviewPage';
import { TasksPage } from './pages/TasksPage';
import { WelcomePage } from './pages/WelcomePage';
import { type Route, navigate, useRoute, useWelcomeToken } from './router';
import { SessionContext, type SessionValue } from './session';
import { setTheme, useTheme } from './theme';
import { guideStorageKey } from './tourGeometry';

const PULSE_MS = 20_000;
const NO_REMINDERS: Pulse['reminders'] = [];
// Charts are heavy; load them only for people who open the dashboard.
const OverviewPage = lazy(() => reloadOnce(() => import('./pages/OverviewPage')).then(m => ({ default: m.OverviewPage })));
const DeptPage = lazy(() => reloadOnce(() => import('./pages/DeptPage')).then(m => ({ default: m.DeptPage })));
const AccountingPage = lazy(() => reloadOnce(() => import('./pages/AccountingPage')).then(m => ({ default: m.AccountingPage })));

function Login({ onLogin }: { onLogin: (me: Me, today: string) => void }) {
  const [mode, setMode] = useState<'login' | 'forgot' | 'asked'>('login');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const switchTo = (m: typeof mode) => { setMode(m); setError(null); setBusy(false); };
  return (
    <main className="login">
      <form className="login-card" onSubmit={async e => {
        e.preventDefault();
        setBusy(true); setError(null);
        try {
          if (mode === 'forgot') {
            await api.post('/auth/forgot', { login });
            switchTo('asked');
            return;
          }
          const r = await api.post<{ user: Me; today: string }>('/auth/login', { login, password });
          onLogin(r.user, r.today);
        } catch (err) { setError(errorText(err)); setBusy(false); }
      }}>
        <p className="wordmark wordmark-large">ARZU</p>
        <p className="muted">{mode === 'login' ? 'Учёт производства «Та-мак»' : 'Восстановление пароля'}</p>
        {mode === 'asked' ? (
          <>
            <Banner tone="ok">Просьба отправлена. Руководитель увидит её в разделе «Сотрудники» и пришлёт вам ссылку — по ней вы зададите новый пароль.</Banner>
            <button type="button" className="btn btn-wide" onClick={() => switchTo('login')}>Вернуться ко входу</button>
          </>
        ) : (
          <>
            <label className="field"><span className="field-label">Логин</span>
              <input value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" required />
            </label>
            {mode === 'login' ? (
              <label className="field"><span className="field-label">Пароль</span>
                <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
              </label>
            ) : (
              <p className="muted small login-note">Введите свой логин. Руководитель получит просьбу и пришлёт ссылку, по которой вы придумаете новый пароль.</p>
            )}
            {error && <Banner tone="error">{error}</Banner>}
            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>
              {mode === 'login' ? (busy ? 'Входим…' : 'Войти') : (busy ? 'Отправляем…' : 'Попросить новый пароль')}
            </button>
            <button type="button" className="btn btn-ghost btn-wide" onClick={() => switchTo(mode === 'login' ? 'forgot' : 'login')}>
              {mode === 'login' ? 'Забыли пароль?' : 'Вспомнил — войти'}
            </button>
          </>
        )}
      </form>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [today, setToday] = useState('');
  const [state, setState] = useState<'checking' | 'ready' | 'offline-unknown'>('checking');
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [guideRequest, setGuideRequest] = useState(0);
  const [guideNotice, setGuideNotice] = useState<string | null>(null);
  const guideNavigate = useCallback((next: Route) => navigate(next, true), []);
  const [searching, setSearching] = useState(false);
  const closeSearch = useCallback(() => setSearching(false), []);
  const lastChange = useRef<string | null>(null);
  const route = useRoute();
  const theme = useTheme();
  const welcomeToken = useWelcomeToken();
  const [welcomeUsed, setWelcomeUsed] = useState(false);

  // Nothing of one person's session is shown to the next one.
  const reset = useCallback(() => { setPulse(null); lastChange.current = null; setGuideRequest(0); setGuideNotice(null); setSearching(false); }, []);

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
    const onUnauthorized = () => { reset(); setMe(null); localStorage.removeItem('arzu:last-me'); };
    window.addEventListener('arzu:unauthorized', onUnauthorized);
    return () => window.removeEventListener('arzu:unauthorized', onUnauthorized);
  }, []);

  const refreshPulse = useCallback(async () => {
    try {
      const p = await api.get<Pulse>('/pulse');
      setPulse(p);
      if (p.today) setToday(p.today);
      if (lastChange.current !== null && p.changedAt !== lastChange.current) setDataVersion(v => v + 1);
      lastChange.current = p.changedAt;
    } catch { setPulse(null); /* offline: a reminder may be stale, try again later */ }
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

  const nav = useMemo(() => (me ? navFor(me) : []), [me]);
  const welcomeOpen = !!welcomeToken && !welcomeUsed;
  useEffect(() => {
    // Leave a one-time link alone even if someone is already signed in on this device.
    if (welcomeOpen) return;
    if (me && nav.length && route !== 'profile' && (!route || !nav.some(n => n.route === route))) navigate(nav[0].route);
  }, [me, nav, route, welcomeOpen]);
  // Ctrl+K or ⌘K opens the search, unless another window is already open.
  useEffect(() => {
    if (!me) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyK') return; // by the key's place: the Russian layout has «л» there
      e.preventDefault();
      if (!document.querySelector('.modal, .review-panel, .guide-layer')) setSearching(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [me]);
  // A new section starts from its top, like a new page.
  useEffect(() => { window.scrollTo(0, 0); }, [route]);

  const session: SessionValue | null = useMemo(
    () => (me ? {
      me, today, dataVersion, queue: pulse?.queue ?? 0, requests: pulse?.requests ?? 0, reminders: pulse?.reminders ?? NO_REMINDERS, refreshPulse: () => void refreshPulse(),
      updateMe: (patch: Partial<Me>) => setMe(m => {
        if (!m) return m;
        const next = { ...m, ...patch };
        localStorage.setItem('arzu:last-me', JSON.stringify({ user: next, today }));
        return next;
      }),
    } : null),
    [me, today, dataVersion, pulse, refreshPulse],
  );

  const signedIn = (user: Me, t: string) => { reset(); setMe(user); setToday(t); localStorage.setItem('arzu:last-me', JSON.stringify({ user, today: t })); };
  // A one-time link opens its own page, signed in or not: setting the password signs that person in.
  if (welcomeOpen) {
    return <WelcomePage token={welcomeToken} onDone={(user, t) => { signedIn(user, t); setState('ready'); setWelcomeUsed(true); }} />;
  }
  if (state === 'checking') return <div className="splash"><p className="wordmark wordmark-large">ARZU</p></div>;
  if (state === 'offline-unknown') return <main className="login"><Banner tone="warn">Нет связи с сервером. Подключитесь к интернету для первого входа.</Banner></main>;
  if (!me || !session) return <Login onLogin={signedIn} />;

  const current: Route | undefined = route === 'profile' ? 'profile' : route && nav.some(n => n.route === route) ? route : nav[0]?.route;
  const title = current === 'profile' ? 'Профиль' : nav.find(n => n.route === current)?.label ?? '';
  const logout = async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    localStorage.removeItem('arzu:last-me');
    reset();
    setMe(null);
  };
  const badge = (r: Route) => (r === 'review' ? session.queue : r === 'users' ? session.requests : r === 'report' ? session.reminders.length : 0);
  const startGuide = () => setGuideRequest(n => n + 1);
  const themeButton = (
    <button type="button" className="icon-button" data-guide="theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );

  return (
    <SessionContext.Provider value={session}>
      <div className="layout">
        <a className="skip-link" href="#content" onClick={e => { e.preventDefault(); document.getElementById('content')?.focus(); }}>К содержанию</a>
        <TopBar me={me} nav={nav} current={current} title={title} badge={badge} themeButton={themeButton} onSearch={() => setSearching(true)} onGuide={startGuide} onLogout={() => void logout()} />
        <main className="content" id="content" tabIndex={-1}>
          {guideNotice && <div className="guide-notice"><Banner action={<button type="button" className="btn btn-small" onClick={() => setGuideNotice(null)}>Понятно</button>}>{guideNotice}</Banner></div>}
          {current !== 'report' && <Reminders list={session.reminders} />}
          <LoadErrorBoundary key={current}>
            {current === 'profile' && <ProfilePage onLogout={() => void logout()} />}
            {current === 'report' && <ReportPage />}
            {current === 'overview' && <Suspense fallback={<Skeleton kind="overview" />}><OverviewPage /></Suspense>}
            {current === 'review' && <ReviewPage />}
            {current === 'production' && <Suspense fallback={<Skeleton kind="overview" />}><DeptPage dept="production" /></Suspense>}
            {current === 'warehouse' && <Suspense fallback={<Skeleton kind="overview" />}><DeptPage dept="warehouse" /></Suspense>}
            {current === 'sales' && <Suspense fallback={<Skeleton kind="overview" />}><DeptPage dept="sales" /></Suspense>}
            {current === 'money' && <Suspense fallback={<Skeleton kind="overview" />}><DeptPage dept="finance" /></Suspense>}
            {current === 'tasks' && <TasksPage />}
            {current === 'registry' && <RegistryPage />}
            {current === 'accounting' && <Suspense fallback={<Skeleton kind="list" />}><AccountingPage /></Suspense>}
            {current === 'catalog' && <CatalogPage />}
            {current === 'users' && <UsersPage />}
            {current === 'settings' && <SettingsPage />}
          </LoadErrorBoundary>
        </main>
        <BottomTabs nav={nav} current={current} badge={badge} />
      </div>
      {searching && <SearchDialog nav={nav} onClose={closeSearch} />}
      <GuidedTour key={guideStorageKey(me)} me={me} routes={nav.map(n => n.route)} route={current} request={guideRequest}
        onNavigate={guideNavigate} onNotice={setGuideNotice} />
    </SessionContext.Provider>
  );
}
