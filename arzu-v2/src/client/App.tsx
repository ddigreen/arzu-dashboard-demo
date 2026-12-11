import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEPTS, DEPT_LABEL, LIVE_DEPTS, can, canReadReports, deptsWith, isAdmin, isCompanyReviewer } from '../shared/depts';
import type { Me, Pulse } from '../shared/types';
import { ApiError, api, errorText } from './api';
import { Avatar } from './components/Avatar';
import { GuidedTour } from './components/GuidedTour';
import { Icon, type IconName } from './components/Icon';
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
import { roleShort } from './roles';
import { SessionContext, type SessionValue } from './session';
import { setTheme, useTheme } from './theme';
import { guideStorageKey } from './tourGeometry';

const PULSE_MS = 20_000;
const NARROW = '(max-width: 1100px)'; // below this the menu is a drawer behind ☰ (same as styles.css)

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const media = window.matchMedia(NARROW);
    const on = () => setNarrow(media.matches);
    media.addEventListener('change', on);
    return () => media.removeEventListener('change', on);
  }, []);
  return narrow;
}
// Charts are heavy; load them only for people who open the dashboard.
const OverviewPage = lazy(() => reloadOnce(() => import('./pages/OverviewPage')).then(m => ({ default: m.OverviewPage })));
const AccountingPage = lazy(() => reloadOnce(() => import('./pages/AccountingPage')).then(m => ({ default: m.AccountingPage })));

interface NavItem { route: Route; label: string; icon: IconName; group: 'work' | 'manage' }

