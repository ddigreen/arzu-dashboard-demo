import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '../src/shared/dates';
import { Client, PASSWORD, createHarness, lid, mid } from './harness';

type H = Awaited<ReturnType<typeof createHarness>>;
let h: H;
let today: string;

beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.dispose();
});

async function team() {
  const admin = await h.user('admin', [{ permission: 'admin', dept: '*' }], 'Администратор');
  const director = await h.user('yernar', [{ permission: 'review', dept: '*' }], 'Ернар Отаров');
  const worker = await h.user('worker', [{ permission: 'enter', dept: 'production' }], 'Асан');
  const worker2 = await h.user('worker2', [{ permission: 'enter', dept: 'production' }], 'Марат');
  const finance = await h.user('finance', [{ permission: 'enter', dept: 'finance' }], 'Айгерим');
  today = (await worker.get('/me')).body.today;
  return { admin, director, worker, worker2, finance };
}

async function product(client: Client, mgPerPiece: number | null = 300_000, name = 'Печенье овсяное') {
  const res = await client.post('/items', {
    kind: 'finished', name, variant: mgPerPiece ? `${mgPerPiece / 1000} г` : null, sku: null, mgPerPiece,
    units: [{ unit: 'кор.', piecesPerUnit: 20 }],
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number };
}

const productionData = (itemId: string, qty: number | null, extra: Record<string, unknown> = {}) => ({
  noActivity: false, note: null, defectPieces: 2, rawUsedG: 45_000,
  lines: [{ id: 'line1', itemId, unit: 'кор.', qty }], ...extra,
});

async function draft(client: Client, dept: string, date: string, data: unknown, baseVersion = 0, clientMutationId = mid()) {
  return client.put(`/days/${dept}/${date}/draft`, { baseVersion, clientMutationId, data });
}

async function approvedProduction(t: Awaited<ReturnType<typeof team>>, date: string, itemId: string, qty: number) {
  const d = await draft(t.worker, 'production', date, productionData(itemId, qty));
  expect(d.status).toBe(200);
  const s = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
  expect(s.status).toBe(200);
  const a = await t.director.post(`/reports/${d.body.id}/approve`, { baseVersion: s.body.version });
  expect(a.status).toBe(200);
  return a.body;
}

describe('authentication', () => {
  it('logs in, rejects wrong passwords, logs out and refuses foreign origins', async () => {
    const t = await team();
    const anon = h.anonymous();
    expect((await anon.post('/auth/login', { login: 'worker', password: 'wrong-password' })).status).toBe(401);
    expect((await anon.get('/me')).status).toBe(401);
    expect((await anon.post('/auth/login', { login: 'WORKER', password: PASSWORD })).status).toBe(200);
    expect((await anon.get('/me')).body.user.name).toBe('Асан');
    const evil = new Client(h.env, 'https://evil.example');
    evil.cookie = anon.cookie;
    expect((await evil.post('/auth/logout')).status).toBe(403);
    await anon.post('/auth/logout');
    expect((await anon.get('/me')).status).toBe(401);
    void t;
  });

  it('revokes sessions when an administrator changes access', async () => {
    const t = await team();
    const users = (await t.admin.get('/users')).body as Array<{ id: string; login: string; version: number; grants: unknown[] }>;
    const w = users.find(u => u.login === 'worker')!;
    const res = await t.admin.put(`/users/${w.id}`, {
      baseVersion: w.version, login: 'worker', name: 'Асан', status: 'active', password: null,
      grants: [{ permission: 'enter', dept: 'finance' }],
    });
    expect(res.status).toBe(200);
    expect((await t.worker.get('/me')).status).toBe(401);
  });

  it('never leaves the company without an active administrator', async () => {
    const t = await team();
    const users = (await t.admin.get('/users')).body as Array<{ id: string; login: string; version: number }>;
    const a = users.find(u => u.login === 'admin')!;
    const res = await t.admin.put(`/users/${a.id}`, {
      baseVersion: a.version, login: 'admin', name: 'Администратор', status: 'disabled', password: null,
      grants: [{ permission: 'admin', dept: '*' }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/администратора/);
  });
});

describe('people and access', () => {
  type Row = { id: string; login: string; name: string; version: number; status: string; hasPassword: boolean; grants: unknown[] };
  const find = async (c: Client, login: string) => ((await c.get('/users')).body as Row[]).find(u => u.login === login)!;
  const edit = (u: Row, change: Partial<{ status: string; grants: unknown[]; password: string | null }>) => ({
    baseVersion: u.version, name: u.name, login: u.login, status: u.status, grants: u.grants, password: null, ...change,
  });

  it('lets the director add people with a one-time link and change roles, but not touch administrators', async () => {
    const t = await team();
    const created = await t.director.post('/users', { name: 'Новый кладовщик', login: 'new.sklad', password: null, grants: [{ permission: 'enter', dept: 'warehouse' }] });
    expect(created.status).toBe(201);
    const fresh = await find(t.director, 'new.sklad');
    expect(fresh).toMatchObject({ status: 'active', hasPassword: false });
    expect((await h.anonymous().post('/auth/login', { login: 'new.sklad', password: 'anything-at-all' })).status).toBe(401);

    const link = await t.director.post(`/users/${created.body.id}/link`);
    expect(link.status).toBe(201);
    expect(link.body).toMatchObject({ name: 'Новый кладовщик', login: 'new.sklad' });
    const anon = h.anonymous();
    expect((await anon.post('/access/info', { token: link.body.token })).body).toEqual({ name: 'Новый кладовщик', login: 'new.sklad', firstTime: true });
    expect((await anon.post('/access/password', { token: link.body.token, password: 'short' })).status).toBe(400);
    const set = await anon.post('/access/password', { token: link.body.token, password: 'sklad-password-1' });
    expect(set.status).toBe(200);
    expect(set.body.user.grants).toEqual([{ permission: 'enter', dept: 'warehouse' }]);
    expect((await anon.get('/me')).status).toBe(200); // signed in right away
    expect((await h.anonymous().post('/access/password', { token: link.body.token, password: 'sklad-password-2' })).status).toBe(404); // one time only
    expect((await h.anonymous().post('/auth/login', { login: 'new.sklad', password: 'sklad-password-1' })).status).toBe(200);

    // Roles of ordinary staff: yes. Administrator rights, administrators and the director's own role: no.
    const worker = await find(t.director, 'worker');
    expect((await t.director.put(`/users/${worker.id}`, edit(worker, { grants: [{ permission: 'enter', dept: 'finance' }] }))).status).toBe(200);
    expect((await t.director.post('/users', { name: 'Ещё админ', login: 'admin2', password: null, grants: [{ permission: 'admin', dept: '*' }] })).status).toBe(403);
    const admin = await find(t.director, 'admin');
    expect((await t.director.put(`/users/${admin.id}`, edit(admin, { status: 'disabled' }))).status).toBe(403);
    expect((await t.director.post(`/users/${admin.id}/link`)).status).toBe(403);
    const self = await find(t.director, 'yernar');
    expect((await t.director.put(`/users/${self.id}`, edit(self, { grants: [{ permission: 'review', dept: 'production' }] }))).status).toBe(403);
    expect((await t.director.put(`/users/${self.id}`, edit(self, { status: 'disabled' }))).status).toBe(403);
    // A department reviewer is not the director.
    const finReviewer = await h.user('fin-review', [{ permission: 'review', dept: 'finance' }]);
    expect((await finReviewer.get('/users')).status).toBe(403);
  });

  it('a new link replaces the old one, resets a forgotten password and stops working for a disabled person', async () => {
    const t = await team();
    const worker = await find(t.admin, 'worker');
    const first = await t.admin.post(`/users/${worker.id}/link`);
    const second = await t.admin.post(`/users/${worker.id}/link`);
    expect((await h.anonymous().post('/access/info', { token: first.body.token })).status).toBe(404);
    expect((await h.anonymous().post('/access/info', { token: second.body.token })).body.firstTime).toBe(false);
    expect((await h.anonymous().post('/access/password', { token: second.body.token, password: 'brand-new-pass-1' })).status).toBe(200);
    expect((await t.worker.get('/me')).status).toBe(401); // the old session ends
    expect((await h.anonymous().post('/auth/login', { login: 'worker', password: PASSWORD })).status).toBe(401);
    expect((await h.anonymous().post('/auth/login', { login: 'worker', password: 'brand-new-pass-1' })).status).toBe(200);

    const worker2 = await find(t.admin, 'worker2');
    const pending = await t.admin.post(`/users/${worker2.id}/link`);
    expect((await t.admin.put(`/users/${worker2.id}`, edit(worker2, { status: 'disabled' }))).status).toBe(200);
    expect((await h.anonymous().post('/access/info', { token: pending.body.token })).status).toBe(404);
    expect((await t.admin.post(`/users/${worker2.id}/link`)).status).toBe(400);

    const finance = await find(t.admin, 'finance');
    const old = await t.admin.post(`/users/${finance.id}/link`);
    await h.db.prepare('UPDATE access_links SET expires_at = 0').run();
    expect((await h.anonymous().post('/access/password', { token: old.body.token, password: 'too-late-pass-1' })).status).toBe(404);
    expect((await h.anonymous().post('/access/info', { token: 'not-a-token' })).status).toBe(400);
  });
});

describe('own profile and forgotten passwords', () => {
  const jpeg = (size = 2000) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };

  it('keeps a profile photo: only real images, small enough, visible to colleagues, removable', async () => {
    const t = await team();
    expect((await t.worker.send('PUT', '/profile/avatar', new TextEncoder().encode('<svg>no</svg>'), 'image/svg+xml')).status).toBe(400);
    expect((await t.worker.send('PUT', '/profile/avatar', jpeg(400_000), 'image/jpeg')).status).toBe(400);
    const saved = await t.worker.send('PUT', '/profile/avatar', jpeg(), 'image/jpeg');
    expect(saved.status).toBe(200);
    const me = (await t.worker.get('/me')).body.user;
    expect(me.avatar).toBe(saved.body.avatar);
    const photo = await t.director.raw(`/avatars/${me.id}?v=${encodeURIComponent(me.avatar)}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');
    expect(photo.headers.get('cache-control')).toContain('max-age');
    expect((await photo.arrayBuffer()).byteLength).toBe(2000);
    expect((await h.anonymous().raw(`/avatars/${me.id}`)).status).toBe(401);
    const list = (await t.admin.get('/users')).body as Array<{ login: string; avatar: string | null }>;
    expect(list.find(u => u.login === 'worker')?.avatar).toBe(me.avatar);
    expect((await t.worker.send('DELETE', '/profile/avatar', '', 'application/json')).status).toBe(200);
    expect((await t.worker.get('/me')).body.user.avatar).toBeNull();
    expect((await t.director.raw(`/avatars/${me.id}`)).status).toBe(404);
  });

  it('changes the own password with the current one and signs out other devices only', async () => {
    const t = await team();
    const phone = new Client(h.env);
    expect((await phone.post('/auth/login', { login: 'worker', password: PASSWORD })).status).toBe(200);
    expect((await t.worker.post('/profile/password', { current: 'wrong-password', password: 'new-password-77' })).status).toBe(400);
    expect((await t.worker.post('/profile/password', { current: PASSWORD, password: 'short' })).status).toBe(400);
    expect((await t.worker.post('/profile/password', { current: PASSWORD, password: 'new-password-77' })).status).toBe(200);
    expect((await t.worker.get('/me')).status).toBe(200); // this device stays signed in
    expect((await phone.get('/me')).status).toBe(401); // the other one is signed out
    expect((await h.anonymous().post('/auth/login', { login: 'worker', password: PASSWORD })).status).toBe(401);
    expect((await h.anonymous().post('/auth/login', { login: 'worker', password: 'new-password-77' })).status).toBe(200);
  });

  it('"выйти на других устройствах" keeps the current one', async () => {
    const t = await team();
    const phone = new Client(h.env);
    await phone.post('/auth/login', { login: 'finance', password: PASSWORD });
    expect((await t.finance.post('/profile/sessions/end-others')).body).toEqual({ ended: 1 });
    expect((await phone.get('/me')).status).toBe(401);
    expect((await t.finance.get('/me')).status).toBe(200);
  });

  it('"Забыли пароль?" asks the director, never tells whether a login exists, and goes away with the link', async () => {
    const t = await team();
    expect((await h.anonymous().post('/auth/forgot', { login: 'nobody-here' })).body).toEqual({ ok: true });
    expect((await h.anonymous().post('/auth/forgot', { login: 'Worker' })).body).toEqual({ ok: true });
    expect((await t.director.get('/pulse')).body.requests).toBe(1);
    expect((await t.worker.get('/pulse')).body.requests).toBe(0);
    const list = (await t.director.get('/users')).body as Array<{ id: string; login: string; resetRequestedAt: string | null }>;
    const worker = list.find(u => u.login === 'worker')!;
    expect(worker.resetRequestedAt).not.toBeNull();
    // A repeat within half an hour changes nothing (no flood of requests).
    await h.anonymous().post('/auth/forgot', { login: 'worker' });
    const again = ((await t.director.get('/users')).body as typeof list).find(u => u.login === 'worker')!;
    expect(again.resetRequestedAt).toBe(worker.resetRequestedAt);
    // The director answers with a link: the request is closed.
    expect((await t.director.post(`/users/${worker.id}/link`)).status).toBe(201);
    expect((await t.director.get('/pulse')).body.requests).toBe(0);
    // The director does not see requests of administrators (only an administrator can answer them).
    await h.anonymous().post('/auth/forgot', { login: 'admin' });
    expect((await t.director.get('/pulse')).body.requests).toBe(0);
    expect((await t.admin.get('/pulse')).body.requests).toBe(1);
  });
});

describe('faster daily reports and the day status', () => {
  const jpeg = (size = 3000) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };

  it('attaches up to three photos while the report is editable; readers see them; a correction keeps them', async () => {
    const t = await team();
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const id = d.body.id as string;
    expect((await t.worker.send('PUT', `/reports/${id}/photos`, new TextEncoder().encode('not an image'), 'image/jpeg')).status).toBe(400);
    expect((await t.finance.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg')).status).toBe(403);
    const first = await t.worker.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg');
    expect(first.status).toBe(201);
    await t.worker2.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg'); // anyone entering production
    await t.worker.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg');
    expect((await t.worker.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg')).status).toBe(400); // fourth
    const day = (await t.director.get(`/days/production/${today}`)).body;
    expect(day.open.photos).toHaveLength(3);
    const photo = await t.director.raw(`/photos/${first.body.id}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');
    expect((await t.finance.raw(`/photos/${first.body.id}`)).status).toBe(404); // finance cannot read production
    expect((await t.worker.send('DELETE', `/photos/${first.body.id}`, '', 'application/json')).status).toBe(200);
    // Submitted: photos are fixed until the report comes back.
    const s = await t.worker.post(`/reports/${id}/submit`, { baseVersion: d.body.version });
    expect((await t.worker.send('PUT', `/reports/${id}/photos`, jpeg(), 'image/jpeg')).status).toBe(400);
    await t.director.post(`/reports/${id}/approve`, { baseVersion: s.body.version });
    const corr = await t.worker.post(`/days/production/${today}/correction`, { reason: 'Пересчитали коробки' });
    expect(corr.body.photos).toHaveLength(2);
    expect(corr.body.photos[0].id).not.toBe(day.open.photos[1].id); // copies, not the same rows
  });

  it('"как в прошлый раз" takes the latest real report before the date, skipping days without work', async () => {
    const t = await team();
    const item = await product(t.director);
    await approvedProduction(t, addDays(today, -3), item.id, 5);
    await draft(t.worker, 'production', addDays(today, -1), { noActivity: true, note: null, defectPieces: 0, rawUsedG: 0, lines: [] });
    const prev = (await t.worker.get(`/days/production/${today}/previous`)).body.report;
    expect(prev.date).toBe(addDays(today, -3));
    expect(prev.lines[0]).toMatchObject({ itemId: item.id, unit: 'кор.', qty: 5 });
    expect((await t.worker.get(`/days/production/${addDays(today, -3)}/previous`)).body.report).toBeNull();
    expect((await t.finance.get(`/days/production/${today}/previous`)).status).toBe(403);
  });

  it('reminds only employees of their own daily reports until submitted and after a return', async () => {
    const t = await team();
    const reminder = async (client: Client) => (await client.get('/pulse')).body.reminders;
    expect(await reminder(t.worker)).toEqual([{ dept: 'production', status: 'missing' }]);
    expect(await reminder(t.finance)).toEqual([{ dept: 'finance', status: 'missing' }]);
    expect(await reminder(t.director)).toEqual([]);
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 2));
    expect(await reminder(t.worker2)).toEqual([{ dept: 'production', status: 'draft' }]);
    const submitted = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(await reminder(t.worker2)).toEqual([]);
    expect(await reminder(t.finance)).toEqual([{ dept: 'finance', status: 'missing' }]);
    const returned = await t.director.post(`/reports/${d.body.id}/return`, { baseVersion: submitted.body.version, reason: 'Проверьте брак' });
    expect(await reminder(t.worker)).toEqual([{ dept: 'production', status: 'returned' }]);
    const resubmitted = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: returned.body.version });
    await t.director.post(`/reports/${d.body.id}/approve`, { baseVersion: resubmitted.body.version });
    expect(await reminder(t.worker)).toEqual([]);
    const correction = await t.worker.post(`/days/production/${today}/correction`, { reason: 'Уточняем количество' });
    const corrected = await t.worker.post(`/reports/${correction.body.id}/submit`, { baseVersion: correction.body.version });
    await t.director.post(`/reports/${correction.body.id}/return`, { baseVersion: corrected.body.version, reason: 'Уточните ещё раз' });
    expect(await reminder(t.worker)).toEqual([{ dept: 'production', status: 'returned' }]);
  });

  it('shows the director who has not submitted today, with the people responsible', async () => {
    const t = await team();
    const item = await product(t.director);
    expect((await t.worker.get(`/day-status?date=${today}`)).status).toBe(403);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 2));
    let st = (await t.director.get(`/day-status?date=${today}`)).body;
    const by = (x: typeof st) => Object.fromEntries(x.depts.map((r: { dept: string }) => [r.dept, r]));
    expect(by(st).production).toMatchObject({ status: 'draft', author: 'Асан', responsible: ['Асан', 'Марат'] });
    expect(by(st).finance).toMatchObject({ status: 'missing', responsible: ['Айгерим'] });
    expect(by(st).warehouse).toMatchObject({ status: 'missing', responsible: [] });
    await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    st = (await t.director.get(`/day-status?date=${today}`)).body;
    expect(by(st).production.status).toBe('submitted');
    // A finance reviewer sees only finance.
    const finReviewer = await h.user('fin-review', [{ permission: 'review', dept: 'finance' }]);
    expect((await finReviewer.get(`/day-status?date=${today}`)).body.depts.map((r: { dept: string }) => r.dept)).toEqual(['finance']);
  });
});

