import { useCallback, useEffect, useState } from 'react';
import {
  DAILY_DEPTS, DEPT_LABEL, DEPTS, PERMISSION_LABEL, can, isAdmin, isCompanyReviewer, type Dept, type Grant, type Permission, type Scope,
} from '../../shared/depts';
import { formatDateLong } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn, parseMoneyToTiyn } from '../../shared/numbers';
import type { AccessLink, CashOpening, Item, UserRecord } from '../../shared/types';
import { api, errorText } from '../api';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { ItemDialog } from '../components/ItemDialog';
import { ItemThumb } from '../components/ItemThumb';
import { itemLabel } from '../components/ProductionForm';
import { Banner, Empty, Field, Help, Modal, Segmented, Skeleton } from '../components/ui';
import {
  ROLE_OPTIONS, type RoleKind, SCOPES, grantsFor, has, roleLabel, roleOf, roleShort, scopeLabel,
} from '../roles';
import { clearHashParams, hashParam, useLinkParams } from '../router';
import { useSession } from '../session';

// ---------------- catalog ----------------

/** How an operator counts the item: boxes and packs, or pieces only. */
const packaging = (i: Item) => i.units.filter(u => u.unit !== 'шт.').map(u => `${u.unit} = ${formatCount(u.piecesPerUnit)} шт.`).join(', ') || 'в штуках';

