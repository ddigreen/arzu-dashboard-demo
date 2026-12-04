import type { z } from 'zod';
import type { Grant } from '../shared/depts';
import type { userCreateSchema, userUpdateSchema } from '../shared/schemas';
import type { UserRecord } from '../shared/types';
import {
  type Env, type SessionUser, badRequest, conflict, eventStatement, guard, isGuardFailure, isUniqueFailure, newId, notFound, nowIso,
} from './core';
import { loadGrants } from './auth';
import { hashPassword } from './security';

const ACTIVE_ADMIN_EXISTS = `EXISTS (SELECT 1 FROM users u JOIN grants g ON g.user_id = u.id
  WHERE u.status = 'active' AND g.permission = 'admin')`;

function normalizeGrants(grants: Grant[]): Grant[] {
  const seen = new Set<string>();
  const out: Grant[] = [];
  for (const g of grants) {
    const grant: Grant = g.permission === 'admin' ? { permission: 'admin', dept: '*' } : g;
    const key = grant.permission + ':' + grant.dept;
    if (!seen.has(key)) { seen.add(key); out.push(grant); }
  }
  return out;
}

const describe = (grants: Grant[]) => grants.map(g => `${g.permission}:${g.dept}`).sort().join(', ') || 'нет прав';

export async function listUsers(db: D1Database): Promise<UserRecord[]> {
  const [users, grants] = await db.batch([
    db.prepare(`SELECT id, login, name, status, version, password_scheme <> 'none' AS hasPassword FROM users ORDER BY name`),
    db.prepare('SELECT user_id, permission, dept FROM grants'),
  ]);
  const byUser = new Map<string, Grant[]>();
  for (const g of grants.results as Array<Grant & { user_id: string }>) {
    byUser.set(g.user_id, [...(byUser.get(g.user_id) ?? []), { permission: g.permission, dept: g.dept }]);
  }
  return (users.results as Array<Omit<UserRecord, 'grants' | 'hasPassword'> & { hasPassword: number }>)
    .map(u => ({ ...u, hasPassword: u.hasPassword === 1, grants: byUser.get(u.id) ?? [] }));
}

export async function createUser(env: Env, actor: SessionUser, input: z.infer<typeof userCreateSchema>) {
  const db = env.DB;
  const id = newId('u');
  const now = nowIso();
  const grants = normalizeGrants(input.grants);
  const { hash, salt, iterations } = await hashPassword(input.password, env.AUTH_PEPPER);
  try {
    await db.batch([
      db.prepare(`INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).bind(id, input.login, input.name, hash, salt, iterations, now, now),
      ...grants.map(g => db.prepare('INSERT INTO grants (user_id, permission, dept) VALUES (?, ?, ?)').bind(id, g.permission, g.dept)),
      eventStatement(db, actor, 'user', id, 'Пользователь создан', `${input.name} (${input.login}): ${describe(grants)}`),
    ]);
  } catch (error) {
    if (isUniqueFailure(error, 'users.login')) throw badRequest('Этот логин уже занят.');
    throw error;
  }
  return id;
}

export async function updateUser(env: Env, actor: SessionUser, id: string, input: z.infer<typeof userUpdateSchema>) {
  const db = env.DB;
  const current = await db.prepare('SELECT id, login, name, status, version, password_scheme FROM users WHERE id = ?').bind(id)
    .first<{ id: string; login: string; name: string; status: string; version: number; password_scheme: string }>();
  if (!current) throw notFound('Пользователь не найден.');
  if (current.version !== input.baseVersion) throw conflict('Профиль уже изменён другим администратором. Откройте его заново.');
  if (input.status === 'active' && current.password_scheme === 'none' && input.password === null) {
    throw badRequest('У сотрудника ещё нет пароля. Задайте пароль, чтобы включить доступ.');
  }
  const before = await loadGrants(db, id);
  const grants = normalizeGrants(input.grants);
  const accessChanged = input.login !== current.login || input.status !== current.status
    || input.password !== null || describe(before) !== describe(grants);
  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE users SET login = ?, name = ?, status = ?, version = version + 1, updated_at = ?,
        auth_version = auth_version + ? WHERE id = ? AND version = ?`)
      .bind(input.login, input.name, input.status, nowIso(), accessChanged ? 1 : 0, id, input.baseVersion),
    guard(db, 'SELECT changes() = 1'),
  ];
  if (input.password !== null) {
    const { hash, salt, iterations } = await hashPassword(input.password, env.AUTH_PEPPER);
    statements.push(db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_scheme = 'v2' WHERE id = ?`)
      .bind(hash, salt, iterations, id));
  }
  statements.push(
    db.prepare('DELETE FROM grants WHERE user_id = ?').bind(id),
    ...grants.map(g => db.prepare('INSERT INTO grants (user_id, permission, dept) VALUES (?, ?, ?)').bind(id, g.permission, g.dept)),
    // The company must never be left without an active administrator.
    guard(db, ACTIVE_ADMIN_EXISTS),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND ?').bind(id, accessChanged ? 1 : 0),
    eventStatement(db, actor, 'user', id, 'Профиль изменён', [
      input.name !== current.name ? `имя: ${current.name} → ${input.name}` : '',
      input.login !== current.login ? `логин: ${current.login} → ${input.login}` : '',
      input.status !== current.status ? `статус: ${current.status} → ${input.status}` : '',
      input.password !== null ? 'пароль заменён' : '',
      describe(before) !== describe(grants) ? `права: ${describe(before)} → ${describe(grants)}` : '',
    ].filter(Boolean).join('; ') || 'без изменений'),
  );
  try {
    await db.batch(statements);
  } catch (error) {
    if (isUniqueFailure(error, 'users.login')) throw badRequest('Этот логин уже занят.');
    if (isGuardFailure(error)) {
      const still = await db.prepare('SELECT version FROM users WHERE id = ?').bind(id).first<{ version: number }>();
      if (still && still.version !== input.baseVersion) throw conflict('Профиль уже изменён другим администратором. Откройте его заново.');
      throw badRequest('Нельзя оставить систему без активного администратора.');
    }
    throw error;
  }
}