describe('permissions', () => {
  it('limits every action to the right department and role', async () => {
    const t = await team();
    const item = await product(t.director);
    // Finance staff cannot touch production; production staff cannot review.
    expect((await draft(t.finance, 'production', today, productionData(item.id, 5))).status).toBe(403);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const s = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect((await t.worker.post(`/reports/${d.body.id}/approve`, { baseVersion: s.body.version })).status).toBe(403);
    // A finance-only reviewer cannot approve production.
    const finReviewer = await h.user('fin-review', [{ permission: 'review', dept: 'finance' }]);
    expect((await finReviewer.post(`/reports/${d.body.id}/approve`, { baseVersion: s.body.version })).status).toBe(403);
    // The administrator manages people, not reports or metrics.
    expect((await t.admin.get(`/days/production/${today}`)).status).toBe(403);
    expect((await t.admin.get(`/metrics?from=${today}&to=${today}`)).status).toBe(403);
    // Staff see their own department only.
    expect((await t.worker.get(`/days/finance/${today}`)).status).toBe(403);
    expect((await t.worker.get('/users')).status).toBe(403);
  });

  it('lets managers manage the catalog while employees can only view their items', async () => {
    const t = await team();
    const own = await product(t.director);
    expect((await t.worker.post('/items', {
      kind: 'finished', name: 'Новая продукция', variant: null, sku: null, mgPerPiece: null, units: [],
    })).status).toBe(403);
    expect((await t.worker.post('/items', {
      kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, units: [],
    })).status).toBe(403);
    const warehouse = await h.user('warehouse', [{ permission: 'enter', dept: 'warehouse' }]);
    const sales = await h.user('sales', [{ permission: 'enter', dept: 'sales' }]);
    expect((await warehouse.post('/items', {
      kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, units: [],
    })).status).toBe(403);
    expect((await sales.post('/items', {
      kind: 'finished', name: 'Новая продукция', variant: null, sku: null, mgPerPiece: null, units: [],
    })).status).toBe(403);
    expect((await t.worker.put(`/items/${own.id}`, {
      baseVersion: 1, kind: 'finished', name: 'X', variant: null, sku: null, mgPerPiece: null, units: [], status: 'active',
    })).status).toBe(403);
    expect((await t.worker.get('/items')).body.some((item: { id: string }) => item.id === own.id)).toBe(true);
    expect((await t.admin.post('/items', {
      kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, units: [],
    })).status).toBe(201);
    expect((await t.finance.get('/items')).body).toEqual([]);
  });

  it('rejects reports for future dates', async () => {
    const t = await team();
    const item = await product(t.director);
    const res = await draft(t.worker, 'production', addDays(today, 1), productionData(item.id, 1));
    expect(res.status).toBe(400);
  });
});