export function CatalogPage() {
  const { me } = useSession();
  const manager = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const [kind, setKind] = useState<'finished' | 'material'>('finished');
  const [items, setItems] = useState<Item[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  useLinkParams('catalog', ['q', 'kind'], link => { setQuery(link.q ?? ''); setKind(link.kind === 'material' ? 'material' : 'finished'); });

  const load = useCallback(async () => {
    try { setItems(await api.get<Item[]>(`/items${manager ? '?archived=1' : ''}`)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [manager]);
  useEffect(() => { void load(); }, [load]);

  const mayCreate = manager;
  const shown = (items ?? []).filter(i => i.kind === kind && itemLabel(i).toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="page">
      <header className="page-head" data-guide="catalog-head">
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
      <div className="filters" data-guide="catalog-filters">
        <Segmented label="Группа" value={kind} onChange={setKind}
          options={[{ value: 'finished', label: 'Готовая продукция' }, { value: 'material', label: 'Сырьё и материалы' }]} />
        <input type="search" placeholder="Поиск" aria-label="Поиск по названию" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {!items && !error && <Skeleton kind="list" />}
      {items && shown.length === 0 && (query.trim() ? (
        <Empty icon="search" title="Ничего не нашлось" action={<button type="button" className="btn btn-small" onClick={() => setQuery('')}>Очистить поиск</button>}>
          В группе «{kind === 'finished' ? 'Готовая продукция' : 'Сырьё и материалы'}» нет позиций со словом «{query.trim()}».
        </Empty>
      ) : (
        <Empty icon="box" title={kind === 'finished' ? 'Готовой продукции пока нет' : 'Сырья и материалов пока нет'}
          action={mayCreate ? <button type="button" className="btn btn-small btn-primary" onClick={() => setEditing('new')}><Icon name="plus" />Добавить позицию</button> : undefined}>
          {mayCreate ? (kind === 'finished' ? 'Добавьте то, что выпускает цех: тогда позиция появится в отчётах производства и продаж.' : 'Добавьте материалы склада: тогда их можно будет учитывать в отчёте склада.')
            : 'Позиции добавляет руководитель или администратор.'}
        </Empty>
      ))}
      {shown.length > 0 && (
        <ul className="item-grid">
          {shown.map(i => {
            const body = (
              <>
                <ItemThumb item={i} fill />
                <span className="item-card-name">{itemLabel(i)}</span>
                <span className="item-card-meta">
                  {kind === 'finished'
                    ? <>{i.mgPerPiece ? `1 шт. = ${formatMgAsKg(i.mgPerPiece)}` : 'масса неизвестна'} · {packaging(i)}</>
                    : <>мин. запас {i.minStockG !== null ? formatGramsAsKg(i.minStockG) : 'не задан'}</>}
                </span>
                {(i.sku || i.status === 'archived') && (
                  <span className="item-card-tags">
                    {i.sku && <span className="muted small">арт. {i.sku}</span>}
                    {i.status === 'archived' && <span className="badge">В архиве</span>}
                  </span>
                )}
              </>
            );
            return (
              <li key={i.id}>
                {manager ? (
                  <button type="button" className={`item-card${i.status === 'archived' ? ' item-card-archived' : ''}`} onClick={() => setEditing(i)} title="Изменить">
                    {body}
                    <span className="item-edit"><Icon name="pen" /><span className="sr-only">Изменить</span></span>
                  </button>
                ) : <div className={`item-card${i.status === 'archived' ? ' item-card-archived' : ''}`}>{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <ItemDialog item={editing === 'new' ? null : editing} kind={kind} canChooseKind={manager} canArchive={manager}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} onPhotoChanged={() => void load()} />
      )}
    </div>
  );
}

// ---------------- users ----------------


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

/** The role a new employee starts with when «Назначить» on the overview chose the department. */
function presetRole(dept: Dept | null): { kind: RoleKind; dept: Dept } {
  if (dept === 'accounting') return { kind: 'accountant', dept: 'production' };
  return dept && DAILY_DEPTS.includes(dept) ? { kind: 'staff', dept } : roleOf([]);
}

function UserDialog({ user, presetDept = null, onClose, onSaved }: {
  user: UserRecord | null; presetDept?: Dept | null; onClose: () => void; onSaved: () => void;
}) {
  const { me } = useSession();
  const actorIsAdmin = isAdmin(me.grants);
  // The director manages everyone except administrators and cannot change their own role.
  const locked = !!user && !actorIsAdmin && isAdmin(user.grants);
  const selfLocked = !!user && user.id === me.id && !actorIsAdmin;
  const initial = user ? roleOf(user.grants) : presetRole(presetDept);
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
          {user.resetRequestedAt && <Banner tone="warn">Сотрудник нажал «Забыли пароль?» — отправьте ему ссылку для смены пароля.</Banner>}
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
  const { me, refreshPulse, requests: openRequests } = useSession();
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<UserRecord | 'new' | null>(null);
  const [presetDept, setPresetDept] = useState<Dept | null>(null);
  const load = useCallback(async () => {
    try { setUsers(await api.get<UserRecord[]>('/users')); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  // «Назначить» on the overview links to `#/users?new=<участок>`: open «Добавить сотрудника» for it.
  useEffect(() => {
    const check = () => {
      const dept = hashParam('new');
      if (!dept) return;
      clearHashParams();
      if (!(DEPTS as readonly string[]).includes(dept)) return;
      setPresetDept(dept as Dept);
      setEditing('new');
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);
  // A new "Забыли пароль?" request (seen by the pulse) reloads the list.
  useEffect(() => { void load(); }, [load, openRequests]);
  // Requests this person can answer: the director cannot send links to administrators.
  const asking = (users ?? []).filter(u => u.resetRequestedAt && u.status === 'active' && (isAdmin(me.grants) || !isAdmin(u.grants)));

  return (
    <div className="page">
      <header className="page-head" data-guide="users-head">
        <div>
          <div className="title-row"><h1>Сотрудники</h1><Help>
            <p>Каждый сотрудник входит под своим логином — так видно, кто какой отчёт ввёл.</p>
            <p><strong>Новый сотрудник:</strong> «Добавить сотрудника» → имя, логин, роль → система даст ссылку. Отправьте её лично, например в WhatsApp: сотрудник откроет её и сам придумает пароль.</p>
            <p><strong>Забыл пароль:</strong> откройте его карточку → «Ссылка для смены пароля».</p>
            <p><strong>Ушёл с работы:</strong> «Доступ: Отключён». Его отчёты сохранятся.</p>
          </Help></div>
          <p className="muted">Кто что вводит, проверяет и видит. Новому сотруднику отправьте ссылку — пароль он придумает сам.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => { setPresetDept(null); setEditing('new'); }}>Добавить сотрудника</button>
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {asking.length > 0 && (
        <Banner tone="warn">
          <strong>Просят новый пароль</strong> (нажали «Забыли пароль?»). Откройте карточку и отправьте ссылку для смены пароля:
          <ul>{asking.map(u => (
            <li key={u.id}><button type="button" className="link-button" onClick={() => setEditing(u)}>{u.name}</button>
              <span className="muted"> · {u.login} · {formatDateLong(u.resetRequestedAt!.slice(0, 10))}</span></li>
          ))}</ul>
        </Banner>
      )}
      {!users && !error && <Skeleton kind="list" />}
      {users && (
        <div className="table-wrap card" data-guide="users-list">
          <table className="table table-click table-cards">
            <thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Вход</th><th aria-label="Изменить" /></tr></thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} tabIndex={0} onClick={() => setEditing(u)} onKeyDown={e => { if (e.key === 'Enter') setEditing(u); }}>
                  <td><span className="person"><Avatar id={u.id} name={u.name} avatar={u.avatar} size={28} />{u.name}</span></td>
                  <td>{u.login}</td><td>{roleLabel(u.grants)}</td>
                  <td>{accessLabel(u)}{u.resetRequestedAt && <span className="text-warn"> · просит новый пароль</span>}</td>
                  <td className="row-actions">
                    {/* The director cannot change an administrator: that row only opens for viewing. */}
                    {(isAdmin(me.grants) || !isAdmin(u.grants)) && (
                      <button type="button" className="btn btn-small row-edit" title={`Изменить: ${u.name}`}
                        onClick={e => { e.stopPropagation(); setEditing(u); }} onKeyDown={e => e.stopPropagation()}>
                        <Icon name="pen" /><span>Изменить</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <UserDialog user={editing === 'new' ? null : editing} presetDept={editing === 'new' ? presetDept : null}
        onClose={() => { setEditing(null); void load(); refreshPulse(); }}
        onSaved={() => { setEditing(null); void load(); refreshPulse(); }} />}
    </div>
  );
}

// ---------------- settings ----------------

export function SettingsPage() {
  const { me, today } = useSession();
  const [openings, setOpenings] = useState<CashOpening[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [openDate, setOpenDate] = useState(today);
  const [openAmount, setOpenAmount] = useState('');
  const mayOpening = isAdmin(me.grants) || isCompanyReviewer(me.grants) || can(me.grants, 'review', 'finance');

  useEffect(() => { api.get<{ openings: CashOpening[] }>('/settings').then(s => setOpenings(s.openings), e => setError(errorText(e))); }, []);

  async function saveOpening() {
    setError(null); setOk(null);
    try {
      const amount = parseMoneyToTiyn(openAmount);
      if (amount === null) throw new Error('Укажите сумму остатка.');
      setOpenings((await api.put<{ openings: CashOpening[] }>('/settings/opening', { date: openDate, amountTiyn: amount })).openings);
      setOk('Начальный остаток сохранён.');
    } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="page page-narrow">
      <header className="page-head" data-guide="settings-head"><div>
        <div className="title-row"><h1>Настройки</h1><Help>
          <p><strong>Начальный остаток денег</strong> — сколько денег было на начало выбранного дня. От него считается остаток по ежедневным отчётам финансов.</p>
          <p>Новое значение действует с указанной даты, прошлые дни считаются по прежнему.</p>
          <p><strong>План выпуска</strong> задаётся в «Сводке» или в разделе «Производство», в карточке «План выпуска».</p>
          <p><strong>Профиль</strong> — ваше фото, пароль и оформление.</p>
        </Help></div>
        <p className="muted">Профиль и начальный остаток денег. План выпуска — в «Сводке» и в разделе «Производство».</p>
      </div></header>
      <section className="card settings-profile">
        <Avatar id={me.id} name={me.name} avatar={me.avatar} size={56} />
        <div className="settings-profile-who">
          <h3>{me.name}</h3>
          <p className="muted small">{roleShort(me.grants)} · логин <span className="mono">{me.login}</span></p>
        </div>
        <a className="btn" href="#/profile"><Icon name="pen" />Изменить профиль</a>
      </section>
      {error && <Banner tone="error">{error}</Banner>}
      {ok && <Banner tone="ok">{ok}</Banner>}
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
      {!mayOpening && <Empty title="Нет доступных настроек" />}
    </div>
  );
}
