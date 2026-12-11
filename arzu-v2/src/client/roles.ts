// Roles are named sets of rights (grants); used by «Сотрудники», the menu and the profile.
import { DAILY_DEPTS, DEPT_LABEL, DEPTS, PERMISSION_LABEL, type Dept, type Grant, type Permission, type Scope } from '../shared/depts';

export const SCOPES: Scope[] = ['*', ...DEPTS];
export const scopeLabel = (s: Scope) => (s === '*' ? 'Все участки' : DEPT_LABEL[s]);
export const has = (grants: Grant[], p: Permission, d: Scope) => grants.some(g => g.permission === p && g.dept === d);

export function describeGrants(grants: Grant[]): string {
  if (!grants.length) return 'Нет прав';
  return grants.map(g => (g.permission === 'admin' ? 'Администратор' : `${PERMISSION_LABEL[g.permission]}: ${scopeLabel(g.dept)}`)).join('; ');
}

// Roles are named sets of rights; anything else is "особые права" set in the table.
export type RoleKind = 'staff' | 'accountant' | 'director' | 'admin' | 'custom';
export const ACCOUNTANT: Grant[] = [{ permission: 'enter', dept: 'accounting' }, { permission: 'view', dept: 'finance' }, { permission: 'view', dept: 'sales' }];
export const ROLE_OPTIONS: Array<{ kind: RoleKind; label: string; hint: string }> = [
  { kind: 'staff', label: 'Сотрудник участка', hint: 'Каждый день вводит отчёт своего участка' },
  { kind: 'accountant', label: 'Бухгалтер', hint: 'Месячный отчёт; видит финансы и продажи' },
  { kind: 'director', label: 'Руководитель', hint: 'Проверяет все отчёты, видит все показатели, управляет сотрудниками' },
  { kind: 'admin', label: 'Администратор', hint: 'Сотрудники, справочник, настройки; отчёты не видит' },
  { kind: 'custom', label: 'Особые права', hint: 'Выбрать вручную по участкам' },
];
export const grantKey = (grants: Grant[]) => grants.map(g => `${g.permission}:${g.dept}`).sort().join(',');

export function roleOf(grants: Grant[]): { kind: RoleKind; dept: Dept } {
  const key = grantKey(grants);
  if (key === 'admin:*') return { kind: 'admin', dept: 'production' };
  if (key === 'review:*') return { kind: 'director', dept: 'production' };
  if (key === grantKey(ACCOUNTANT)) return { kind: 'accountant', dept: 'production' };
  if (grants.length === 1 && grants[0].permission === 'enter' && DAILY_DEPTS.includes(grants[0].dept as Dept)) {
    return { kind: 'staff', dept: grants[0].dept as Dept };
  }
  return { kind: grants.length ? 'custom' : 'staff', dept: 'production' };
}

export function roleLabel(grants: Grant[]): string {
  const r = roleOf(grants);
  if (!grants.length) return 'Нет прав';
  if (r.kind === 'staff') return `Сотрудник: ${DEPT_LABEL[r.dept]}`;
  if (r.kind === 'custom') return describeGrants(grants);
  return ROLE_OPTIONS.find(o => o.kind === r.kind)!.label;
}

export function grantsFor(kind: RoleKind, dept: Dept, custom: Grant[]): Grant[] {
  if (kind === 'staff') return [{ permission: 'enter', dept }];
  if (kind === 'accountant') return ACCOUNTANT;
  if (kind === 'director') return [{ permission: 'review', dept: '*' }];
  if (kind === 'admin') return [{ permission: 'admin', dept: '*' }];
  return custom;
}

/** Short role for the menu and the profile: one or two words. */
export function roleShort(grants: Grant[]): string {
  const r = roleOf(grants);
  const admin = grants.some(g => g.permission === 'admin');
  const director = grants.some(g => g.permission === 'review' && g.dept === '*');
  if (admin && director) return 'Руководитель и администратор';
  if (r.kind === 'staff' && grants.length) return DEPT_LABEL[r.dept];
  if (r.kind === 'custom') return 'Особые права';
  if (!grants.length) return 'Нет прав';
  return ROLE_OPTIONS.find(o => o.kind === r.kind)!.label;
}
