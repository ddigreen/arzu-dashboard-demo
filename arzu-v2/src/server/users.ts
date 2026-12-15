// People and their access.
//  * The administrator manages everyone.
//  * The director (reviews all departments) manages everyone except administrators, cannot hand
//    out administrator rights and cannot change their own role or switch themselves off.
//  * New people get a one-time link and choose their own password; nobody else has to know it.
//    The same link resets a forgotten password.
import type { z } from 'zod';
import { type Grant, isAdmin, isCompanyReviewer } from '../shared/depts';
import type { accessPasswordSchema, userCreateSchema, userUpdateSchema } from '../shared/schemas';
import type { AccessLink, UserRecord } from '../shared/types';
import {
  type Env, type SessionUser, badRequest, conflict, eventStatement, forbidden, guard, isGuardFailure, isUniqueFailure, newId,
  notFound, nowIso,
} from './core';
import { loadGrants } from './auth';
import { SESSION_TTL_MS, hashPassword, randomHex, sessionCookie, sha256Hex } from './security';

export const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const ACTIVE_ADMIN_EXISTS = `EXISTS (SELECT 1 FROM users u JOIN grants g ON g.user_id = u.id
  WHERE u.status = 'active' AND g.permission = 'admin')`;

export const mayManageUsers = (grants: readonly Grant[]) => isAdmin(grants) || isCompanyReviewer(grants);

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

/** Throws unless `actor` may manage `target` and hand out `grants`. */
async function assertMayManage(db: D1Database, actor: SessionUser, targetId: string | null, grants: Grant[] | null) {
  if (isAdmin(actor.grants)) return;
  if (!isCompanyReviewer(actor.grants)) throw forbidden('Сотрудниками управляют руководитель и администратор.');
  if (grants?.some(g => g.permission === 'admin')) throw forbidden('Права администратора выдаёт только администратор.');
  if (targetId && isAdmin(await loadGrants(db, targetId))) throw forbidden('Профилем администратора управляет администратор.');
}

