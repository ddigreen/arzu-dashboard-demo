// The search of the whole site: sections, products and raw materials, reports and customers.
// Everything is read once when it opens and filtered here, so the list follows every letter.
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { DEPT_LABEL, can, type Dept } from '../../shared/depts';
import { addDays, formatDateLong, formatDateShort } from '../../shared/dates';
import { dayInQuery, fits } from '../../shared/search';
import type { Item, Receivable, ReportSummary } from '../../shared/types';
import { api } from '../api';
import { roundTiyn } from '../format';
import { useSession } from '../session';
import { Icon, type IconName } from './Icon';
import { ItemThumb } from './ItemThumb';
import { type NavItem, sectionOf } from './Nav';
import { itemLabel } from './ProductionForm';
import { DayDialog, reportPeriod, summaryOf } from './ReportView';
import { Modal, StatusBadge } from './ui';
import { DEPT_ICON } from './Review';

const DAYS_BACK = 120;
const SHOWN = 5;

interface Found { key: string; rank: number; icon: ReactNode; title: string; sub: ReactNode; go: () => void }
interface Group { title: string; rows: Found[]; more: number }

/** Loads quietly: what does not load is not in the results, the rest still works. */
function useList<T>(path: string | null): T[] | null {
  const [list, setList] = useState<T[] | null>(null);
  useEffect(() => {
    if (!path) return;
    setList(null);
    let live = true;
    api.get<T[]>(path).then(l => { if (live) setList(l); }, () => { if (live) setList([]); });
    return () => { live = false; };
  }, [path]);
  return path ? list : [];
}