describe('production slice', () => {
  it('computes pieces and weight on the server and ignores client-sent totals', async () => {
    const t = await team();
    const item = await product(t.director);
    const data = productionData(item.id, 5);
    (data.lines[0] as Record<string, unknown>).pieces = 999_999;
    (data.lines[0] as Record<string, unknown>).weightMg = 1;
    const res = await draft(t.worker, 'production', today, data);
    expect(res.status).toBe(200);
    expect(res.body.lines[0]).toMatchObject({ qty: 5, piecesPerUnit: 20, pieces: 100, mgPerPiece: 300_000, weightMg: 30_000_000 });
    expect(res.body.totals).toMatchObject({ pieces: 100, weightMg: 30_000_000, piecesWithoutWeight: 0 });
  });

  it('accepts incomplete drafts but refuses to submit them', async () => {
    const t = await team();
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, null, { defectPieces: null }));
    expect(d.status).toBe(200);
    const s = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(s.status).toBe(400);
    expect(s.body.error).toMatch(/количество/);
    expect(s.body.error).toMatch(/брак/i);
  });

  it.each(['кор.', 'гофр.'])('saves production packaging %s with a per-report factor and uses approved totals', async unit => {
    const t = await team();
    const item = await t.director.post('/items', {
      kind: 'finished', name: 'Лапша', variant: null, sku: null, mgPerPiece: 300_000, units: [],
    });
    expect(item.status).toBe(201);
    const data = productionData(item.body.id, 5, {
      lines: [{ id: 'line1', itemId: item.body.id, unit, qty: 5, piecesPerUnit: 24 }],
    });
    for (const piecesPerUnit of [0, 1_000_001]) {
      const invalid = await draft(t.worker, 'production', today, productionData(item.body.id, 5, {
        lines: [{ id: 'line1', itemId: item.body.id, unit, qty: 5, piecesPerUnit }],
      }));
      expect(invalid.status).toBe(400);
    }
    let d = await draft(t.worker, 'production', today, productionData(item.body.id, null, {
      lines: [{ id: 'line1', itemId: item.body.id, unit, qty: null, piecesPerUnit: null }],
    }));
    expect(d.status).toBe(200);
    d = await draft(t.worker, 'production', today, productionData(item.body.id, 5, {
      lines: [{ id: 'line1', itemId: item.body.id, unit, qty: 5, piecesPerUnit: null }],
    }), d.body.version);
    expect(d.status).toBe(200);
    const day = await t.worker.get(`/days/production/${today}`);
    expect(day.body.open.lines[0]).toMatchObject({ qty: 5, piecesPerUnit: null, pieces: null, weightMg: null });
    const incomplete = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.error).toContain('пачек в коробке');
    d = await draft(t.worker, 'production', today, data, d.body.version);
    expect(d.status).toBe(200);
    expect(d.body.lines[0]).toMatchObject({ qty: 5, piecesPerUnit: 24, pieces: 120, weightMg: 36_000_000 });
    d = await draft(t.worker, 'production', today, productionData(item.body.id, 6, {
      lines: [{ id: 'line1', itemId: item.body.id, unit, qty: 6 }],
    }), d.body.version);
    expect(d.body.lines[0]).toMatchObject({ qty: 6, piecesPerUnit: 24, pieces: 144 });
    const submitted = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    await t.director.post(`/reports/${d.body.id}/approve`, { baseVersion: submitted.body.version });
    expect((await t.director.get(`/metrics?from=${today}&to=${today}`)).body.production.produced).toBe(144);
    const correction = await t.worker.post(`/days/production/${today}/correction`, { reason: 'Уточнение упаковки' });
    const corrected = await draft(t.worker, 'production', today, productionData(item.body.id, 6, {
      lines: [{ id: 'line1', itemId: item.body.id, unit, qty: 6, piecesPerUnit: 30 }],
    }), correction.body.version);
    expect(corrected.body.lines[0]).toMatchObject({ piecesPerUnit: 30, pieces: 180 });
    expect((await t.director.get(`/metrics?from=${today}&to=${today}`)).body.production.produced).toBe(144);
    const sent = await t.worker.post(`/reports/${corrected.body.id}/submit`, { baseVersion: corrected.body.version });
    await t.director.post(`/reports/${sent.body.id}/approve`, { baseVersion: sent.body.version });
    expect((await t.director.get(`/metrics?from=${today}&to=${today}`)).body.production.produced).toBe(180);
  });

  it('counts only approved reports, keeps snapshots after catalog edits', async () => {
    const t = await team();
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const s = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    let m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body;
    expect(m.production.produced).toBeNull();
    expect(m.production.coverage.approved).toBe(0);

    await t.director.post(`/reports/${d.body.id}/approve`, { baseVersion: s.body.version });
    m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body;
    expect(m.production.produced).toBe(100);
    expect(m.production.weightKnownMg).toBe(30_000_000);
    expect(m.production.defect).toBe(2);

    const current = (await t.director.get('/items')).body.find((i: { id: string }) => i.id === item.id);
    const upd = await t.director.put(`/items/${item.id}`, {
      baseVersion: current.version, kind: 'finished', name: 'Печенье овсяное', variant: '400 г', sku: null,
      mgPerPiece: 400_000, units: [{ unit: 'кор.', piecesPerUnit: 20 }], status: 'active',
    });
    expect(upd.status).toBe(200);
    m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body;
    expect(m.production.weightKnownMg).toBe(30_000_000);
  });

  it('shows missing days as gaps and reports coverage', async () => {
    const t = await team();
    const item = await product(t.director);
    const yesterday = addDays(today, -1);
    await approvedProduction(t, yesterday, item.id, 3);
    const m = (await t.director.get(`/metrics?from=${addDays(today, -2)}&to=${today}`)).body;
    expect(m.production.coverage).toMatchObject({ expected: 3, approved: 1 });
    expect(m.production.days.map((d: { produced: number | null }) => d.produced)).toEqual([null, 60, null]);
  });
});

