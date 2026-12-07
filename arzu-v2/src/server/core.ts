import type { Grant } from '../shared/depts';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  AUTH_PEPPER: string;
  /** Secret of the old ARZU v17 site; needed only while moved users still have v17 password hashes. */
  AUTH_PEPPER_V17?: string;
  APP_TIMEZONE?: string;
}

export interface SessionUser {
  id: string;
  login: string;
  name: string;
  /** Version of the profile photo (its upload time), null when there is none. */
  avatar: string | null;
  grants: Grant[];
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };

export class ApiError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 429 | 503, message: string, public body?: Record<string, unknown>) {
    super(message);
  }
}

export const conflict = (message: string, body?: Record<string, unknown>) => new ApiError(409, message, body);
export const forbidden = (message = 'Недостаточно прав для этого действия.') => new ApiError(403, message);
export const badRequest = (message: string) => new ApiError(400, message);
export const notFound = (message = 'Не найдено.') => new ApiError(404, message);

export const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;

/**
 * Inserting NULL into _guard.ok violates NOT NULL and aborts the whole D1 batch.
 * Use after a conditional UPDATE: the batch rolls back unless that UPDATE matched.
 */
export function guard(db: D1Database, condition: string, ...args: unknown[]): D1PreparedStatement {
  return db.prepare(`INSERT INTO _guard (ok) SELECT NULL WHERE NOT (${condition})`).bind(...args);
}

export function isGuardFailure(error: unknown): boolean {
  return /_guard\.ok/.test(String((error as Error)?.message ?? error));
}

export function isUniqueFailure(error: unknown, fragment: string): boolean {
  const text = String((error as Error)?.message ?? error);
  return /UNIQUE constraint failed/i.test(text) && text.includes(fragment);
}

export async function logEvent(
  db: D1Database, actor: SessionUser | null, entity: string, entityId: string | null, action: string, detail: string | null,
): Promise<void> {
  await eventStatement(db, actor, entity, entityId, action, detail).run();
}

export function eventStatement(
  db: D1Database, actor: SessionUser | null, entity: string, entityId: string | null, action: string, detail: string | null,
): D1PreparedStatement {
  return db
    .prepare('INSERT INTO events (id, at, actor_id, actor_name, entity, entity_id, action, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId('ev'), nowIso(), actor?.id ?? null, actor?.name ?? null, entity, entityId, action, detail);
}
