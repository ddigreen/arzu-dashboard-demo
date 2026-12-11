// «Кто вносит данные»: shown to the director on the overview while some department has nobody who
// enters its report. The director checks reports; employees of each department enter them.
import { useEffect, useState } from 'react';
import { DEPT_LABEL, DEPTS, type Dept } from '../../shared/depts';
import type { UserRecord } from '../../shared/types';
import { api } from '../api';
import { Icon } from './Icon';

const WHAT: Record<Dept, { what: string; when: string }> = {
  production: { what: 'Выпуск продукции по товарам, брак, сырьё в работу', when: 'каждый день' },
  warehouse: { what: 'Приход сырья, выдача в цех, пересчёт остатков', when: 'каждый день' },
  sales: { what: 'Продажи по товарам и покупателям; можно загрузить из Excel', when: 'каждый день' },
  finance: { what: 'Поступления и выплаты денег; можно загрузить из Excel', when: 'каждый день' },
  accounting: { what: 'Месячный отчёт по статьям доходов и расходов (роль «Бухгалтер»)', when: 'раз в месяц' },
};

/** The link that opens «Добавить сотрудника» with this department already chosen. */
export const assignHref = (dept: Dept) => `#/users?new=${dept}`;

const enters = (u: UserRecord, dept: Dept) =>
  u.status === 'active' && u.grants.some(g => g.permission === 'enter' && (g.dept === dept || g.dept === '*'));

export function StaffHint({ meId }: { meId: string }) {
  const key = `arzu:staff-hint-hidden:${meId}`;
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  });
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  useEffect(() => {
    if (!hidden) api.get<UserRecord[]>('/users').then(setUsers, () => setUsers(null));
  }, [hidden]);
  if (hidden || !users) return null;
  const rows = DEPTS.map(dept => ({ dept, people: users.filter(u => enters(u, dept)) }));
  const missing = rows.filter(r => !r.people.length).map(r => DEPT_LABEL[r.dept]);
  if (!missing.length) return null;
  const hide = () => {
    try { localStorage.setItem(key, '1'); } catch { /* private mode: hide for this visit only */ }
    setHidden(true);
  };
  // One line by default, so the charts stay where they are; the list opens on demand.
  return (
    <section className="card staff-hint" aria-label="Кто вносит данные">
      <details>
        <summary>
          <Icon name="users" />
          <span className="staff-hint-line">
            <strong>Кто вносит данные</strong>
            <span className="muted">
              {missing.length === rows.length ? 'Сотрудники ещё не назначены ни на один участок' : `Без сотрудника: ${missing.join(', ')}`}
            </span>
          </span>
          <span className="staff-hint-toggle">
            <span className="when-closed">Назначить</span><span className="when-open">Свернуть</span><Icon name="chevron" />
          </span>
        </summary>
        <div className="staff-hint-body">
          <p className="muted">
            Вы проверяете и подтверждаете отчёты, а вносят их сотрудники участков: у каждого в меню есть «Мой отчёт».
            На графики попадают только отчёты, которые вы подтвердили.
          </p>
          <ul className="staff-hint-list">
            {rows.map(({ dept, people }) => (
              <li key={dept}>
                <div className="staff-hint-dept">
                  <span><strong>{DEPT_LABEL[dept]}</strong> <span className="muted small">· {WHAT[dept].when}</span></span>
                  <span className="muted small">{WHAT[dept].what}</span>
                </div>
                {people.length ? (
                  <span className="staff-hint-people">
                    {people.map(u => (u.hasPassword ? u.name : `${u.name} (ещё не вошёл)`)).join(', ')}
                  </span>
                ) : (
                  <a className="btn btn-small btn-primary" href={assignHref(dept)}><Icon name="plus" />Назначить</a>
                )}
              </li>
            ))}
          </ul>
          <p className="muted small">
            «Назначить» откроет «Добавить сотрудника» с выбранным участком. Сайт даст ссылку: отправьте её сотруднику, пароль он придумает сам.
            Строка исчезнет, когда на каждом участке будет сотрудник.
          </p>
        </div>
      </details>
      <button type="button" className="icon-button staff-hint-close" onClick={hide} aria-label="Скрыть подсказку «Кто вносит данные»" title="Скрыть">
        <Icon name="close" />
      </button>
    </section>
  );
}