describe('concurrency: per-report versions, no global revision', () => {
  it('lets different departments save at the same moment without conflicts', async () => {
    const t = await team();
    const item = await product(t.director);
    const op = { id: 'op1', direction: 'in', amountTiyn: 150_000_00, purpose: 'Оплата', counterparty: 'ТОО Клиент', isOpex: false };
    const results = await Promise.all([
      draft(t.worker, 'production', today, productionData(item.id, 5)),
      draft(t.finance, 'finance', today, { noActivity: false, note: null, operations: [op] }),
      t.director.post('/items', { kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, units: [] }),
    ]);
    expect(results.map(r => r.status)).toEqual([200, 200, 201]);
    // Production keeps saving with its own report version, untouched by others' writes.
    const next = await draft(t.worker, 'production', today, productionData(item.id, 6), results[0].body.version);
    expect(next.status).toBe(200);
  });

  it('detects a real conflict inside one report and writes nothing partial', async () => {
    const t = await team();
    const item = await product(t.director);
    const first = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const v = first.body.version;
    const [a, b] = await Promise.all([
      draft(t.worker, 'production', today, productionData(item.id, 7), v),
      draft(t.worker2, 'production', today, productionData(item.id, 9), v),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    const winner = a.status === 200 ? a : b;
    expect(loser.body.current.version).toBe(winner.body.version);
    const day = (await t.worker.get(`/days/production/${today}`)).body;
    expect(day.open.lines).toHaveLength(1);
    expect(day.open.lines[0].qty).toBe(winner.body.lines[0].qty);
  });

  it('treats a retried save (lost response) as success, not a conflict', async () => {
    const t = await team();
    const item = await product(t.director);
    const id = mid();
    const first = await draft(t.worker, 'production', today, productionData(item.id, 5), 0, id);
    const retry = await draft(t.worker, 'production', today, productionData(item.id, 5), 0, id);
    expect(retry.status).toBe(200);
    expect(retry.body.version).toBe(first.body.version);
  });
});

describe('finance slice', () => {
  it('validates operations, separates transfers and derives the cash balance', async () => {
    const t = await team();
    const yesterday = addDays(today, -1);
    const ops = [
      { id: lid(), direction: 'in', amountTiyn: 500_000_00, purpose: 'Оплата за товар', counterparty: '', isOpex: false },
    ];
    const d = await draft(t.finance, 'finance', yesterday, { noActivity: false, note: null, operations: ops });
    expect(d.status).toBe(200);
    const bad = await t.finance.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/плательщика/);

    const fixed = await draft(t.finance, 'finance', yesterday, {
      noActivity: false, note: null, operations: [
        { ...ops[0], counterparty: 'ТОО Магнум' },
        { id: lid(), direction: 'out', amountTiyn: 120_000_00, purpose: 'Аренда цеха', counterparty: null, isOpex: true },
        { id: lid(), direction: 'transfer', amountTiyn: 300_000_00, purpose: 'Касса → банк', counterparty: null, isOpex: false },
      ],
    }, d.body.version);
    const s = await t.finance.post(`/reports/${fixed.body.id}/submit`, { baseVersion: fixed.body.version });
    expect(s.status).toBe(200);
    await t.director.post(`/reports/${s.body.id}/approve`, { baseVersion: s.body.version });

    let m = (await t.director.get(`/metrics?from=${yesterday}&to=${yesterday}`)).body.finance;
    expect(m).toMatchObject({ inflowTiyn: 500_000_00, outflowTiyn: 120_000_00, opexTiyn: 120_000_00, transferTiyn: 300_000_00 });
    expect(m.balance.valueTiyn).toBeNull();
    expect(m.balance.reason).toMatch(/начальный остаток/);

    expect((await t.director.put('/settings/opening', { date: yesterday, amountTiyn: 1_000_000_00 })).status).toBe(200);
    m = (await t.director.get(`/metrics?from=${yesterday}&to=${yesterday}`)).body.finance;
    expect(m.balance.valueTiyn).toBe(1_000_000_00 + 500_000_00 - 120_000_00);
    // Today has no approved finance report yet: the balance at today's end is unknown, not carried silently.
    m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body.finance;
    expect(m.balance.valueTiyn).toBeNull();
    expect(m.inflowTiyn).toBeNull();
  });
});

describe('corrections of approved reports', () => {
  it('creates a new revision, re-reviews it and supersedes the old one', async () => {
    const t = await team();
    const item = await product(t.director);
    const approved = await approvedProduction(t, today, item.id, 5);
    // Approved data cannot be edited directly.
    expect((await draft(t.worker, 'production', today, productionData(item.id, 6), approved.version)).status).toBe(409);
    expect((await t.worker.post(`/days/production/${today}/correction`, { reason: '' })).status).toBe(400);

    const corr = await t.worker.post(`/days/production/${today}/correction`, { reason: 'Пересчитали коробки на складе' });
    expect(corr.status).toBe(201);
    expect(corr.body).toMatchObject({ revisionNo: 2, status: 'draft', supersedesId: approved.id });
    expect(corr.body.lines[0]).toMatchObject({ qty: 5, pieces: 100 });

    const edited = await draft(t.worker, 'production', today, productionData(item.id, 4), corr.body.version);
    expect(edited.status).toBe(200);
    // Until the correction is approved, metrics still show the approved revision.
    let m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body;
    expect(m.production.produced).toBe(100);

    const s = await t.worker.post(`/reports/${edited.body.id}/submit`, { baseVersion: edited.body.version });
    await t.director.post(`/reports/${s.body.id}/approve`, { baseVersion: s.body.version });
    m = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body;
    expect(m.production.produced).toBe(80);
    const old = (await t.director.get(`/reports/${approved.id}`)).body;
    expect(old.status).toBe('superseded');

    const historyRes = (await t.director.get(`/days/production/${today}/history`)).body as Array<{ action: string }>;
    expect(historyRes.map(e => e.action)).toEqual([
      'Черновик создан', 'Отправлен на проверку', 'Подтверждён', 'Начато исправление подтверждённого отчёта',
      'Исправление отправлено на проверку', 'Исправление подтверждено, прежняя версия заменена',
    ]);
  });

  it('returns a report with a mandatory reason and lets the author fix it', async () => {
    const t = await team();
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const s = await t.worker.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect((await t.director.post(`/reports/${s.body.id}/return`, { baseVersion: s.body.version, reason: '' })).status).toBe(400);
    const r = await t.director.post(`/reports/${s.body.id}/return`, { baseVersion: s.body.version, reason: 'Проверьте брак' });
    expect(r.body).toMatchObject({ status: 'returned', returnReason: 'Проверьте брак' });
    const fix = await draft(t.worker, 'production', today, productionData(item.id, 5, { defectPieces: 1 }), r.body.version);
    expect(fix.status).toBe(200);
    expect((await t.worker.post(`/reports/${fix.body.id}/submit`, { baseVersion: fix.body.version })).status).toBe(200);
    const queue = (await t.director.get('/review-queue')).body;
    expect(queue).toHaveLength(1);
    expect((await t.director.get('/pulse')).body.queue).toBe(1);
  });
});

describe('atomic guard', () => {
  it('rolls back the whole batch when a versioned update matched nothing', async () => {
    const { guard, isGuardFailure } = await import('../src/server/core');
    const t = await team();
    const item = await product(t.director);
    const d = await draft(t.worker, 'production', today, productionData(item.id, 5));
    const db = h.db;
    let error: unknown = null;
    try {
      await db.batch([
        db.prepare('UPDATE reports SET note = ? WHERE id = ? AND version = ?').bind('stale write', d.body.id, 999),
        guard(db, 'SELECT changes() = 1'),
        db.prepare('DELETE FROM production_lines WHERE report_id = ?').bind(d.body.id),
      ]);
    } catch (e) { error = e; }
    expect(isGuardFailure(error)).toBe(true);
    const lines = await db.prepare('SELECT COUNT(*) AS n FROM production_lines WHERE report_id = ?').bind(d.body.id).first<{ n: number }>();
    expect(lines?.n).toBe(1);

    // And it lets the batch through when the update did match.
    await db.batch([
      db.prepare('UPDATE reports SET note = ? WHERE id = ? AND version = ?').bind('ok', d.body.id, d.body.version),
      guard(db, 'SELECT changes() = 1'),
    ]);
    const note = await db.prepare('SELECT note FROM reports WHERE id = ?').bind(d.body.id).first<{ note: string }>();
    expect(note?.note).toBe('ok');
  });
});

async function approved(author: Client, reviewer: Client, dept: string, date: string, data: unknown) {
  const d = await draft(author, dept, date, data);
  expect(d.status, JSON.stringify(d.body)).toBe(200);
  const s = await author.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const a = await reviewer.post(`/reports/${s.body.id}/approve`, { baseVersion: s.body.version });
  expect(a.status).toBe(200);
  return a.body;
}

describe('warehouse slice', () => {
  it('keeps a stock ledger, finds count discrepancies and compares issue with production use', async () => {
    const t = await team();
    const sklad = await h.user('sklad', [{ permission: 'enter', dept: 'warehouse' }], 'Бауыржан');
    const created = await t.director.post('/items', { kind: 'material', name: 'Мука', variant: 'в/с', sku: null, mgPerPiece: null, minStockG: 950_000, units: [] });
    expect(created.status).toBe(201);
    expect(created.body.minStockG).toBe(950_000);
    const flour = created.body.id as string;
    expect((await sklad.post('/items', { kind: 'finished', name: 'X', variant: null, sku: null, mgPerPiece: null, units: [] })).status).toBe(403);
    const cookie = await product(t.director);

    const d2 = addDays(today, -2);
    const d1 = addDays(today, -1);
    const line = (extra: Record<string, unknown>) => ({ id: lid(), itemId: flour, receivedG: null, issuedG: null, countedG: null, ...extra });
    await approved(sklad, t.director, 'warehouse', d2, { noActivity: false, note: null, lines: [line({ countedG: 1_000_000 })] });

    // A material can appear once per day, and finished goods are not materials.
    expect((await draft(sklad, 'warehouse', d1, { noActivity: false, note: null, lines: [line({ receivedG: 1 }), line({ issuedG: 1 })] })).status).toBe(400);
    expect((await draft(sklad, 'warehouse', d1, { noActivity: false, note: null, lines: [{ ...line({ receivedG: 1 }), itemId: cookie.id }] })).status).toBe(400);

    await approved(sklad, t.director, 'warehouse', d1, { noActivity: false, note: null, lines: [line({ receivedG: 200_000, issuedG: 300_000, countedG: 890_000 })] });
    await approved(t.worker, t.director, 'production', d1, productionData(cookie.id, 5, { rawUsedG: 280_000 }));

    const m = (await t.director.get(`/metrics?from=${d1}&to=${d1}`)).body;
    expect(m.warehouse).toMatchObject({ receivedG: 200_000, issuedG: 300_000, discrepancyG: -10_000, totalStockG: 890_000 });
    expect(m.warehouse.materials[0]).toMatchObject({ stockG: 890_000, belowMin: true });
    expect(m.rawCheck).toEqual({ days: 1, issuedG: 300_000, usedG: 280_000, diffG: 20_000 });

    // The form shows the expected stock at the end of yesterday.
    const stock = (await sklad.get(`/warehouse/stock?date=${today}`)).body;
    expect(stock.asOf).toBe(d1);
    expect(stock.materials.find((x: { itemId: string }) => x.itemId === flour).stockG).toBe(890_000);
    expect((await t.worker.get(`/warehouse/stock?date=${today}`)).status).toBe(403);
    // Today has no approved warehouse report yet: stock is unknown but the last value is kept.
    const now = (await t.director.get(`/metrics?from=${today}&to=${today}`)).body.warehouse;
    expect(now.totalStockG).toBeNull();
    expect(now.materials[0]).toMatchObject({ stockG: null, lastKnownG: 890_000, lastKnownDate: d1 });
  });
});

describe('sales slice', () => {
  it('records sales per item with amounts, keeps revenue apart from cash and supports corrections', async () => {
    const t = await team();
    const sales = await h.user('sales', [{ permission: 'enter', dept: 'sales' }], 'Дана');
    const item = await product(t.director);
    const d1 = addDays(today, -1);
    const salesData = (qty: number, amountTiyn: number | null) => ({
      noActivity: false, note: null,
      lines: [{ id: 'sale1', itemId: item.id, unit: 'кор.', qty, amountTiyn, customer: 'ТОО Магнум' }],
    });
    const d = await draft(sales, 'sales', d1, salesData(10, null));
    expect(d.status).toBe(200);
    expect(d.body.salesLines[0]).toMatchObject({ pieces: 200, weightMg: 60_000_000, amountTiyn: null });
    const bad = await sales.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/сумму продажи/);

    const fixed = await draft(sales, 'sales', d1, salesData(10, 300_000_00), d.body.version);
    const s = await sales.post(`/reports/${fixed.body.id}/submit`, { baseVersion: fixed.body.version });
    const a = await t.director.post(`/reports/${s.body.id}/approve`, { baseVersion: s.body.version });
    expect(a.body.totals).toMatchObject({ pieces: 200, revenueTiyn: 300_000_00 });

    let m = (await t.director.get(`/metrics?from=${d1}&to=${d1}`)).body;
    expect(m.sales).toMatchObject({ soldPieces: 200, soldWeightMg: 60_000_000, revenueTiyn: 300_000_00 });
    expect(m.sales.byItem[0]).toMatchObject({ itemId: item.id, pieces: 200, revenueTiyn: 300_000_00 });
    expect(m.finance.inflowTiyn).toBeNull(); // a sale is not a payment

    const corr = await sales.post(`/days/sales/${d1}/correction`, { reason: 'Возврат двух коробок' });
    expect(corr.body.salesLines[0]).toMatchObject({ qty: 10, amountTiyn: 300_000_00 });
    const edited = await draft(sales, 'sales', d1, salesData(8, 240_000_00), corr.body.version);
    const s2 = await sales.post(`/reports/${edited.body.id}/submit`, { baseVersion: edited.body.version });
    await t.director.post(`/reports/${s2.body.id}/approve`, { baseVersion: s2.body.version });
    m = (await t.director.get(`/metrics?from=${d1}&to=${d1}`)).body;
    expect(m.sales).toMatchObject({ soldPieces: 160, revenueTiyn: 240_000_00 });

    const registry = (await t.director.get(`/reports?from=${d1}&to=${d1}&dept=sales`)).body;
    expect(registry).toHaveLength(1);
    expect(registry[0].totals).toMatchObject({ pieces: 160, revenueTiyn: 240_000_00 });
    // Sales staff cannot see production or metrics.
    expect((await sales.get(`/days/production/${d1}`)).status).toBe(403);
    expect((await sales.get(`/metrics?from=${d1}&to=${d1}`)).status).toBe(403);
  });
});