export async function listUsers(db: D1Database): Promise<UserRecord[]> {
  const [users, grants] = await db.batch([
    db.prepare(`SELECT u.id, u.login, u.name, u.status, u.version, u.password_scheme <> 'none' AS hasPassword,
        a.updated_at AS avatar, r.requested_at AS resetRequestedAt
      FROM users u LEFT JOIN avatars a ON a.user_id = u.id LEFT JOIN password_requests r ON r.user_id = u.id ORDER BY u.name`),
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
  await assertMayManage(db, actor, null, grants);
  // Without a password the person sets one through a link (see createAccessLink).
  const password = input.password ? await hashPassword(input.password, env.AUTH_PEPPER) : null;
  try {
    await db.batch([
      db.prepare(`INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, password_scheme, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
        .bind(id, input.login, input.name, password?.hash ?? '', password?.salt ?? '', password?.iterations ?? 100_000,
          password ? 'v2' : 'none', now, now),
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
  const current = await db.prepare('SELECT id, login, name, status, version FROM users WHERE id = ?').bind(id)
    .first<{ id: string; login: string; name: string; status: string; version: number }>();
  if (!current) throw notFound('Пользователь не найден.');
  const grants = normalizeGrants(input.grants);
  await assertMayManage(db, actor, id, grants);
  if (current.version !== input.baseVersion) throw conflict('Профиль уже изменён. Откройте его заново.');
  const before = await loadGrants(db, id);
  if (id === actor.id && !isAdmin(actor.grants) && (describe(before) !== describe(grants) || input.status !== current.status)) {
    throw forbidden('Свою роль и доступ меняет администратор.');
  }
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
      .bind(hash, salt, iterations, id), db.prepare('DELETE FROM password_requests WHERE user_id = ?').bind(id));
  }
  statements.push(
    db.prepare('DELETE FROM grants WHERE user_id = ?').bind(id),
    ...grants.map(g => db.prepare('INSERT INTO grants (user_id, permission, dept) VALUES (?, ?, ?)').bind(id, g.permission, g.dept)),
    // The company must never be left without an active administrator.
    guard(db, ACTIVE_ADMIN_EXISTS),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND ?').bind(id, accessChanged ? 1 : 0),
    // A switched-off person's unused link must not work either.
    db.prepare(`DELETE FROM access_links WHERE user_id = ? AND ? = 'disabled'`).bind(id, input.status),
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
      if (still && still.version !== input.baseVersion) throw conflict('Профиль уже изменён. Откройте его заново.');
      throw badRequest('Нельзя оставить систему без активного администратора.');
    }
    throw error;
  }
}

// ---------------- one-time links ----------------

/** A new link for `userId`; any earlier unused link of that person stops working. */
export async function createAccessLink(db: D1Database, actor: SessionUser, userId: string): Promise<AccessLink> {
  const target = await db.prepare('SELECT id, name, login, status FROM users WHERE id = ?').bind(userId)
    .first<{ id: string; name: string; login: string; status: string }>();
  if (!target) throw notFound('Пользователь не найден.');
  await assertMayManage(db, actor, userId, null);
  if (target.status !== 'active') throw badRequest('Доступ сотрудника отключён. Сначала включите его.');
  const token = randomHex(32);
  const expiresAt = Date.now() + LINK_TTL_MS;
  await db.batch([
    db.prepare('DELETE FROM access_links WHERE user_id = ?').bind(userId),
    // The link answers a "Забыли пароль?" request, if there was one.
    db.prepare('DELETE FROM password_requests WHERE user_id = ?').bind(userId),
    db.prepare('INSERT INTO access_links (token_hash, user_id, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), userId, expiresAt, actor.id, nowIso()),
    eventStatement(db, actor, 'user', userId, 'Ссылка для входа создана', `${target.name}; действует 7 дней, один раз`),
  ]);
  return { token, expiresAt, name: target.name, login: target.login };
}

const LINK_GONE = 'Ссылка не работает: её уже использовали, срок истёк или выдали новую. Попросите руководителя прислать ссылку ещё раз.';

async function findLink(db: D1Database, token: string) {
  const link = await db.prepare(
    `SELECT l.token_hash, l.user_id, u.name, u.login, u.status, u.password_scheme FROM access_links l JOIN users u ON u.id = l.user_id
     WHERE l.token_hash = ? AND l.used_at IS NULL AND l.expires_at > ?`,
  ).bind(await sha256Hex(token), Date.now()).first<{
    token_hash: string; user_id: string; name: string; login: string; status: string; password_scheme: string;
  }>();
  if (!link) throw notFound(LINK_GONE);
  if (link.status !== 'active') throw forbidden('Доступ отключён. Обратитесь к руководителю.');
  return link;
}

/** Public: who the link is for, so the page can greet the person and show their login. */
export async function accessLinkInfo(db: D1Database, token: string) {
  const link = await findLink(db, token);
  return { name: link.name, login: link.login, firstTime: link.password_scheme === 'none' };
}

/** Public: sets the password, uses up the link, ends other sessions and signs the person in. */
export async function setPasswordByLink(env: Env, requestUrl: string, input: z.infer<typeof accessPasswordSchema>) {
  const db = env.DB;
  const link = await findLink(db, input.token);
  const { hash, salt, iterations } = await hashPassword(input.password, env.AUTH_PEPPER);
  const sessionToken = randomHex(32);
  const now = Date.now();
  const actor: SessionUser = { id: link.user_id, login: link.login, name: link.name, avatar: null, grants: [] };
  try {
    await db.batch([
      db.prepare('UPDATE access_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
        .bind(nowIso(), link.token_hash, now),
      guard(db, 'SELECT changes() = 1'),
      db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_scheme = 'v2',
          auth_version = auth_version + 1, version = version + 1, updated_at = ? WHERE id = ? AND status = 'active'`)
        .bind(hash, salt, iterations, nowIso(), link.user_id),
      guard(db, 'SELECT changes() = 1'),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(link.user_id),
      db.prepare('DELETE FROM password_requests WHERE user_id = ?').bind(link.user_id),
      db.prepare('INSERT INTO sessions (token_hash, user_id, auth_version, expires_at, created_at) SELECT ?, id, auth_version, ?, ? FROM users WHERE id = ?')
        .bind(await sha256Hex(sessionToken), now + SESSION_TTL_MS, now, link.user_id),
      eventStatement(db, actor, 'user', link.user_id, 'Пароль задан по ссылке', null),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw notFound(LINK_GONE);
    throw error;
  }
  const avatar = await db.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(link.user_id).first<{ updated_at: string }>();
  return {
    me: { ...actor, avatar: avatar?.updated_at ?? null, grants: await loadGrants(db, link.user_id) },
    cookie: sessionCookie(requestUrl, sessionToken, SESSION_TTL_MS / 1000),
  };
}
