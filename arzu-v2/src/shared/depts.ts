export const DEPTS = ['production', 'warehouse', 'sales', 'finance', 'accounting'] as const;
export type Dept = (typeof DEPTS)[number];

/** Departments that close every day from the shop floor / office. */
export const DAILY_DEPTS: readonly Dept[] = ['production', 'warehouse', 'sales', 'finance'];
/** Kept for older imports: daily report departments. */
export const LIVE_DEPTS = DAILY_DEPTS;
/** Accounting closes once a month: its report date is the first day of the month. */
export const isMonthly = (dept: Dept) => dept === 'accounting';

export const DEPT_LABEL: Record<Dept, string> = {
  production: 'Производство',
  warehouse: 'Склад',
  sales: 'Продажи',
  finance: 'Финансы',
  accounting: 'Бухгалтерия',
};

export type Permission = 'enter' | 'review' | 'view' | 'admin';
export type Scope = Dept | '*';

export interface Grant {
  permission: Permission;
  dept: Scope;
}

export const PERMISSION_LABEL: Record<Permission, string> = {
  enter: 'Вводит отчёт',
  review: 'Проверяет',
  view: 'Видит показатели',
  admin: 'Администратор',
};

export function isDept(value: unknown): value is Dept {
  return typeof value === 'string' && (DEPTS as readonly string[]).includes(value);
}

/**
 * review implies view of the same scope; enter does not imply view of metrics,
 * but does allow reading the department's own reports (see canReadReports).
 */
export function can(grants: readonly Grant[], permission: Permission, dept: Scope): boolean {
  return grants.some(g => {
    const scopeOk = g.dept === '*' || g.dept === dept;
    if (!scopeOk) return false;
    if (g.permission === permission) return true;
    return permission === 'view' && g.permission === 'review';
  });
}

export function canReadReports(grants: readonly Grant[], dept: Dept): boolean {
  return can(grants, 'enter', dept) || can(grants, 'review', dept) || can(grants, 'view', dept);
}

export function deptsWith(grants: readonly Grant[], permission: Permission): Dept[] {
  return DEPTS.filter(d => can(grants, permission, d));
}

export function isAdmin(grants: readonly Grant[]): boolean {
  return grants.some(g => g.permission === 'admin');
}

/** Director-level: reviews every department. Manages plan and opening balances. */
export function isCompanyReviewer(grants: readonly Grant[]): boolean {
  return grants.some(g => g.permission === 'review' && g.dept === '*');
}