describe('tasks', () => {
  it('lets managers plan work and counts output from daily reports, with or without tasks', async () => {
    const t = await team();
    const item = await product(t.director);
    const users = (await t.admin.get('/users')).body as Array<{ id: string; login: string }>;
    const asan = users.find(u => u.login === 'worker')!.id;
    // Output reported before the task was published still counts once the task covers that day.
    await approvedProduction(t, today, item.id, 3); // 60 pcs
    expect((await t.worker.post('/tasks', { dept: 'production', title: 'Сделать печенье', note: null, startDate: today, dueDate: null, assigneeId: null, lines: [], publish: true })).status).toBe(403);

    const created = await t.director.post('/tasks', {
      dept: 'production', title: 'Печенье для Магнума', note: 'Упаковать в коробки по 20', startDate: today, dueDate: addDays(today, 2),
      assigneeId: asan, lines: [{ itemId: item.id, unit: 'кор.', qty: 10 }], publish: false,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'draft', assigneeName: 'Асан' });
    // Workers do not see drafts.
    expect((await t.worker.get('/tasks')).body).toHaveLength(0);

    const published = await t.director.post(`/tasks/${created.body.id}/status`, { baseVersion: created.body.version, status: 'published' });
    expect(published.status).toBe(200);
    const seen = (await t.worker.get(`/tasks?activeOn=${today}`)).body;
    expect(seen).toHaveLength(1);
    expect(seen[0].lines[0]).toMatchObject({ pieces: 200, doneApprovedPieces: 60, donePendingPieces: 0 });

    // A worker marks the task done; the manager can reopen it.
    const done = await t.worker.post(`/tasks/${created.body.id}/status`, { baseVersion: published.body.version, status: 'done' });
    expect(done.body.status).toBe('done');
    expect((await t.worker.post(`/tasks/${created.body.id}/status`, { baseVersion: done.body.version, status: 'published' })).status).toBe(403);
    expect((await t.director.post(`/tasks/${created.body.id}/status`, { baseVersion: done.body.version, status: 'published' })).body.status).toBe('published');
    // Finance staff cannot see production tasks.
    expect((await t.finance.get('/tasks')).body).toHaveLength(0);
    // Assignee must be from the department.
    const fin = users.find(u => u.login === 'finance')!.id;
    expect((await t.director.post('/tasks', { dept: 'production', title: 'Чужой', note: null, startDate: today, dueDate: null, assigneeId: fin, lines: [], publish: true })).status).toBe(400);
  });
});