export function SearchDialog({ nav, onClose }: { nav: NavItem[]; onClose: () => void }) {
  const { me, today, refreshPulse } = useSession();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [report, setReport] = useState<{ dept: Dept; date: string } | null>(null);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const has = (route: string) => nav.some(n => n.route === route);
  const debts = can(me.grants, 'view', 'accounting') || can(me.grants, 'enter', 'accounting');

  const typed = dayInQuery(query, today);
  const since = addDays(today, -DAYS_BACK);
  const items = useList<Item>('/items');
  const recent = useList<ReportSummary>(has('registry') || has('report') ? `/reports?from=${since}&to=${today}` : null);
  // A day before the loaded months is asked for on its own.
  const older = useList<ReportSummary>(typed && typed.date < since && (has('registry') || has('report')) ? `/reports?from=${typed.date}&to=${typed.date}` : null);
  const customers = useList<Receivable>(debts ? `/accounting/receivables?asOf=${today}` : null);
  const loading = !items || !recent || !older || !customers;

  const groups = useMemo<Group[]>(() => {
    const open = (hash: string) => () => { onClose(); window.location.hash = hash; };
    const q = query.trim();
    const pick = (title: string, rows: Array<Found | null>, most = SHOWN): Group => {
      const list = rows.filter((r): r is Found => r !== null).sort((a, b) => a.rank - b.rank);
      return { title, rows: list.slice(0, most), more: Math.max(0, list.length - most) };
    };
    const icon = (name: IconName, dept?: Dept) => <span className="found-icon" data-dept={dept}><Icon name={name} /></span>;
    const sections = nav.map(n => {
      const rank = q ? fits(q, n.label) : 1;
      return rank === null ? null : { key: n.route, rank, icon: icon(n.icon, sectionOf(n.route)), title: n.label, sub: null, go: open(`#/${n.route}`) };
    });
    if (!q) return [pick('Разделы', sections, sections.length)];

    const goods = (kind: Item['kind']) => (items ?? []).filter(i => i.kind === kind && i.status === 'active').map(i => {
      const label = itemLabel(i);
      const rank = fits(q, `${label} ${i.sku ?? ''}`);
      if (rank === null) return null;
      const name = encodeURIComponent(label);
      const [hash, sub] = kind === 'finished'
        ? has('overview') ? [`#/overview?item=${encodeURIComponent(i.id)}&name=${name}`, 'Выпуск и продажи на «Сводке»'] : [`#/catalog?q=${name}`, 'Карточка в номенклатуре']
        : has('warehouse') ? [`#/warehouse?item=${encodeURIComponent(i.id)}`, 'Остаток на складе'] : [`#/catalog?q=${name}&kind=material`, 'Карточка в номенклатуре'];
      return { key: i.id, rank, icon: <ItemThumb item={i} size={40} />, title: label, sub, go: open(hash) };
    });

    const reports = [...new Map([...(older ?? []), ...(recent ?? [])].map(r => [r.id, r])).values()]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map((r): Found | null => {
        if (r.status === 'superseded') return null; // its newer version is in the list
        if (typed && r.date !== typed.date) return null;
        const words = typed ? typed.rest : q;
        const day = reportPeriod(r.dept, r.date);
        const rank = words ? fits(words, `${DEPT_LABEL[r.dept]} отчет ${day} ${r.submittedByName ?? ''}`) : 0;
        if (rank === null) return null;
        return {
          key: r.id, rank: 0, icon: icon(DEPT_ICON[r.dept], r.dept), title: `${DEPT_LABEL[r.dept]}, ${r.dept === 'accounting' ? day : formatDateShort(r.date)}`,
          sub: <><StatusBadge status={r.status} /> {summaryOf(r)}</>, go: () => setReport({ dept: r.dept, date: r.date }),
        };
      });

    const people = (customers ?? []).map((r): Found | null => {
      const rank = fits(q, `${r.name} ${r.bin ?? ''}`);
      return rank === null ? null : {
        key: r.key, rank, icon: icon('user'), title: r.name,
        sub: r.debtTiyn > 0 ? `должен ${roundTiyn(r.debtTiyn)}` : r.debtTiyn < 0 ? `аванс ${roundTiyn(-r.debtTiyn)}` : 'долга нет',
        go: open(`#/accounting?tab=debts&who=${encodeURIComponent(r.key)}`),
      };
    });
    const list = [pick('Товары', goods('finished')), pick('Сырьё и материалы', goods('material')), pick('Отчёты', reports), pick('Покупатели', people), pick('Разделы', sections)];
    return (typed ? [list[2], ...list.filter((_, i) => i !== 2)] : list).filter(g => g.rows.length);
  }, [query, items, recent, older, customers, nav, typed?.date, typed?.rest]);

  const flat = groups.flatMap(g => g.rows);
  const at = Math.min(active, flat.length - 1);
  useEffect(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step && flat.length) { e.preventDefault(); setActive((at + step + flat.length) % flat.length); }
    else if (e.key === 'Enter' && flat[at]) { e.preventDefault(); flat[at].go(); }
  };

  if (report) return <DayDialog dept={report.dept} date={report.date} onClose={onClose} onChanged={refreshPulse} />;
  let n = -1;
  return (
    <Modal title="Поиск" onClose={onClose}>
      <div className="search" ref={box}>
        <div className="search-field">
          <Icon name="search" />
          <input type="text" inputMode="search" enterKeyHint="go" role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
            aria-label="Товар, отчёт или покупатель" placeholder={debts ? 'Товар, дата отчёта, покупатель' : 'Товар или дата отчёта'} autoComplete="off" autoCorrect="off" spellCheck={false} value={query}
            onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKey} />
          {query && <button type="button" className="icon-button" aria-label="Очистить" onClick={e => { setQuery(''); setActive(0); e.currentTarget.parentElement?.querySelector('input')?.focus(); }}><Icon name="close" /></button>}
        </div>
        {!query.trim() && <p className="muted small">Например: «рожки», «24 дек», «производство вчера»{debts ? ' или название покупателя' : ''}.</p>}
        <div role="listbox" id={`${id}-list`} aria-label="Найдено">
          {groups.map(g => (
            <div key={g.title} role="group" aria-label={g.title}>
              <p className="search-group">{g.title}</p>
              {g.rows.map(r => {
                n += 1;
                const i = n;
                return (
                  <button key={r.key} type="button" role="option" id={`${id}-${i}`} aria-selected={i === at} tabIndex={-1} className="found" onMouseMove={() => setActive(i)} onClick={r.go}>
                    {r.icon}<span className="found-text"><strong>{r.title}</strong>{r.sub && <small>{r.sub}</small>}</span><Icon name="right" />
                  </button>
                );
              })}
              {g.more > 0 && <p className="muted small search-more">Ещё {g.more}: уточните запрос</p>}
            </div>
          ))}
        </div>
        {query.trim() && !flat.length && (loading ? <p className="muted">Ищем…</p>
          : <p className="search-none"><strong>Ничего не нашлось</strong><span className="muted">{typed ? `За ${formatDateLong(typed.date)} таких отчётов нет.` : 'Попробуйте часть названия или дату, например «24 дек».'}</span></p>)}
      </div>
    </Modal>
  );
}
