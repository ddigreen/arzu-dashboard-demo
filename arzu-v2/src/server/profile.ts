// A person's own profile: photo, own password, other devices, and "Забыли пароль?".
import type { z } from 'zod';
import { isAdmin } from '../shared/depts';
import type { profilePasswordSchema } from '../shared/schemas';
import { type Env, type SessionUser, badRequest, eventStatement, notFound, nowIso } from './core';
import { type PasswordRow, USER_WITH_AVATAR, countAttempt, currentSessionHash, passwordMatches } from './auth';
import { SESSION_TTL_MS, hashPassword, randomHex, sessionCookie, sha256Hex } from './security';

/** The phone shrinks the photo to 256×256 before upload; this only stops oversized files. */
export const AVATAR_MAX_BYTES = 300_000;
const REQUEST_REPEAT_MS = 30 * 60 * 1000;

/** Image type from the first bytes, never from what the browser claims. */
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function saveAvatar(db: D1Database, user: SessionUser, body: ArrayBuffer): Promise<{ avatar: string }> {
  const bytes = new Uint8Array(body);
  if (!bytes.length) throw badRequest('Выберите фото.');
  if (bytes.length > AVATAR_MAX_BYTES) throw badRequest('Фото слишком большое. Выберите другое.');
  const mime = sniffImage(bytes);
  if (!mime) throw badRequest('Подходят только фото в формате JPEG, PNG или WebP.');
  const at = nowIso();
  await db.prepare(`INSERT INTO avatars (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`)
    .bind(user.id, mime, body, at).run();
  return { avatar: at };
}

export async function deleteAvatar(db: D1Database, user: SessionUser) {
  await db.prepare('DELETE FROM avatars WHERE user_id = ?').bind(user.id).run();
}

export async function loadAvatar(db: D1Database, userId: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const row = await db.prepare('SELECT mime, data FROM avatars WHERE user_id = ?').bind(userId)
    .first<{ mime: string; data: ArrayBuffer | number[] }>();
  if (!row) throw notFound('Фото нет.');
  return { mime: row.mime, bytes: row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data) };
}

/** Own password: needs the current one; other devices are signed out, this one stays in. */
export async function changeOwnPassword(env: Env, request: Request, user: SessionUser, input: z.infer<typeof profilePasswordSchema>) {
  const db = env.DB;
  await countAttempt(db, 'password:' + user.id, 'Слишком много попыток. Подождите 15 минут.');
  const row = await db.prepare(`${USER_WITH_AVATAR} WHERE u.id = ?`).bind(user.id).first<PasswordRow>();
  if (!row || !(await passwordMatches(env, row, input.current))) throw badRequest('Текущий пароль указан неверно.');
  if (input.current === input.password) throw badRequest('Новый пароль совпадает с текущим.');
  const { hash, salt, iterations } = await hashPassword(input.password, env.AUTH_PEPPER);
  const token = randomHex(32);
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM login_attempts WHERE key = ?').bind('password:' + user.id),
    db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_scheme = 'v2',
        auth_version = auth_version + 1, version = version + 1, updated_at = ? WHERE id = ?`)
      .bind(hash, salt, iterations, nowIso(), user.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    db.prepare('INSERT INTO sessions (token_hash, user_id, auth_version, expires_at, created_at) SELECT ?, id, auth_version, ?, ? FROM users WHERE id = ?')
      .bind(await sha256Hex(token), now + SESSION_TTL_MS, now, user.id),
    db.prepare('DELETE FROM password_requests WHERE user_id = ?').bind(user.id),
    db.prepare('DELETE FROM access_links WHERE user_id = ?').bind(user.id),
    eventStatement(db, user, 'user', user.id, 'Пароль изменён самим сотрудником', null),
  ]);
  return sessionCookie(request.url, token, SESSION_TTL_MS / 1000);
}

/** "Выйти на других устройствах": every session of this person except the current one. */
export async function endOtherSessions(db: D1Database, request: Request, user: SessionUser): Promise<{ ended: number }> {
  const current = await currentSessionHash(request);
  const res = await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(user.id, current ?? '').run();
  return { ended: res.meta.changes ?? 0 };
}

/**
 * Public "Забыли пароль?": records a request the director or the administrator sees in «Сотрудники».
 * The answer never tells whether the login exists; a repeat within 30 minutes changes nothing.
 */
export async function requestPasswordReset(db: D1Database, loginRaw: string) {
  const login = loginRaw.trim().toLowerCase();
  const user = await db.prepare(`SELECT id, name FROM users WHERE login = ? AND status = 'active'`).bind(login)
    .first<{ id: string; name: string }>();
  if (!user) return;
  const now = new Date();
  await db.batch([
    db.prepare(`INSERT INTO password_requests (user_id, requested_at) VALUES (?, ?)
        ON CONFLICT(user_id) DO UPDATE SET requested_at = excluded.requested_at WHERE password_requests.requested_at < ?`)
      .bind(user.id, now.toISOString(), new Date(now.getTime() - REQUEST_REPEAT_MS).toISOString()),
    db.prepare(`INSERT INTO events (id, at, actor_id, actor_name, entity, entity_id, action, detail)
        SELECT ?, ?, NULL, ?, 'user', ?, 'Просит новый пароль («Забыли пароль?»)', NULL WHERE changes() > 0`)
      .bind('ev_' + randomHex(16), now.toISOString(), user.name, user.id),
  ]);
}

/** How many "Забыли пароль?" requests this manager can answer (the director cannot answer for administrators). */
export async function openRequests(db: D1Database, user: SessionUser): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM password_requests r JOIN users u ON u.id = r.user_id WHERE u.status = 'active'
     ${isAdmin(user.grants) ? '' : `AND NOT EXISTS (SELECT 1 FROM grants g WHERE g.user_id = u.id AND g.permission = 'admin')`}`,
  ).first<{ n: number }>();
  return row?.n ?? 0;
}
