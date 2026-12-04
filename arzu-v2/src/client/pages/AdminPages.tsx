import { useCallback, useEffect, useState } from 'react';
import {
  DEPT_LABEL, DEPTS, PERMISSION_LABEL, can, isAdmin, isCompanyReviewer, type Grant, type Permission, type Scope,
} from '../../shared/depts';
import { formatDateLong } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn, parseMoneyToTiyn } from '../../shared/numbers';
import type { CashOpening, Item, PlanEntry, UserRecord } from '../../shared/types';
import { api, errorText } from '../api';
import { ItemDialog } from '../components/ItemDialog';
import { itemLabel } from '../components/ProductionForm';
import { Banner, Empty, Field, Modal, NumberInput, Segmented } from '../components/ui';
import { useSession } from '../session';

// ---------------- catalog ----------------

export function CatalogPage() {
  const { me } = useSession();
  const manager = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const [kind, setKind] = useState<'finished' | 'material'>('finished');
  const [items, setItems] = useState<Item[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);

  const load = useCallback(async () => {
    try { setItems(await api.get<Item[]>(`/items${manager ? '?archived=1' : ''}`)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [manager]);
  useEffect(() => { void load(); }, [load]);

  const mayCreate = manager || (kind === 'finished' ? can(me.grants, 'enter', 'production') || can(me.grants, 'enter', 'sales') : can(me.grants, 'enter', 'warehouse'));
  const shown = (items ?? []).filter(i => i.kind === kind && itemLabel(i).toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Номенклатура</h1><p className="muted">Позиции, их упаковка и масса одной штуки.</p></div>
        {mayCreate && <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>Добавить позицию</button>}
      </header>
      <div className="filters">
        <Segmented label="Группа" value={kind} onChange={setKind}
          options={[{ value: 'finished', label: 'Готовая продукция' }, { value: 'material', label: 'Сырьё и материалы' }]} />
        <input type="search" placeholder="Поиск" aria-label="Поиск по названию" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {items && shown.length === 0 && <Empty title="Позиций нет">{mayCreate ? 'Добавьте первую позицию.' : 'Позиции добавляет руководитель или администратор.'}</Empty>}
      {shown.length > 0 && (
        <div className="table-wrap card">
          <table className="table table-click">
            <thead><tr><th>Позиция</th><th>Артикул</th>{kind === 'finished'
              ? <><th>Упаковка</th><th className="num">Масса 1 шт.</th></>
              : <th className="num">Мин. запас</th>}<th>Статус</th></tr></thead>
            <tbody>
              {shown.map(i => (
                <tr key={i.id} tabIndex={manager ? 0 : -1} onClick={() => manager && setEditing(i)}
                  onKeyDown={e => { if (manager && e.key === 'Enter') setEditing(i); }}>
                  <td>{itemLabel(i)}</td>
                  <td>{i.sku ?? '—'}</td>
                  {kind === 'finished' ? (
                    <>
                      <td>{i.units.filter(u => u.unit !== 'шт.').map(u => `${u.unit} = ${formatCount(u.piecesPerUnit)} шт.`).join(', ') || 'шт.'}</td>
                      <td className="num">{i.mgPerPiece ? formatMgAsKg(i.mgPerPiece) : <span className="muted">неизв.</span>}</td>
                    </>
                  ) : <td className="num">{i.minStockG !== null ? formatGramsAsKg(i.minStockG) : <span className="muted">нет</span>}</td>}
                  <td>{i.status === 'active' ? 'Активна' : 'В архиве'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <ItemDialog item={editing === 'new' ? null : editing} kind={kind} canChooseKind={manager} canArchive={manager}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
      )}
    </div>
  );
}

// ---------------- users ----------------

const SCOPES: Scope[] = ['*', ...DEPTS];
const scopeLabel = (s: Scope) => (s === '*' ? 'Все участки' : DEPT_LABEL[s]);
const has = (grants: Grant[], p: Permission, d: Scope) => grants.some(g => g.permission === p && g.dept === d);

function describeGrants(grants: Grant[]): string {
  if (!grants.length) return 'Нет прав';
  return grants.map(g => (g.permission === 'admin' ? 'Администратор' : `${PERMISSION_LABEL[g.permission]}: ${scopeLabel(g.dept)}`)).join('; ');
}

function UserDialog({ user, onClose, onSaved }: { user: UserRecord | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(user?.name ?? '');
  const [login, setLogin] = useState(user?.login ?? '');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'active' | 'disabled'>(user?.status ?? 'active');
  const [grants, setGrants] = useState<Grant[]>(user?.grants ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (permission: Permission, dept: Scope) => setGrants(list =>
    has(list, permission, dept) ? list.filter(g => !(g.permission === permission && g.dept === dept)) : [...list, { permission, dept }]);
  const preset = (kind: 'director' | 'admin' | 'accountant') => setGrants(
    kind === 'director' ? [{ permission: 'review', dept: '*' }]
      : kind === 'accountant' ? [{ permission: 'enter', dept: 'accounting' }, { permission: 'view', dept: 'finance' }, { permission: 'view', dept: 'sales' }]
        : [{ permission: 'admin', dept: '*' }]);

  async function save() {
    setBusy(true); setError(null);
    try {
      if (user) await api.put(`/users/${user.id}`, { baseVersion: user.version, name, login, status, password: password || null, grants });
      else await api.post('/users', { name, login, password, grants });
      onSaved();
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <Modal title={user ? 'Профиль сотрудника' : 'Новый сотрудник'} onClose={onClose} wide footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
      </>
    }>
      <div className="row-2">
        <Field label="Имя и фамилия" htmlFor="u-name"><input id="u-name" value={name} onChange={e => setName(e.target.value)} maxLength={80} /></Field>
        <Field label="Логин" htmlFor="u-login" hint="Латиница, цифры, точка, дефис">
          <input id="u-login" value={login} onChange={e => setLogin(e.target.value)} autoCapitalize="none" autoComplete="off" maxLength={40} />
        </Field>
      </div>
      <div className="row-2">
        <Field label={user ? 'Новый пароль' : 'Пароль'} htmlFor="u-pass"
          hint={!user ? 'Не короче 9 символов' : user.hasPassword ? 'Оставьте пустым, чтобы не менять' : 'Пароля ещё нет — задайте, чтобы сотрудник мог войти'}>
          <input id="u-pass" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        {user && (
          <div className="field">
            <span className="field-label">Статус</span>
            <Segmented label="Статус" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Активен' }, { value: 'disabled', label: 'Отключён' }]} />
          </div>
        )}
      </div>
      <fieldset className="grants">
        <legend>Права по участкам</legend>
        <div className="btn-row">
          <button type="button" className="btn btn-small" onClick={() => preset('director')}>Как руководитель</button>
          <button type="button" className="btn btn-small" onClick={() => preset('accountant')}>Как бухгалтер</button>
          <button type="button" className="btn btn-small" onClick={() => preset('admin')}>Как администратор</button>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setGrants([])}>Очистить</button>
        </div>
        <div className="table-wrap">
          <table className="table grants-table">
            <thead><tr><th>Участок</th><th>Вводит отчёт</th><th>Проверяет</th><th>Видит показатели</th></tr></thead>
            <tbody>
              {SCOPES.map(scope => (
                <tr key={scope}>
                  <th scope="row">{scopeLabel(scope)}</th>
                  {(['enter', 'review', 'view'] as Permission[]).map(p => (
                    <td key={p}>
                      {p === 'enter' && scope === '*' ? <span className="muted">—</span> : (
                        <input type="checkbox" aria-label={`${PERMISSION_LABEL[p]}: ${scopeLabel(scope)}`} checked={has(grants, p, scope)} onChange={() => toggle(p, scope)} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="check">
          <input type="checkbox" checked={has(grants, 'admin', '*')} onChange={() => toggle('admin', '*')} />
          Администратор: пользователи, справочник, настройки (без доступа к отчётам)
        </label>
        <p className="muted small">«Проверяет» включает просмотр показателей этого участка. Изменение логина, пароля, статуса или прав завершает сеансы сотрудника.</p>
      </fieldset>
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

export function UsersPage() {
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<UserRecord | 'new' | null>(null);
  const load = useCallback(async () => {
    try { setUsers(await api.get<UserRecord[]>('/users')); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Пользователи</h1><p className="muted">Кто что вводит, проверяет и видит.</p></div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>Добавить</button>
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {users && (
        <div className="table-wrap card">
          <table className="table table-click">
            <thead><tr><th>Имя</th><th>Логин</th><th>Права</th><th>Статус</th></tr></thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} tabIndex={0} onClick={() => setEditing(u)} onKeyDown={e => { if (e.key === 'Enter') setEditing(u); }}>
                  <td>{u.name}</td><td>{u.login}</td><td>{describeGrants(u.grants)}</td>
                  <td>{u.status === 'active' ? 'Активен' : 'Отключён'}{!u.hasPassword && <span className="muted"> · пароль не задан</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <UserDialog user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </div>
  );
}

// ---------------- settings ----------------

export function SettingsPage() {
  const { me, today } = useSession();
  const [plans, setPlans] = useState<PlanEntry[]>([]);
  const [openings, setOpenings] = useState<CashOpening[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [planFrom, setPlanFrom] = useState(today);
  const [planValue, setPlanValue] = useState<number | null>(null);
  const [openDate, setOpenDate] = useState(today);
  const [openAmount, setOpenAmount] = useState('');
  const mayPlan = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const mayOpening = mayPlan || can(me.grants, 'review', 'finance');

  const apply = (s: { plans: PlanEntry[]; openings: CashOpening[] }) => { setPlans(s.plans); setOpenings(s.openings); };
  useEffect(() => { api.get<{ plans: PlanEntry[]; openings: CashOpening[] }>('/settings').then(apply, e => setError(errorText(e))); }, []);

  async function savePlan() {
    setError(null); setOk(null);
    try { apply(await api.put('/settings/plan', { effectiveFrom: planFrom, dailyPieces: planValue })); setOk('План сохранён.'); } catch (e) { setError(errorText(e)); }
  }
  async function saveOpening() {
    setError(null); setOk(null);
    try {
      const amount = parseMoneyToTiyn(openAmount);
      if (amount === null) throw new Error('Укажите сумму остатка.');
      apply(await api.put('/settings/opening', { date: openDate, amountTiyn: amount }));
      setOk('Начальный остаток сохранён.');
    } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="page page-narrow">
      <header className="page-head"><div><h1>Настройки</h1><p className="muted">План выпуска и начальный остаток денег — с датой начала действия.</p></div></header>
      {error && <Banner tone="error">{error}</Banner>}
      {ok && <Banner tone="ok">{ok}</Banner>}
      {mayPlan && (
        <section className="card">
          <h3>План выпуска, шт. в день</h3>
          <p className="muted small">Новый план действует с выбранной даты. Прошлые периоды считаются по плану, который действовал тогда.</p>
          <div className="row-3 align-end">
            <Field label="Действует с" htmlFor="plan-from"><input id="plan-from" type="date" value={planFrom} onChange={e => setPlanFrom(e.target.value)} /></Field>
            <NumberInput label="Штук в день" value={planValue} onChange={setPlanValue} hint="Пусто — без плана" />
            <button type="button" className="btn btn-primary" onClick={() => void savePlan()}>Сохранить</button>
          </div>
          {plans.length > 0 && (
            <ul className="plain-list">
              {plans.map(p => <li key={p.effectiveFrom}>с {formatDateLong(p.effectiveFrom)}: <strong>{p.dailyPieces === null ? 'без плана' : `${formatCount(p.dailyPieces)} шт./день`}</strong> <span className="muted small">· {p.setByName}</span></li>)}
            </ul>
          )}
        </section>
      )}
      {mayOpening && (
        <section className="card">
          <h3>Начальный остаток денег</h3>
          <p className="muted small">Деньги на начало дня во всех кассах и счетах. Остаток на любую дату = этот остаток + поступления − выплаты по подтверждённым отчётам. Если хотя бы за один день отчёта нет, остаток не показывается.</p>
          <div className="row-3 align-end">
            <Field label="На начало дня" htmlFor="open-date"><input id="open-date" type="date" value={openDate} max={today} onChange={e => setOpenDate(e.target.value)} /></Field>
            <Field label="Сумма, ₸" htmlFor="open-amount"><input id="open-amount" inputMode="decimal" value={openAmount} onChange={e => setOpenAmount(e.target.value)} /></Field>
            <button type="button" className="btn btn-primary" onClick={() => void saveOpening()}>Сохранить</button>
          </div>
          {openings.length > 0 && (
            <ul className="plain-list">
              {openings.map(o => <li key={o.date}>на {formatDateLong(o.date)}: <strong>{formatTiyn(o.amountTiyn)}</strong> <span className="muted small">· {o.setByName}</span></li>)}
            </ul>
          )}
        </section>
      )}
      {!mayPlan && !mayOpening && <Empty title="Нет доступных настроек" />}
    </div>
  );
}
