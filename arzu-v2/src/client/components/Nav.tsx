// The menu: sections across the top on computers, a tab bar at the bottom on phones. What does not
// fit goes to «Ещё»; every section a person may open is always reachable from one of the two.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { DAILY_DEPTS, DEPTS, can, canReadReports, deptsWith, isAdmin, isCompanyReviewer, type Dept } from '../../shared/depts';
import type { Me } from '../../shared/types';
import { roleShort } from '../roles';
import type { Route } from '../router';
import { Avatar } from './Avatar';
import { Icon, type IconName } from './Icon';

export interface NavItem {
  route: Route;
  label: string;
  icon: IconName;
  /** `main` is always visible, `dept` too (grouped into «Участки» on phones), `more` sits in «Ещё». */
  place: 'main' | 'dept' | 'more';
}

/** The page of a department's numbers and the department it shows. */
export const DEPT_ROUTE: Record<Exclude<Dept, 'accounting'>, Route> = {
  production: 'production', warehouse: 'warehouse', sales: 'sales', finance: 'money',
};
const DEPT_NAV: Array<{ dept: Dept; route: Route; label: string; icon: IconName }> = [
  { dept: 'production', route: 'production', label: 'Производство', icon: 'factory' },
  { dept: 'warehouse', route: 'warehouse', label: 'Склад', icon: 'box' },
  { dept: 'sales', route: 'sales', label: 'Продажи', icon: 'cart' },
  { dept: 'finance', route: 'money', label: 'Деньги', icon: 'wallet' },
];
/** The department a page belongs to: its links wear the department's colour. */
export const sectionOf = (route: Route): Dept | undefined => DEPT_NAV.find(d => d.route === route)?.dept;
const FEW = 5; // up to this many sections need no «Ещё»

export function navFor(me: Me): NavItem[] {
  const g = me.grants;
  const items: NavItem[] = [];
  const add = (place: NavItem['place'], route: Route, label: string, icon: IconName) => items.push({ route, label, icon, place });
  if (deptsWith(g, 'enter').some(d => DAILY_DEPTS.includes(d))) add('main', 'report', 'Мой отчёт', 'pen');
  if (DAILY_DEPTS.some(d => can(g, 'view', d))) add('main', 'overview', 'Сводка', 'home');
  if (deptsWith(g, 'review').length) add('main', 'review', 'Проверка', 'check');
  for (const d of DEPT_NAV) if (can(g, 'view', d.dept)) add('dept', d.route, d.label, d.icon);
  if (can(g, 'enter', 'accounting') || can(g, 'view', 'accounting')) add(can(g, 'enter', 'accounting') ? 'main' : 'more', 'accounting', 'Бухгалтерия', 'book');
  if (DEPTS.some(d => canReadReports(g, d))) {
    add('more', 'tasks', 'Задания', 'calendar');
    add('more', 'registry', 'Реестр', 'file');
  }
  add('more', 'catalog', 'Номенклатура', 'tag');
  if (isAdmin(g) || isCompanyReviewer(g)) add('more', 'users', 'Сотрудники', 'users');
  if (isAdmin(g) || isCompanyReviewer(g) || can(g, 'review', 'finance')) add('more', 'settings', 'Настройки', 'settings');
  return items.length <= FEW ? items.map(i => (i.place === 'more' ? { ...i, place: 'main' as const } : i)) : items;
}

const SEARCH_KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';

type Badge = (route: Route) => number;
const badgeTitle = (route: Route, n: number) => (route === 'review' ? `${n} на проверке` : route === 'report' ? `Требуют внимания: ${n}` : `${n} просят новый пароль`);

function Count({ route, badge }: { route: Route; badge: Badge }) {
  const n = badge(route);
  return n > 0 ? <span className="count" aria-label={badgeTitle(route, n)}>{n}</span> : null;
}

