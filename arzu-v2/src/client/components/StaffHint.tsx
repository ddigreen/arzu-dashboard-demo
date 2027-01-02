// «Кто вносит данные»: a line in the director's attention list while some department has nobody who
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

export interface StaffRow { dept: Dept; people: UserRecord[] }

/** Who enters each department's report; null while loading or when there is nothing to assign. */
export function useStaff(enabled: boolean, version: number): StaffRow[] | null {
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  useEffect(() => {
    if (enabled) api.get<UserRecord[]>('/users').then(setUsers, () => setUsers(null));
  }, [enabled, version]);
  return users ? DEPTS.map(dept => ({ dept, people: users.filter(u => enters(u, dept)) })) : null;
}

/** «Скрыть» is remembered on this device for this person. */
export function useStaffHint(meId: string): [hidden: boolean, hide: () => void] {
  const key = `arzu:staff-hint-hidden:${meId}`;
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  });
  return [hidden, () => {
    try { localStorage.setItem(key, '1'); } catch { /* private mode: hide for this visit only */ }
    setHidden(true);
  }];
}

export function StaffList({ rows, onHide }: { rows: StaffRow[]; onHide: () => void }) {
  return (
    <div className="staff-hint-body">
      <p className="muted small">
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
              <span className="staff-hint-people">{people.map(u => (u.hasPassword ? u.name : `${u.name} (ещё не вошёл)`)).join(', ')}</span>
            ) : (
              <a className="btn btn-small btn-primary" href={assignHref(dept)}><Icon name="plus" />Назначить</a>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">
        «Назначить» откроет «Добавить сотрудника» с выбранным участком. Сайт даст ссылку: отправьте её сотруднику, пароль он придумает сам.{' '}
        <button type="button" className="link-button" onClick={onHide}>Больше не показывать</button>
      </p>
    </div>
  );
}