describe('accounting', () => {
  it('closes a month through review, builds profit and loss, cash flow, debts and CSV', async () => {
    const t = await team();
    const accountant = await h.user('buh', [{ permission: 'enter', dept: 'accounting' }, { permission: 'view', dept: 'finance' }, { permission: 'view', dept: 'sales' }], 'Гульнара');
    const sales = await h.user('sales', [{ permission: 'enter', dept: 'sales' }], 'Дана');
    const item = await product(t.director);
    const month = today.slice(0, 7);
    const day = `${month}-01`;
    // Revenue from sales, payment from finance with an article.
    await approved(sales, t.director, 'sales', day, { noActivity: false, note: null,
      lines: [{ id: 's1', itemId: item.id, unit: 'кор.', qty: 10, amountTiyn: 1_000_000_00, customer: 'ТОО «Магнум»' }] });
    const fin = await approved(t.finance, t.director, 'finance', day, { noActivity: false, note: null, operations: [
      { id: 'o1', direction: 'in', amountTiyn: 400_000_00, purpose: 'Оплата', counterparty: 'тоо магнум', isOpex: false, articleId: 'ar_sales_in' },
      { id: 'o2', direction: 'out', amountTiyn: 150_000_00, purpose: 'Мука', counterparty: null, isOpex: false },
    ] });
    // A wrong-direction article is refused.
    expect((await draft(t.finance, 'finance', addDays(day, 1) > today ? day : addDays(day, 1), { noActivity: false, note: null, operations: [
      { id: 'o9', direction: 'out', amountTiyn: 1, purpose: 'x', counterparty: null, isOpex: false, articleId: 'ar_sales_in' }] })).status).toBe(400);

    // Monthly accounting report: only for the first day of the month, by the accountant.
    expect((await draft(accountant, 'accounting', today === day ? addDays(day, -1) : today, { noActivity: false, note: null, lines: [] })).status).toBe(400);
    expect((await draft(t.worker, 'accounting', day, { noActivity: false, note: null, lines: [] })).status).toBe(403);
    const acc = await approved(accountant, t.director, 'accounting', day, { noActivity: false, note: null, lines: [
      { id: 'a1', articleId: 'ar_raw', amountTiyn: 500_000_00, comment: null },
      { id: 'a2', articleId: 'ar_salary', amountTiyn: 200_000_00, comment: 'Начислено за месяц' },
      { id: 'a3', articleId: 'ar_other_inc', amountTiyn: 10_000_00, comment: null },
    ] });
    expect(acc.totals).toMatchObject({ expenseTiyn: 700_000_00, otherIncomeTiyn: 10_000_00 });

    const p = (await accountant.get(`/accounting/pnl?from=${month}&to=${month}`)).body[0];
    // Revenue is sales (not cash received); expenses come only from the monthly report.
    // The month is not over and has days without sales reports, so profit is not final yet.
    expect(p).toMatchObject({ revenueTiyn: 1_000_000_00, expensesTiyn: 700_000_00, otherIncomeTiyn: 10_000_00, profitTiyn: null, accrualStatus: 'approved' });
    expect(p.incompleteReason).toBeTruthy();

    const cf = (await accountant.get(`/accounting/cashflow?month=${month}`)).body;
    expect(cf).toMatchObject({ inflowTiyn: 400_000_00, outflowTiyn: 150_000_00 });
    expect(cf.byArticle.find((a: { articleId: string | null }) => a.articleId === null).outflowTiyn).toBe(150_000_00);
    // The accountant classifies the unclassified payment; amounts stay as approved.
    const op = cf.operations.find((o: { opId: string }) => o.opId === 'o2');
    expect((await accountant.put(`/accounting/operations/${op.reportId}/o2`, { articleId: 'ar_raw' })).status).toBe(200);
    expect((await accountant.put(`/accounting/operations/${op.reportId}/o2`, { articleId: 'ar_other_inc' })).status).toBe(400);
    expect((await t.worker.put(`/accounting/operations/${op.reportId}/o2`, { articleId: 'ar_raw' })).status).toBe(403);
    const cf2 = (await accountant.get(`/accounting/cashflow?month=${month}`)).body;
    expect(cf2.byArticle.find((a: { articleId: string | null }) => a.articleId === 'ar_raw').outflowTiyn).toBe(150_000_00);
    expect(fin.status).toBe('approved');

    // Customer debt: names match regardless of quotes and case.
    expect((await accountant.post('/counterparties', { name: 'ТОО «Магнум»', bin: '123456789012', kind: 'customer', openingDebtTiyn: 0, openingDate: null, status: 'active' })).status).toBe(201);
    const debts = (await accountant.get(`/accounting/receivables?asOf=${today}`)).body;
    expect(debts[0]).toMatchObject({ salesTiyn: 1_000_000_00, paidTiyn: 400_000_00, debtTiyn: 600_000_00, bin: '123456789012' });
    // Sales staff may add a customer name but not opening balances.
    expect((await sales.post('/counterparties', { name: 'ИП Сауле', bin: null, kind: 'customer', openingDebtTiyn: 0, openingDate: null, status: 'active' })).status).toBe(201);
    expect((await sales.post('/counterparties', { name: 'ИП Б', bin: null, kind: 'customer', openingDebtTiyn: 5, openingDate: today, status: 'active' })).status).toBe(403);

    // CSV export for Excel; workers have no access.
    const csv = await accountant.req('GET', `/export/pnl.csv?from=${day}&to=${day}`);
    expect(csv.status).toBe(200);
    expect((await t.worker.get(`/accounting/pnl?from=${month}&to=${month}`)).status).toBe(403);
    // The director sees accounting through review rights.
    expect((await t.director.get(`/accounting/receivables?asOf=${today}`)).status).toBe(200);
  });
});