/** Closes a popover on Esc, on a click outside and when the page changes. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('hashchange', close);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); window.removeEventListener('hashchange', close); };
  }, [open, close]);
  return ref;
}

function MenuLinks({ items, current, badge }: { items: NavItem[]; current: Route | undefined; badge: Badge }) {
  return items.map(n => (
    <a key={n.route} data-dept={sectionOf(n.route)} href={`#/${n.route}`} className={`menu-link${n.route === current ? ' active' : ''}`} aria-current={n.route === current ? 'page' : undefined}>
      <Icon name={n.icon} /><span>{n.label}</span><Count route={n.route} badge={badge} />
    </a>
  ));
}

export function TopBar({ me, nav, current, title, badge, themeButton, onSearch, onGuide, onLogout }: {
  me: Me; nav: NavItem[]; current: Route | undefined; title: string; badge: Badge; themeButton: ReactNode;
  onSearch: () => void;
  /** Starts the step-by-step introduction. */
  onGuide: () => void; onLogout: () => void;
}) {
  const [open, setOpen] = useState<'more' | 'me' | null>(null);
  const [close] = useState(() => () => setOpen(null));
  const more = useDismiss(open === 'more', close);
  const mine = useDismiss(open === 'me', close);
  const shown = nav.filter(n => n.place !== 'more');
  const rest = nav.filter(n => n.place === 'more');
  const inRest = rest.some(n => n.route === current);
  const restBadge = rest.reduce((s, n) => s + badge(n.route), 0);
  return (
    <header className="topbar">
      <div className="topbar-in">
        <a className="wordmark" href={`#/${nav[0]?.route ?? 'profile'}`} aria-label="ARZU, на главную">ARZU</a>
        <strong className="topbar-title">{title}</strong>
        <nav className={`top-tabs${shown.length > 6 ? ' top-tabs-many' : ''}`} aria-label="Разделы" data-guide="navigation">
          {shown.map(n => (
            <a key={n.route} data-dept={sectionOf(n.route)} href={`#/${n.route}`} className={n.route === current ? 'active' : ''} aria-current={n.route === current ? 'page' : undefined}>
              <Icon name={n.icon} />{n.label}<Count route={n.route} badge={badge} />
            </a>
          ))}
          {rest.length > 0 && (
            <div className="top-more" ref={more}>
              <button type="button" className={inRest ? 'active' : ''} aria-expanded={open === 'more'} aria-haspopup="true" onClick={() => setOpen(o => (o === 'more' ? null : 'more'))}>
                {inRest ? rest.find(n => n.route === current)!.label : 'Ещё'}
                {restBadge > 0 && open !== 'more' && <span className="count">{restBadge}</span>}<Icon name="chevron" />
              </button>
              {open === 'more' && <div className="popover popover-left"><MenuLinks items={rest} current={current} badge={badge} /></div>}
            </div>
          )}
        </nav>
        <div className="top-actions">
          <button type="button" className="icon-button" data-guide="search" onClick={onSearch} aria-label="Поиск" title={`Поиск (${SEARCH_KEYS})`}><Icon name="search" /></button>
          <button type="button" className={`guide-launch${shown.length <= FEW ? ' guide-launch-wide' : ''}`} data-guide="guide-launch" onClick={onGuide}
            title="Пошаговое обучение" aria-label="Пошаговое обучение"><Icon name="help" /><span>Обучение</span></button>
          {themeButton}
          <div className="top-me" ref={mine}>
            <button type="button" className="top-avatar" aria-expanded={open === 'me'} aria-haspopup="true" aria-label={`${me.name}: профиль и выход`} title={me.name}
              onClick={() => setOpen(o => (o === 'me' ? null : 'me'))}>
              <Avatar id={me.id} name={me.name} avatar={me.avatar} size={34} />
            </button>
            {open === 'me' && (
              <div className="popover popover-right">
                <p className="popover-who"><strong>{me.name}</strong><small>{roleShort(me.grants)}</small></p>
                <a href="#/profile" className={`menu-link${current === 'profile' ? ' active' : ''}`}><Icon name="user" /><span>Профиль и пароль</span></a>
                <button type="button" className="menu-link" onClick={() => { setOpen(null); onGuide(); }}><Icon name="help" /><span>Знакомство с ARZU</span></button>
                <button type="button" className="menu-link" onClick={onLogout}><Icon name="logout" /><span>Выйти</span></button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

const PHONE_SLOTS = 4; // plus «Ещё»

/** What the phone bar shows: up to four places, departments folded into «Участки» when they do not fit. */
export function phoneTabs(nav: NavItem[]): { tabs: Array<NavItem | { group: NavItem[] }>; rest: NavItem[] } {
  if (nav.length <= FEW) return { tabs: nav, rest: [] };
  const lead = nav.filter(n => n.place === 'main');
  const depts = nav.filter(n => n.place === 'dept');
  const rest = nav.filter(n => n.place === 'more');
  if (lead.length + depts.length <= PHONE_SLOTS) return { tabs: [...lead, ...depts], rest };
  const money = depts.find(n => n.route === 'money');
  const separate = money && depts.length > 1 && lead.length + 2 <= PHONE_SLOTS ? [money] : [];
  return { tabs: [...lead, { group: depts.filter(n => !separate.includes(n)) }, ...separate], rest };
}

export function BottomTabs({ nav, current, badge }: { nav: NavItem[]; current: Route | undefined; badge: Badge }) {
  const [sheet, setSheet] = useState<'depts' | 'more' | null>(null);
  const [close] = useState(() => () => setSheet(null));
  const ref = useDismiss(sheet !== null, close);
  const { tabs, rest } = phoneTabs(nav);
  const has = (list: NavItem[]) => list.some(n => n.route === current);
  const count = (list: NavItem[]) => list.reduce((s, n) => s + badge(n.route), 0);
  const group = tabs.find((t): t is { group: NavItem[] } => 'group' in t)?.group ?? [];
  const sheetItems = sheet === 'depts' ? group : rest;
  const opener = (key: 'depts' | 'more', label: string, icon: IconName, list: NavItem[]) => (
    <button key={key} type="button" className={has(list) || sheet === key ? 'active' : ''} aria-expanded={sheet === key} aria-haspopup="true"
      onClick={() => setSheet(s => (s === key ? null : key))}>
      <Icon name={icon} /><span>{label}</span>
      {count(list) > 0 && <span className="count">{count(list)}</span>}
    </button>
  );
  return (
    <div ref={ref} className="bottom-nav">
      {sheet && (
        <div className="sheet" role="menu" aria-label={sheet === 'depts' ? 'Участки' : 'Ещё'}>
          <MenuLinks items={sheetItems} current={current} badge={badge} />
        </div>
      )}
      <nav className="bottom-tabs" aria-label="Разделы" data-guide="navigation">
        {tabs.map(t => ('group' in t
          ? opener('depts', 'Участки', 'factory', t.group)
          : (
            <a key={t.route} data-dept={sectionOf(t.route)} href={`#/${t.route}`} className={t.route === current && !sheet ? 'active' : ''} aria-current={t.route === current ? 'page' : undefined}>
              <Icon name={t.icon} /><span>{t.label}</span><Count route={t.route} badge={badge} />
            </a>
          )))}
        {rest.length > 0 && opener('more', 'Ещё', 'menu', rest)}
      </nav>
    </div>
  );
}
