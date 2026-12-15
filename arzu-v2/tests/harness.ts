import { readFileSync, readdirSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { app } from '../src/server/app';
import type { Env } from '../src/server/core';
import { hashPassword } from '../src/server/security';
import type { Grant } from '../src/shared/depts';

export const PEPPER = 'test-pepper-0123456789abcdef';
export const PASSWORD = 'test-password-123';

function migrationStatements(): string[] {
  const dir = new URL('../migrations/', import.meta.url);
  const sql = readdirSync(dir).filter(f => f.endsWith('.sql')).sort().map(f => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  return sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    .split(';').map(s => s.trim()).filter(Boolean);
}

export interface Res<T = any> { status: number; body: T }

export class Client {
  cookie = '';
  constructor(private env: Env, public origin = 'http://localhost') {}

  async req<T = any>(method: string, path: string, data?: unknown): Promise<Res<T>> {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin: this.origin };
    if (this.cookie) headers.cookie = this.cookie;
    const response = await app.fetch(
      new Request('http://localhost/api' + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }),
      this.env,
    );
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const body = await response.json().catch(() => null);
    return { status: response.status, body: body as T };
  }
  /** Raw body (a photo upload) instead of JSON. */
  async send(method: string, path: string, data: BodyInit, contentType: string): Promise<Res> {
    const headers: Record<string, string> = { 'content-type': contentType, origin: this.origin };
    if (this.cookie) headers.cookie = this.cookie;
    const response = await app.fetch(new Request('http://localhost/api' + path, { method, headers, body: data }), this.env);
    return { status: response.status, body: response.headers.get('content-type')?.includes('json') ? await response.json() : new Uint8Array(await response.arrayBuffer()) };
  }
  async raw(path: string): Promise<Response> {
    return app.fetch(new Request('http://localhost/api' + path, { headers: this.cookie ? { cookie: this.cookie } : {} }), this.env);
  }
  get<T = any>(path: string) { return this.req<T>('GET', path); }
  post<T = any>(path: string, data: unknown = {}) { return this.req<T>('POST', path, data); }
  put<T = any>(path: string, data: unknown) { return this.req<T>('PUT', path, data); }
}

export async function createHarness() {
  // Real local D1 (SQLite in workerd), fresh and in memory for every test.
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.jsonc', persist: false, envFiles: [] });
  const db = proxy.env.DB;
  for (const statement of migrationStatements()) await db.prepare(statement).run();
  const env: Env = { DB: db, AUTH_PEPPER: PEPPER, APP_TIMEZONE: 'Asia/Almaty' };

  let n = 0;
  async function user(login: string, grants: Grant[], name = login): Promise<Client & { id: string }> {
    const id = `u_test_${++n}`;
    const { hash, salt, iterations } = await hashPassword(PASSWORD, PEPPER);
    const now = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).bind(id, login, name, hash, salt, iterations, now, now),
      ...grants.map(g => db.prepare('INSERT INTO grants (user_id, permission, dept) VALUES (?, ?, ?)').bind(id, g.permission, g.dept)),
    ]);
    const client = Object.assign(new Client(env), { id });
    const res = await client.post('/auth/login', { login, password: PASSWORD });
    if (res.status !== 200) throw new Error('login failed: ' + JSON.stringify(res.body));
    return client;
  }

  return { db, env, user, anonymous: () => new Client(env), dispose: () => proxy.dispose() };
}

let seq = 0;
export const mid = () => `mut-${Date.now()}-${++seq}`;
export const lid = () => `l${++seq}x${Math.random().toString(36).slice(2, 8)}`;