describe('product photos in the catalog', () => {
  const jpeg = (size = 2500) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };

  it('managers set the photo; people who see the product see it; others do not', async () => {
    const t = await team();
    const item = await product(t.director);
    // Staff may view items but not change shared ones, photos included.
    expect((await t.worker.send('PUT', `/items/${item.id}/photo`, jpeg(), 'image/jpeg')).status).toBe(403);
    expect((await t.director.send('PUT', `/items/${item.id}/photo`, new TextEncoder().encode('<svg/>'), 'image/svg+xml')).status).toBe(400);
    expect((await t.director.send('PUT', `/items/${item.id}/photo`, jpeg(500_000), 'image/jpeg')).status).toBe(400);
    const saved = await t.director.send('PUT', `/items/${item.id}/photo`, jpeg(), 'image/jpeg');
    expect(saved.status).toBe(200);
    expect(saved.body.photo).toEqual(expect.any(String));
    expect(saved.body.version).toBe(item.version); // a photo does not conflict with editing the fields

    const listed = ((await t.worker.get('/items')).body as Array<{ id: string; photo: string | null }>).find(i => i.id === item.id);
    expect(listed?.photo).toBe(saved.body.photo);
    const photo = await t.worker.raw(`/items/${item.id}/photo?v=${encodeURIComponent(saved.body.photo)}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');
    expect((await photo.arrayBuffer()).byteLength).toBe(2500);
    expect((await t.finance.raw(`/items/${item.id}/photo`)).status).toBe(404); // finance does not see finished goods
    expect((await h.anonymous().raw(`/items/${item.id}/photo`)).status).toBe(401);

    const removed = await t.admin.send('DELETE', `/items/${item.id}/photo`, '', 'application/json');
    expect(removed.status).toBe(200);
    expect(removed.body.photo).toBeNull();
    expect((await t.worker.raw(`/items/${item.id}/photo`)).status).toBe(404);
  });
});

describe('production plan by product', () => {
  it('stores products and pieces, keeps the total as their sum and shows plan against fact per product', async () => {
    const t = await team();
    const a = await product(t.director, 300_000, 'Arzu Жайма');
    const b = await product(t.director, 980_000, 'Астау');
    const flour = (await t.director.post('/items', { kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, units: [], minStockG: null })).body;
    const from = addDays(today, -2);

    // Only managers; only finished products from the catalog; each product once.
    expect((await t.worker.put('/settings/plan', { effectiveFrom: from, lines: [{ itemId: a.id, dailyPieces: 10 }] })).status).toBe(403);
    expect((await t.director.put('/settings/plan', { effectiveFrom: from, lines: [{ itemId: flour.id, dailyPieces: 10 }] })).status).toBe(400);
    expect((await t.director.put('/settings/plan', { effectiveFrom: from, lines: [{ itemId: 'it_missing', dailyPieces: 10 }] })).status).toBe(400);
    expect((await t.director.put('/settings/plan', {
      effectiveFrom: from, lines: [{ itemId: a.id, dailyPieces: 10 }, { itemId: a.id, dailyPieces: 5 }],
    })).status).toBe(400);

    const saved = await t.director.put('/settings/plan', { effectiveFrom: from, lines: [{ itemId: a.id, dailyPieces: 600 }, { itemId: b.id, dailyPieces: 400 }] });
    expect(saved.status).toBe(200);
    const plan = saved.body.plans.find((p: { effectiveFrom: string }) => p.effectiveFrom === from);
    expect(plan.dailyPieces).toBe(1000);
    expect(plan.lines.map((l: { label: string; dailyPieces: number }) => [l.label, l.dailyPieces])).toEqual([['Arzu Жайма · 300 г', 600], ['Астау · 980 г', 400]]);

    // One approved day: 25 boxes × 20 of "a", nothing of "b".
    await approvedProduction(t, from, a.id, 25);
    const m = (await t.director.get(`/metrics?from=${from}&to=${from}`)).body;
    expect(m.production.days[0].plan).toBe(1000);
    const byItem = new Map(m.production.planByItem.map((r: { itemId: string }) => [r.itemId, r]));
    expect(byItem.get(a.id)).toMatchObject({ plannedReportedDays: 600, produced: 500, pct: 83.3 });
    expect(byItem.get(b.id)).toMatchObject({ plannedReportedDays: 400, produced: 0, pct: 0 });

    // Saving the same date again replaces the products; an empty list means no plan from that date.
    const again = await t.director.put('/settings/plan', { effectiveFrom: from, lines: [{ itemId: b.id, dailyPieces: 300 }] });
    expect(again.body.plans.find((p: { effectiveFrom: string }) => p.effectiveFrom === from).lines).toHaveLength(1);
    const none = await t.director.put('/settings/plan', { effectiveFrom: from, lines: [] });
    expect(none.body.plans.find((p: { effectiveFrom: string }) => p.effectiveFrom === from)).toMatchObject({ dailyPieces: null, lines: [] });
    // A total without products still works (as plans moved from v17).
    const total = await t.director.put('/settings/plan', { effectiveFrom: from, dailyPieces: 1200 });
    expect(total.body.plans.find((p: { effectiveFrom: string }) => p.effectiveFrom === from)).toMatchObject({ dailyPieces: 1200, lines: [] });
  });
});

describe('several days at once (loaded from Excel)', () => {
  it('each day is saved and sent like a typed report; the director approves them from the queue by version', async () => {
    const t = await team();
    const sales = await h.user('sales', [{ permission: 'enter', dept: 'sales' }], 'Дана');
    const item = await product(t.director);
    const days = [addDays(today, -2), addDays(today, -1)];
    for (const date of days) {
      const d = await draft(sales, 'sales', date, {
        noActivity: false, note: 'Загружено из Excel', lines: [{ id: 'l1', itemId: item.id, unit: 'кор.', qty: 2, amountTiyn: 100_000, customer: 'Magnum' }],
      });
      expect(d.status).toBe(200);
      expect((await sales.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version })).status).toBe(200);
    }
    // A day already sent cannot be overwritten by a second upload.
    const again = await draft(sales, 'sales', days[0], { noActivity: true, note: null, lines: [] });
    expect(again.status).toBe(409);

    const queue = (await t.director.get('/review-queue')).body as Array<{ id: string; version: number; dept: string }>;
    expect(queue.map(r => r.dept)).toEqual(['sales', 'sales']);
    for (const r of queue) expect((await t.director.post(`/reports/${r.id}/approve`, { baseVersion: r.version })).status).toBe(200);
    expect((await t.director.get('/review-queue')).body).toHaveLength(0);
    const m = (await t.director.get(`/metrics?from=${days[0]}&to=${days[1]}`)).body;
    expect(m.sales.days.map((d: { revenueTiyn: number | null }) => d.revenueTiyn)).toEqual([100_000, 100_000]);
  });
});

describe('employee window and report calendar', () => {
  it('shows each person only their departments, with drafts, returns, days without work and open corrections', async () => {
    const t = await team();
    const item = await product(t.director);
    const [d1, d2, d3] = [addDays(today, -1), addDays(today, -2), addDays(today, -3)];
    await approvedProduction(t, d3, item.id, 5);
    await approved(t.worker, t.director, 'production', d2, { noActivity: true, note: null, defectPieces: 0, rawUsedG: 0, lines: [] });
    const sent = await draft(t.worker, 'production', d1, productionData(item.id, 2));
    const s = await t.worker.post(`/reports/${sent.body.id}/submit`, { baseVersion: sent.body.version });
    await t.director.post(`/reports/${sent.body.id}/return`, { baseVersion: s.body.version, reason: 'Пересчитайте коробки' });
    await draft(t.worker, 'production', today, productionData(item.id, null));

    const range = `/report-calendar?from=${addDays(today, -4)}&to=${today}`;
    const days = async (c: Client) => {
      const res = await c.get(range);
      expect(res.status).toBe(200);
      return Object.fromEntries(res.body.depts.map((d: { dept: string; days: unknown[] }) => [d.dept, d.days])) as Record<string, Array<Record<string, unknown>>>;
    };
    let mine = await days(t.worker);
    expect(Object.keys(mine)).toEqual(['production']);
    expect(mine.production.map(d => [d.date, d.status, d.noActivity])).toEqual([
      [d3, 'approved', false], [d2, 'approved', true], [d1, 'returned', false], [today, 'draft', false],
    ]);

    // A correction keeps the accepted numbers in place and is shown next to them.
    await t.worker.post(`/days/production/${d3}/correction`, { reason: 'Ошиблись в коробках' });
    mine = await days(t.worker);
    expect(mine.production[0]).toMatchObject({ date: d3, status: 'approved', correction: 'draft' });

    expect(Object.keys(await days(t.director)).sort()).toEqual(['finance', 'production', 'sales', 'warehouse']);
    expect(Object.keys(await days(t.finance))).toEqual(['finance']);
    expect((await t.admin.get(range)).status).toBe(403);
    expect((await h.anonymous().get(range)).status).toBe(401);
    expect((await t.worker.get(`/report-calendar?from=${today}&to=${d3}`)).status).toBe(400);
  });

  it('gives production the plan and what the warehouse issued, and the warehouse what production used', async () => {
    const t = await team();
    const sklad = await h.user('sklad', [{ permission: 'enter', dept: 'warehouse' }], 'Бауыржан');
    const item = await product(t.director, 300_000, 'Arzu Жайма');
    const flour = (await t.director.post('/items', { kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, minStockG: null, units: [] })).body;
    const day = addDays(today, -1);
    const ctx = async (c: Client, dept: string, date = day) => c.get(`/days/${dept}/${date}/context`);

    expect((await ctx(t.worker, 'production')).body).toEqual({ plan: null, issued: null, used: null });
    await t.director.put('/settings/plan', { effectiveFrom: day, lines: [{ itemId: item.id, dailyPieces: 600 }] });
    const issue = await draft(sklad, 'warehouse', day, { noActivity: false, note: null, lines: [{ id: lid(), itemId: flour.id, receivedG: null, issuedG: 300_000, countedG: null }] });
    // An unfinished draft of a colleague is not quoted.
    expect((await ctx(t.worker, 'production')).body.issued).toBeNull();
    const sent = await sklad.post(`/reports/${issue.body.id}/submit`, { baseVersion: issue.body.version });
    let c = (await ctx(t.worker, 'production')).body;
    expect(c.plan).toMatchObject({ dailyPieces: 600, lines: [{ itemId: item.id, dailyPieces: 600 }] });
    expect(c.issued).toEqual({ grams: 300_000, approved: false });
    await t.director.post(`/reports/${issue.body.id}/approve`, { baseVersion: sent.body.version });
    expect((await ctx(t.worker, 'production')).body.issued).toEqual({ grams: 300_000, approved: true });
    // The plan starts on its own date.
    expect((await ctx(t.worker, 'production', addDays(day, -1))).body.plan).toBeNull();

    await approved(t.worker, t.director, 'production', day, productionData(item.id, 5, { rawUsedG: 280_000 }));
    c = (await ctx(sklad, 'warehouse')).body;
    expect(c).toMatchObject({ plan: null, issued: null, used: { grams: 280_000, approved: true } });

    expect((await ctx(sklad, 'production')).status).toBe(403);
    expect((await ctx(t.worker, 'warehouse')).status).toBe(403);
    expect((await ctx(t.worker, 'production', 'вчера')).status).toBe(400);
  });

  it('keeps the opening cash balance away from the shop floor', async () => {
    const t = await team();
    expect((await t.director.put('/settings/opening', { date: today, amountTiyn: 5_000_000_00 })).status).toBe(200);
    expect((await t.director.get('/settings')).body.openings).toHaveLength(1);
    expect((await t.worker.get('/settings')).body.openings).toEqual([]);
  });

  it('tells an open page which day it is now', async () => {
    const t = await team();
    expect((await t.worker.get('/pulse')).body).toMatchObject({ today });
  });
});