function navFor(me: Me): NavItem[] {
  const g = me.grants;
  const items: NavItem[] = [];
  const work = (route: Route, label: string, icon: IconName) => items.push({ route, label, icon, group: 'work' });
  const manage = (route: Route, label: string, icon: IconName) => items.push({ route, label, icon, group: 'manage' });
  if (deptsWith(g, 'enter').some(d => LIVE_DEPTS.includes(d))) work('report', 'Мой отчёт', 'pen');
  if (can(g, 'view', 'production') || can(g, 'view', 'finance')) work('overview', 'Обзор', 'grid');
  if (deptsWith(g, 'review').length) work('review', 'Проверка', 'check');
  if (DEPTS.some(d => canReadReports(g, d))) work('tasks', 'Задания', 'calendar');
  if (DEPTS.some(d => canReadReports(g, d))) work('registry', 'Реестр', 'file');
  if (can(g, 'enter', 'accounting') || can(g, 'view', 'accounting')) work('accounting', 'Бухгалтерия', 'wallet');
  manage('catalog', 'Номенклатура', 'box');
  if (isAdmin(g) || isCompanyReviewer(g)) manage('users', 'Сотрудники', 'users');
  if (isAdmin(g) || isCompanyReviewer(g) || can(g, 'review', 'finance')) manage('settings', 'Настройки', 'settings');
  return items;
}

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideRequest, setGuideRequest] = useState(0);
  const [guideNotice, setGuideNotice] = useState<string | null>(null);
  const guideNavigate = useCallback((next: Route) => navigate(next, true), []);
  const narrow = useNarrow();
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
    const onUnauthorized = () => { setPulse(null); setMe(null); setGuideRequest(0); setGuideNotice(null); localStorage.removeItem('arzu:last-me'); };
    window.addEventListener('arzu:unauthorized', onUnauthorized);
    return () => window.removeEventListener('arzu:unauthorized', onUnauthorized);
  }, []);

  const refreshPulse = useCallback(async () => {
    try {
      const p = await api.get<Pulse>('/pulse');
      setPulse(p);
      setToday(p.today);
      if (lastChange.current !== null && p.changedAt !== lastChange.current) setDataVersion(v => v + 1);
      lastChange.current = p.changedAt;
    } catch { setPulse(null); /* Offline status may be stale; try again later. */ }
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
  useEffect(() => { setMenuOpen(false); }, [route]);
  // The phone menu is a drawer: Esc closes it, the page behind does not scroll.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('menu-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('menu-open'); };
  }, [menuOpen]);

  const session: SessionValue | null = useMemo(
    () => (me ? {
      me, today, dataVersion, queue: pulse?.queue ?? 0, requests: pulse?.requests ?? 0, refreshPulse: () => void refreshPulse(),
      updateMe: (patch: Partial<Me>) => setMe(m => {
        if (!m) return m;
        const next = { ...m, ...patch };
        localStorage.setItem('arzu:last-me', JSON.stringify({ user: next, today }));
        return next;
      }),
    } : null),
    [me, today, dataVersion, pulse, refreshPulse],
  );

  const signedIn = (user: Me, t: string) => { setPulse(null); lastChange.current = null; setGuideRequest(0); setGuideNotice(null); setMe(user); setToday(t); localStorage.setItem('arzu:last-me', JSON.stringify({ user, today: t })); };
  // A one-time link opens its own page, signed in or not: setting the password signs that person in.
  if (welcomeOpen) {
    return <WelcomePage token={welcomeToken} onDone={(user, t) => { signedIn(user, t); setState('ready'); setWelcomeUsed(true); }} />;
  }
  if (state === 'checking') return <div className="splash"><p className="wordmark wordmark-large">ARZU</p></div>;
  if (state === 'offline-unknown') return <main className="login"><Banner tone="warn">Нет связи с сервером. Подключитесь к интернету для первого входа.</Banner></main>;
  if (!me || !session) return <Login onLogin={signedIn} />;

  const current: Route | undefined = route === 'profile' ? 'profile' : route && nav.some(n => n.route === route) ? route : nav[0]?.route;
  const role = roleShort(me.grants);
  const title = current === 'profile' ? 'Профиль' : nav.find(n => n.route === current)?.label ?? '';
  const logout = async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    localStorage.removeItem('arzu:last-me');
    setPulse(null);
    setGuideRequest(0);
    setGuideNotice(null);
    setMe(null);
  };
  const badge = (r: Route) => (r === 'review' ? pulse?.queue ?? 0 : r === 'users' ? pulse?.requests ?? 0 : r === 'report' ? pulse?.reminders?.length ?? 0 : 0);
  const link = (n: NavItem) => (
    <a key={n.route} href={`#/${n.route}`} data-guide={`nav-${n.route}`} className={`nav-link${n.route === current ? ' active' : ''}`} aria-current={n.route === current ? 'page' : undefined}>
      <Icon name={n.icon} />{n.label}
      {badge(n.route) > 0 && <span className="count" aria-label={n.route === 'review' ? `${badge(n.route)} на проверке` : n.route === 'report' ? `Требуют внимания: ${badge(n.route)}` : `${badge(n.route)} просят новый пароль`}>{badge(n.route)}</span>}
    </a>
  );
  const manageItems = nav.filter(n => n.group === 'manage');
  const themeButton = (
    <button type="button" className="icon-button" data-guide="theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );

  return (
    <SessionContext.Provider value={session}>
      <div className={`layout${menuOpen ? ' layout-menu-open' : ''}`}>
        <div className="menu-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />
        <aside className="sidebar" id="sidebar" aria-label="Меню" inert={narrow && !menuOpen}>
          <div className="sidebar-head">
            <div className="sidebar-brand"><span className="wordmark">ARZU</span><small>учёт производства</small></div>
            <button type="button" className="icon-button sidebar-close" onClick={() => setMenuOpen(false)} aria-label="Закрыть меню"><Icon name="close" /></button>
          </div>
          <div className="workspace"><span className="company" aria-hidden="true">ТМ</span><div><strong>Та-мак</strong><small>Производственная компания</small></div></div>
          <nav aria-label="Разделы" className="sidebar-nav" data-guide="navigation">
            <p className="nav-label">Рабочее пространство</p>
            {nav.filter(n => n.group === 'work').map(link)}
            {manageItems.length > 0 && <p className="nav-label nav-label-gap">Управление</p>}
            {manageItems.map(link)}
          </nav>
          <button type="button" className="nav-link guide-sidebar-launch" onClick={() => setGuideRequest(value => value + 1)}>
            <Icon name="help" />Знакомство с ARZU
          </button>
          <div className="sidebar-bottom">
            <a href="#/profile" className={`profile-card${current === 'profile' ? ' active' : ''}`} title="Профиль">
              <Avatar id={me.id} name={me.name} avatar={me.avatar} size={34} />
              <span><strong>{me.name}</strong><small>{role}</small></span>
            </a>
            <button type="button" className="icon-button sidebar-logout" onClick={() => void logout()} aria-label="Выйти" title="Выйти"><Icon name="logout" /></button>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <button type="button" className="icon-button menu-toggle" aria-expanded={menuOpen} aria-controls="sidebar" onClick={() => setMenuOpen(o => !o)}>
              <Icon name="menu" /><span className="sr-only">Меню</span>
            </button>
            <span className="wordmark topbar-wordmark">ARZU</span>
            <div className="breadcrumb">{role}<span aria-hidden="true">/</span><strong>{title}</strong></div>
            <div className="top-actions">
              <button type="button" className="btn btn-small guide-launch" data-guide="guide-launch" onClick={() => setGuideRequest(value => value + 1)} title="Повторить пошаговое обучение" aria-label="Пошаговое обучение">
                <Icon name="help" /><span>Обучение</span>
              </button>
              {themeButton}
              <a href="#/profile" className="top-avatar" data-guide="profile" aria-label="Профиль" title="Профиль"><Avatar id={me.id} name={me.name} avatar={me.avatar} size={32} /></a>
            </div>
          </header>
          <main className="content">
            {guideNotice && <div className="guide-notice"><Banner action={<button type="button" className="btn btn-small" onClick={() => setGuideNotice(null)}>Понятно</button>}>{guideNotice}</Banner></div>}
            {pulse?.reminders?.length ? <div className="report-reminder" role="status">
              <Banner tone="warn" action={current !== 'report' ? <a className="btn btn-small" href="#/report">Открыть отчёт</a> : undefined}>
                <strong>Отчёт за сегодня требует внимания</strong>
                <div>{pulse.reminders.map(r => `${DEPT_LABEL[r.dept]} — ${r.status === 'returned' ? 'возвращён на исправление' : r.status === 'draft' ? 'черновик не отправлен' : 'отчёт ещё не отправлен'}`).join(' · ')}</div>
                <small>Выберите участок и сегодняшнюю дату в разделе «Мой отчёт».</small>
              </Banner>
            </div> : null}
            <LoadErrorBoundary key={current}>
              {current === 'profile' && <ProfilePage onLogout={() => void logout()} />}
              {current === 'report' && <ReportPage />}
              {current === 'overview' && <Suspense fallback={<Skeleton kind="overview" />}><OverviewPage /></Suspense>}
              {current === 'review' && <ReviewPage />}
              {current === 'tasks' && <TasksPage />}
              {current === 'registry' && <RegistryPage />}
              {current === 'accounting' && <Suspense fallback={<Skeleton kind="list" />}><AccountingPage /></Suspense>}
              {current === 'catalog' && <CatalogPage />}
              {current === 'users' && <UsersPage />}
              {current === 'settings' && <SettingsPage />}
            </LoadErrorBoundary>
          </main>
        </div>
      </div>
      <GuidedTour key={guideStorageKey(me)} me={me} routes={nav.map(item => item.route)} route={current} request={guideRequest}
        menuOpen={menuOpen} narrow={narrow} onMenuChange={setMenuOpen} onNavigate={guideNavigate} onNotice={setGuideNotice} />
    </SessionContext.Provider>
  );
}
