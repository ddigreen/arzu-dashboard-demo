import { useCallback, useEffect, useState } from 'react';
import {
  DAILY_DEPTS, DEPT_LABEL, DEPTS, PERMISSION_LABEL, can, isAdmin, isCompanyReviewer, type Dept, type Grant, type Permission, type Scope,
} from '../../shared/depts';
import { formatDateLong } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn, parseMoneyToTiyn } from '../../shared/numbers';
import type { AccessLink, CashOpening, Item, PlanEntry, UserRecord } from '../../shared/types';
import { api, errorText } from '../api';
import { ItemDialog } from '../components/ItemDialog';
import { itemLabel } from '../components/ProductionForm';
import { Banner, Empty, Field, Help, Modal, NumberInput, Segmented } from '../components/ui';
import { takeRouteParams } from '../router';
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
  // From "Первые шаги": #/catalog?new=finished|material opens a new item of that group.
  useEffect(() => {
    const wanted = takeRouteParams().get('new');
    if (wanted === 'finished' || wanted === 'material') { setKind(wanted); setEditing('new'); }
  }, []);

  const mayCreate = manager || (kind === 'finished' ? can(me.grants, 'enter', 'production') || can(me.grants, 'enter', 'sales') : can(me.grants, 'enter', 'warehouse'));
  const shown = (items ?? []).filter(i => i.kind === kind && itemLabel(i).toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Номенклатура</h1><Help>
            <p><strong>Готовая продукция</strong> — то, что выпускает цех и продаёт отдел продаж. Укажите упаковку (сколько штук в коробке или мешке) и массу одной штуки: тогда выпуск считается и в штуках, и в килограммах.</p>
            <p><strong>Сырьё и материалы</strong> — то, что учитывает склад. Минимальный остаток подсветит, когда пора закупать.</p>
            <p>Позиции, которые больше не выпускаются, отправляйте в архив: старые отчёты с ними не изменятся.</p>
          </Help></div>
          <p className="muted">Позиции, их упаковка и масса одной штуки.</p>
        </div>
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

// Roles are named sets of rights; anything else is "особые права" set in the table.
type RoleKind = 'staff' | 'accountant' | 'director' | 'admin' | 'custom';
const ACCOUNTANT: Grant[] = [{ permission: 'enter', dept: 'accounting' }, { permission: 'view', dept: 'finance' }, { permission: 'view', dept: 'sales' }];
const ROLE_OPTIONS: Array<{ kind: RoleKind; label: string; hint: string }> = [
  { kind: 'staff', label: 'Сотрудник участка', hint: 'Каждый день вводит отчёт своего участка' },
  { kind: 'accountant', label: 'Бухгалтер', hint: 'Месячный отчёт; видит финансы и продажи' },
  { kind: 'director', label: 'Руководитель', hint: 'Проверяет все отчёты, видит все показатели, управляет сотрудниками' },
  { kind: 'admin', label: 'Администратор', hint: 'Сотрудники, справочник, настройки; отчёты не видит' },
  { kind: 'custom', label: 'Особые права', hint: 'Выбрать вручную по участкам' },
];
const grantKey = (grants: Grant[]) => grants.map(g => `${g.permission}:${g.dept}`).sort().join(',');

function roleOf(grants: Grant[]): { kind: RoleKind; dept: Dept } {
  const key = grantKey(grants);
  if (key === 'admin:*') return { kind: 'admin', dept: 'production' };
  if (key === 'review:*') return { kind: 'director', dept: 'production' };
  if (key === grantKey(ACCOUNTANT)) return { kind: 'accountant', dept: 'production' };
  if (grants.length === 1 && grants[0].permission === 'enter' && DAILY_DEPTS.includes(grants[0].dept as Dept)) {
    return { kind: 'staff', dept: grants[0].dept as Dept };
  }
  return { kind: grants.length ? 'custom' : 'staff', dept: 'production' };
}

function roleLabel(grants: Grant[]): string {
  const r = roleOf(grants);
  if (!grants.length) return 'Нет прав';
  if (r.kind === 'staff') return `Сотрудник: ${DEPT_LABEL[r.dept]}`;
  if (r.kind === 'custom') return describeGrants(grants);
  return ROLE_OPTIONS.find(o => o.kind === r.kind)!.label;
}

function grantsFor(kind: RoleKind, dept: Dept, custom: Grant[]): Grant[] {
  if (kind === 'staff') return [{ permission: 'enter', dept }];
  if (kind === 'accountant') return ACCOUNTANT;
  if (kind === 'director') return [{ permission: 'review', dept: '*' }];
  if (kind === 'admin') return [{ permission: 'admin', dept: '*' }];
  return custom;
}

function GrantMatrix({ grants, onChange, allowAdmin, disabled }: { grants: Grant[]; onChange: (g: Grant[]) => void; allowAdmin: boolean; disabled: boolean }) {
  const toggle = (permission: Permission, dept: Scope) => onChange(
    has(grants, permission, dept) ? grants.filter(g => !(g.permission === permission && g.dept === dept)) : [...grants, { permission, dept }]);
  return (
    <>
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
                      <input type="checkbox" aria-label={`${PERMISSION_LABEL[p]}: ${scopeLabel(scope)}`} checked={has(grants, p, scope)}
                        disabled={disabled} onChange={() => toggle(p, scope)} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {allowAdmin && (
        <label className="check">
          <input type="checkbox" checked={has(grants, 'admin', '*')} disabled={disabled} onChange={() => toggle('admin', '*')} />
          Администратор: сотрудники, справочник, настройки (без доступа к отчётам)
        </label>
      )}
      <p className="muted small">«Проверяет» включает просмотр показателей этого участка.</p>
    </>
  );
}

/** The link to send: shown once, copied or shared straight to a messenger. */
function AccessLinkBox({ link }: { link: AccessLink }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${window.location.pathname}#/welcome/${link.token}`;
  const until = formatDateLong(new Date(link.expiresAt).toISOString().slice(0, 10));
  const message = `${link.name}, ваша ссылка для входа в ARZU: ${url}\nЛогин: ${link.login}. Откройте ссылку и придумайте пароль. Ссылка действует до ${until} и открывается один раз.`;
  return (
    <div className="link-box">
      <p><strong>Ссылка для {link.name}</strong></p>
      <input className="mono" readOnly value={url} onFocus={e => e.target.select()} aria-label="Ссылка для входа" />
      <div className="btn-row">
        <button type="button" className="btn btn-primary btn-small" onClick={async () => {
          try { await navigator.clipboard.writeText(message); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? 'Скопировано' : 'Скопировать сообщение'}</button>
        {'share' in navigator && (
          <button type="button" className="btn btn-small" onClick={() => { void navigator.share({ text: message }).catch(() => undefined); }}>Отправить…</button>
        )}
      </div>
      <p className="muted small">Отправьте сотруднику лично, например в WhatsApp. Действует до {until}, открывается один раз. Новая ссылка отменяет прежнюю.</p>
    </div>
  );
}

function UserDialog({ user, preset, onClose, onSaved }: {
  user: UserRecord | null; preset?: { kind: RoleKind; dept: Dept }; onClose: () => void; onSaved: () => void;
}) {
  const { me } = useSession();
  const actorIsAdmin = isAdmin(me.grants);
  // The director manages everyone except administrators and cannot change their own role.
  const locked = !!user && !actorIsAdmin && isAdmin(user.grants);
  const selfLocked = !!user && user.id === me.id && !actorIsAdmin;
  const initial = preset ?? roleOf(user?.grants ?? []);
  const [name, setName] = useState(user?.name ?? '');
  const [login, setLogin] = useState(user?.login ?? '');
  const [password, setPassword] = useState('');
  const [access, setAccess] = useState<'link' | 'password'>('link');
  const [status, setStatus] = useState<'active' | 'disabled'>(user?.status ?? 'active');
  const [kind, setKind] = useState<RoleKind>(initial.kind);
  const [dept, setDept] = useState<Dept>(initial.dept);
  const [custom, setCustom] = useState<Grant[]>(user?.grants ?? []);
  const [link, setLink] = useState<AccessLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function makeLink(id: string) {
    setLink(await api.post<AccessLink>(`/users/${id}/link`));
  }

  async function save() {
    setBusy(true); setError(null);
    const grants = grantsFor(kind, dept, custom);
    try {
      if (user) {
        await api.put(`/users/${user.id}`, { baseVersion: user.version, name, login, status, password: password || null, grants });
        onSaved();
        return;
      }
      const { id } = await api.post<{ id: string }>('/users', { name, login, password: access === 'password' ? password : null, grants });
      if (access === 'link') { await makeLink(id); setSaved(true); setBusy(false); } else onSaved();
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  if (saved && link) {
    return (
      <Modal title="Сотрудник добавлен" onClose={onSaved} footer={<button type="button" className="btn btn-primary" onClick={onSaved}>Готово</button>}>
        <AccessLinkBox link={link} />
      </Modal>
    );
  }

  const roleOptions = ROLE_OPTIONS.filter(o => o.kind !== 'admin' || actorIsAdmin || kind === 'admin');
  return (
    <Modal title={user ? 'Профиль сотрудника' : 'Новый сотрудник'} onClose={onClose} wide footer={locked ? (
      <button type="button" className="btn" onClick={onClose}>Закрыть</button>
    ) : (
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Сохраняем…' : !user && access === 'link' ? 'Добавить и получить ссылку' : 'Сохранить'}
        </button>
      </>
    )}>
      {locked && <Banner tone="info">Профилем администратора управляет администратор.</Banner>}
      <div className="row-2">
        <Field label="Имя и фамилия" htmlFor="u-name"><input id="u-name" value={name} onChange={e => setName(e.target.value)} maxLength={80} disabled={locked} /></Field>
        <Field label="Логин" htmlFor="u-login" hint="Латиница, цифры, точка, дефис. Например: asan.b">
          <input id="u-login" value={login} onChange={e => setLogin(e.target.value)} autoCapitalize="none" autoComplete="off" maxLength={40} disabled={locked} />
        </Field>
      </div>

      <fieldset className="roles" disabled={locked || selfLocked}>
        <legend>Роль</legend>
        {selfLocked && <p className="muted small">Свою роль и доступ меняет администратор.</p>}
        {roleOptions.map(o => (
          <label key={o.kind} className={`role${kind === o.kind ? ' role-on' : ''}`}>
            <input type="radio" name="role" checked={kind === o.kind} onChange={() => setKind(o.kind)} />
            <span><strong>{o.label}</strong><span className="muted small">{o.hint}</span></span>
          </label>
        ))}
        {kind === 'staff' && (
          <Field label="Участок" htmlFor="u-dept">
            <select id="u-dept" value={dept} onChange={e => setDept(e.target.value as Dept)}>
              {DAILY_DEPTS.map(d => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}
            </select>
          </Field>
        )}
        {kind === 'custom' && <GrantMatrix grants={custom} onChange={setCustom} allowAdmin={actorIsAdmin} disabled={locked || selfLocked} />}
      </fieldset>

      {!user && (
        <fieldset className="roles">
          <legend>Как сотрудник войдёт</legend>
          <label className={`role${access === 'link' ? ' role-on' : ''}`}>
            <input type="radio" name="access" checked={access === 'link'} onChange={() => setAccess('link')} />
            <span><strong>Ссылкой (рекомендуется)</strong><span className="muted small">Вы отправите ссылку, сотрудник сам придумает пароль</span></span>
          </label>
          <label className={`role${access === 'password' ? ' role-on' : ''}`}>
            <input type="radio" name="access" checked={access === 'password'} onChange={() => setAccess('password')} />
            <span><strong>Задать пароль сейчас</strong><span className="muted small">Пароль придётся передать сотруднику</span></span>
          </label>
          {access === 'password' && (
            <Field label="Пароль" htmlFor="u-pass" hint="Не короче 9 символов">
              <input id="u-pass" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
          )}
        </fieldset>
      )}

      {user && !locked && (
        <fieldset className="roles">
          <legend>Вход</legend>
          {!selfLocked && (
            <div className="field">
              <span className="field-label">Доступ</span>
              <Segmented label="Доступ" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Включён' }, { value: 'disabled', label: 'Отключён' }]} />
              <span className="field-hint">Отключённый сотрудник не войдёт, его отчёты останутся.</span>
            </div>
          )}
          <p className="muted small">{user.hasPassword ? 'Пароль задан. Если сотрудник его забыл — отправьте новую ссылку.' : 'Сотрудник ещё не задал пароль.'}</p>
          {link ? <AccessLinkBox link={link} /> : (
            <div className="btn-row">
              <button type="button" className="btn btn-small" disabled={busy || user.status !== 'active'} onClick={async () => {
                setError(null);
                try { await makeLink(user.id); } catch (e) { setError(errorText(e)); }
              }}>{user.hasPassword ? 'Ссылка для смены пароля' : 'Ссылка для входа'}</button>
            </div>
          )}
          <details>
            <summary className="muted small">Задать пароль вручную</summary>
            <Field label="Новый пароль" htmlFor="u-pass" hint="Не короче 9 символов. Оставьте пустым, чтобы не менять">
              <input id="u-pass" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
          </details>
          <p className="muted small">Изменение логина, пароля, доступа или роли завершает сеансы сотрудника.</p>
        </fieldset>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

function accessLabel(u: UserRecord) {
  if (u.status !== 'active') return <span className="muted">Отключён</span>;
  if (!u.hasPassword) return <span className="text-warn">Ждёт входа по ссылке</span>;
  return 'Активен';
}

export function UsersPage() {
  const { refreshPulse } = useSession();
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<UserRecord | 'new' | null>(null);
  const [preset, setPreset] = useState<{ kind: RoleKind; dept: Dept } | undefined>(undefined);
  const load = useCallback(async () => {
    try { setUsers(await api.get<UserRecord[]>('/users')); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // From "Первые шаги": #/users?new=director|accountant|staff&dept=… opens a new employee with that role.
  useEffect(() => {
    const params = takeRouteParams();
    const kind = params.get('new');
    const dept = params.get('dept') as Dept | null;
    if (kind === 'director' || kind === 'accountant' || kind === 'staff') {
      setPreset({ kind, dept: dept && DAILY_DEPTS.includes(dept) ? dept : 'production' });
      setEditing('new');
    }
  }, []);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Сотрудники</h1><Help>
            <p>Каждый сотрудник входит под своим логином — так видно, кто какой отчёт ввёл.</p>
            <p><strong>Новый сотрудник:</strong> «Добавить сотрудника» → имя, логин, роль → система даст ссылку. Отправьте её лично, например в WhatsApp: сотрудник откроет её и сам придумает пароль.</p>
            <p><strong>Забыл пароль:</strong> откройте его карточку → «Ссылка для смены пароля».</p>
            <p><strong>Ушёл с работы:</strong> «Доступ: Отключён». Его отчёты сохранятся.</p>
          </Help></div>
          <p className="muted">Кто что вводит, проверяет и видит. Новому сотруднику отправьте ссылку — пароль он придумает сам.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>Добавить сотрудника</button>
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {users && (
        <div className="table-wrap card">
          <table className="table table-click">
            <thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Вход</th></tr></thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} tabIndex={0} onClick={() => setEditing(u)} onKeyDown={e => { if (e.key === 'Enter') setEditing(u); }}>
                  <td>{u.name}</td><td>{u.login}</td><td>{roleLabel(u.grants)}</td><td>{accessLabel(u)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <UserDialog user={editing === 'new' ? null : editing} preset={editing === 'new' ? preset : undefined}
        onClose={() => { setEditing(null); setPreset(undefined); }} onSaved={() => { setEditing(null); setPreset(undefined); refreshPulse(); void load(); }} />}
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
      <header className="page-head"><div>
        <div className="title-row"><h1>Настройки</h1><Help>
          <p><strong>План выпуска</strong> — сколько штук в день должен выпускать цех. На «Обзоре» план показан пунктиром, а выпуск сравнивается с ним.</p>
          <p><strong>Начальный остаток денег</strong> — сколько денег было на начало выбранного дня. От него считается остаток по ежедневным отчётам финансов.</p>
          <p>Новое значение действует с указанной даты, прошлые дни считаются по прежнему.</p>
        </Help></div>
        <p className="muted">План выпуска и начальный остаток денег — с датой начала действия.</p>
      </div></header>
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
