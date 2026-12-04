import type { Grant } from '../shared/depts';
import { ApiError, type Env, type SessionUser, nowIso } from './core';
import { COOKIE, SESSION_TTL_MS, hashPassword, randomHex, readCookie, sessionCookie, sha256Hex, verifyPassword, verifyV17Password } from './security';

const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

export async function loadGrants(db: D1Database, userId: string): Promise<Grant[]> {
  const { results } = await db.prepare('SELECT permission, dept FROM grants WHERE user_id = ? ORDER BY permission, dept')
    .bind(userId).all<Grant>();
  return results;
}

export async function login(env: Env, request: Request, loginRaw: string, password: string) {
  const login = loginRaw.trim().toLowerCase();
  const now = Date.now();
  const key = 'login:' + login;
  const attempt = await env.DB.prepare(
    `INSERT INTO login_attempts (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start < ? THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start < ? THEN excluded.window_start ELSE window_start END
     RETURNING count`,
  ).bind(key, now, now - ATTEMPT_WINDOW_MS, now - ATTEMPT_WINDOW_MS).first<{ count: number }>();
  if ((attempt?.count ?? 0) > MAX_ATTEMPTS) {
    throw new ApiError(429, 'Слишком много попыток входа. Подождите 15 минут.');
  }
  const user = await env.DB.prepare('SELECT * FROM users WHERE login = ?').bind(login).first<{
    id: string; login: string; name: string; status: string; auth_version: number;
    password_hash: string; password_salt: string; password_iterations: number; password_scheme: 'v2' | 'v17' | 'none';
  }>();
  let ok = false;
  if (user?.password_scheme === 'v2') ok = await verifyPassword(password, env.AUTH_PEPPER, user);
  // A user moved from v17 signs in with the old password once; it is then stored the v2 way.
  else if (user?.password_scheme === 'v17') ok = await verifyV17Password(password, env.AUTH_PEPPER_V17 || env.AUTH_PEPPER, user);
  if (!user || !ok || user.status !== 'active') throw new ApiError(401, 'Неверный логин или пароль.');

  const token = randomHex(32);
  const upgrade = user.password_scheme === 'v17' ? await hashPassword(password, env.AUTH_PEPPER) : null;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, auth_version, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), user.id, user.auth_version, now + SESSION_TTL_MS, now),
    ...(upgrade ? [env.DB.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_scheme = 'v2'
       WHERE id = ? AND password_scheme = 'v17' AND password_hash = ?`,
    ).bind(upgrade.hash, upgrade.salt, upgrade.iterations, user.id, user.password_hash)] : []),
  ]);
  const me: SessionUser = { id: user.id, login: user.login, name: user.name, grants: await loadGrants(env.DB, user.id) };
  return { me, cookie: sessionCookie(request.url, token, SESSION_TTL_MS / 1000) };
}

export async function authenticate(env: Env, request: Request): Promise<SessionUser | null> {
  const token = readCookie(request.headers.get('cookie'), COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.login, u.name, u.status, u.auth_version, s.auth_version AS session_version, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
  ).bind(await sha256Hex(token)).first<{
    id: string; login: string; name: string; status: string; auth_version: number; session_version: number; expires_at: number;
  }>();
  if (!row || row.expires_at <= Date.now() || row.status !== 'active' || row.auth_version !== row.session_version) return null;
  return { id: row.id, login: row.login, name: row.name, grants: await loadGrants(env.DB, row.id) };
}

export async function logout(env: Env, request: Request) {
  const token = readCookie(request.headers.get('cookie'), COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  return sessionCookie(request.url, '', 0);
}

export const touch = nowIso;
