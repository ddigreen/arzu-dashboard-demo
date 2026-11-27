import { createData } from './data.mjs';
import { createStore } from './store.mjs';
import { mayCreateCatalog } from './operations.mjs';
import { ApiError, SESSION_TTL, digest, randomToken, normalizeLogin, newCredential, verifyPassword, requireOrigin, readToken, sessionCookie, requirePepper } from './security.mjs';

const DEPARTMENTS = ['production', 'warehouse', 'sales', 'finance'];
const LIMIT = 10 * 1024 * 1024;
const json = (value, status = 200, extra = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });
const statement = (db, sql, ...values) => db.prepare(sql).bind(...values);
const rows = result => result?.results || [];
const clone = value => JSON.parse(JSON.stringify(value));
const guarded = 'EXISTS (SELECT 1 FROM workspace WHERE id = ? AND last_mutation = ? AND revision = ?)';
export function workingToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}
function profile(account) {
  return { id: account.id, name: account.name, email: account.email, role: account.role, dept: account.role === 'staff' ? account.dept : null, status: account.status || 'active' };
}
export async function ensureBootstrap(env) {
  requirePepper(env.ARZU_AUTH_PEPPER);
  const db = env.DB;
  if (!db) throw new ApiError(503, 'Общая база данных пока не подключена.');
  if (await db.prepare("SELECT id FROM workspace WHERE id = 'main'").first()) return;
  let accounts;
  try { accounts = JSON.parse(env.ARZU_BOOTSTRAP_ACCOUNTS || 'null'); } catch { throw new ApiError(503, 'Не удалось прочитать начальные учётные записи.'); }
  if (!Array.isArray(accounts) || !accounts.length || !accounts.some(a => a.role === 'admin') || !accounts.some(a => a.role === 'director')) throw new ApiError(503, 'Начальные учётные записи ещё не настроены.');
  const ids = new Set(), logins = new Set();
  for (const account of accounts) {
    account.login = normalizeLogin(account.login);
    if (typeof account.id !== 'string' || !account.id || ids.has(account.id) || logins.has(account.login) || typeof account.name !== 'string' || !account.name.trim() || typeof account.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email) || !['staff', 'director', 'admin'].includes(account.role) || (account.role === 'staff' && !DEPARTMENTS.includes(account.dept)) || !/^[a-f0-9]{32,128}$/.test(account.salt) || !/^[a-f0-9]{64}$/.test(account.hash) || !Number.isInteger(account.iterations) || account.iterations !== 100000) throw new ApiError(503, 'Проверьте конфигурацию начальных учётных записей.');
    ids.add(account.id); logins.add(account.login);
  }
  const token = randomToken(), created = new Date().toISOString();
  const batch = [statement(db, 'INSERT OR IGNORE INTO workspace(id, revision, last_mutation, settings_payload, created_at) VALUES (?, 0, ?, ?, ?)', 'main', token, JSON.stringify(createData(workingToday()).seed().settings), created)];
  for (const account of accounts) batch.push(statement(db, 'INSERT OR IGNORE INTO users(id, payload, login, salt, hash, iterations, auth_version) SELECT ?, ?, ?, ?, ?, ?, 1 WHERE EXISTS (SELECT 1 FROM workspace WHERE id = ? AND last_mutation = ?)', account.id, JSON.stringify(profile(account)), account.login, account.salt, account.hash, account.iterations, 'main', token));
  await db.batch(batch);
}
export async function readState(env) {
  const results = await env.DB.batch([
    env.DB.prepare("SELECT revision, settings_payload FROM workspace WHERE id = 'main'"),
    env.DB.prepare('SELECT payload, login FROM users'), env.DB.prepare('SELECT payload FROM reports ORDER BY date, dept'), env.DB.prepare('SELECT payload FROM events ORDER BY rowid DESC'),
    env.DB.prepare('SELECT payload FROM catalog_items ORDER BY rowid'),
  ]);
  const workspace = rows(results[0])[0];
  if (!workspace) throw new ApiError(503, 'Общая база данных не инициализирована.');
  return { schemaVersion: 1, revision: workspace.revision, today: workingToday(), settings: JSON.parse(workspace.settings_payload), users: rows(results[1]).map(r => ({ ...JSON.parse(r.payload), login: r.login || '' })), reports: rows(results[2]).map(r => JSON.parse(r.payload)), events: rows(results[3]).map(r => JSON.parse(r.payload)), catalog: rows(results[4]).map(r => JSON.parse(r.payload)), invoices: [] };
}
export function visibleState(state, user) {
  const currentUser = state.users.find(entry => entry.id === user.id);
  if (!currentUser || currentUser.status !== 'active' || currentUser.role !== user.role || currentUser.dept !== user.dept) throw new ApiError(401, 'Права доступа изменились. Войдите в систему заново.');
  const result = clone(state);
  if (user.role === 'staff') {
    result.users = result.users.filter(entry => entry.id === user.id);
    result.reports = result.reports.filter(entry => entry.authorId === user.id);
    const reportIds = new Set(result.reports.map(entry => entry.id));
    result.events = result.events.filter(entry => reportIds.has(entry.reportId) || entry.type === 'catalog' && entry.actorId === user.id);
    result.catalog = (result.catalog || []).filter(entry => entry.status === 'active' &&
      (['production', 'sales'].includes(user.dept) && entry.kind === 'finished' ||
        user.dept === 'warehouse' && entry.kind === 'material'));
  } else if (user.role === 'admin') {
    result.reports = [];
    result.events = result.events.filter(entry => ['user', 'settings', 'credentials', 'catalog'].includes(entry.type));
  }
  return result;
}
export async function authenticate(request, env, optional = false) {
  const token = readToken(request);
  let record = null;
  if (token) record = await statement(env.DB, 'SELECT s.expires_at, s.auth_version AS session_version, u.auth_version, u.payload FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', await digest(token)).first();
  const user = record ? JSON.parse(record.payload) : null;
  if (!record || record.expires_at <= Date.now() || record.auth_version !== record.session_version || user.status !== 'active') {
    if (optional) return null;
    throw new ApiError(401, 'Сеанс завершён. Войдите в систему заново.');
  }
  return user;
}
async function readJSON(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new ApiError(400, 'Ожидается JSON-запрос.');
  const body = await readLimited(request, 1024 * 1024);
  let parsed;
  try { parsed = JSON.parse(new TextDecoder().decode(body)); } catch { throw new ApiError(400, 'Не удалось прочитать данные формы.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiError(400, 'Некорректные данные формы.');
  return parsed;
}
async function readLimited(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  let length = 0; const chunks = [];
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    length += value.byteLength;
    if (length > limit) { await reader.cancel(); throw new ApiError(400, 'Превышен допустимый размер запроса.'); }
    chunks.push(value);
  }
  const body = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}
async function login(request, env) {
  const body = await readJSON(request);
  const entered = typeof body.login === 'string' ? body.login.trim().toLowerCase().slice(0, 128) : '';
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const key = await digest(entered + '|' + ip), time = Date.now();
  const attempt = await statement(env.DB, 'INSERT INTO login_attempts(key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start < ? THEN 1 ELSE count + 1 END, window_start = CASE WHEN window_start < ? THEN excluded.window_start ELSE window_start END RETURNING count', key, time, time - 900000, time - 900000).first();
  if (attempt.count > 5) throw new ApiError(429, 'Слишком много попыток входа. Повторите через 15 минут.');
  const record = await statement(env.DB, 'SELECT * FROM users WHERE login = ?', entered).first();
  const valid = await verifyPassword(typeof body.password === 'string' && body.password.length <= 256 ? body.password : '', record, env.ARZU_AUTH_PEPPER);
  const user = record ? JSON.parse(record.payload) : null;
  if (!valid || user.status !== 'active') throw new ApiError(401, 'Неверный логин или пароль либо доступ отключён.');
  const token = randomToken();
  await env.DB.batch([
    statement(env.DB, 'DELETE FROM login_attempts WHERE key = ?', key),
    statement(env.DB, 'DELETE FROM sessions WHERE expires_at <= ?', time),
    statement(env.DB, 'INSERT INTO sessions(token_hash, user_id, auth_version, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', await digest(token), user.id, record.auth_version, time + SESSION_TTL, time),
  ]);
  return json({ user, state: visibleState(await readState(env), user) }, 200, { 'set-cookie': sessionCookie(request, token) });
}
function changed(previous, next) { return JSON.stringify(previous) !== JSON.stringify(next); }
export async function commitState(env, before, after, options = {}) {
  const token = randomToken(), nextRevision = before.revision + 1;
  const guardArgs = ['main', token, nextRevision];
  const attachmentChecks = [], attachmentArgs = [];
  const previousForFiles = new Map(before.reports.map(report => [report.id, report]));
  for (const report of after.reports) if (changed(previousForFiles.get(report.id), report)) {
    for (const file of report.files) {
      attachmentChecks.push('EXISTS (SELECT 1 FROM files WHERE id = ? AND owner_id = ? AND (report_id IS NULL OR report_id = ?))');
      attachmentArgs.push(file.id, report.authorId, report.id);
    }
  }
  const attachmentGuard = attachmentChecks.length ? ' AND ' + attachmentChecks.join(' AND ') : '';
  // Validate attachments inside the same atomic CAS so concurrent orphan deletion cannot produce broken report references.
  const batch = [statement(env.DB, 'UPDATE workspace SET revision = revision + 1, last_mutation = ?, settings_payload = ? WHERE id = ? AND revision = ?' + attachmentGuard, token, JSON.stringify(after.settings), 'main', before.revision, ...attachmentArgs)];
  const previousUsers = new Map(before.users.map(user => [user.id, user]));
  for (const user of after.users) {
    const old = previousUsers.get(user.id);
    if (!old) batch.push(statement(env.DB, `INSERT INTO users(id, payload, auth_version) SELECT ?, ?, 1 WHERE ${guarded}`, user.id, JSON.stringify(user), ...guardArgs));
    else if (changed(old, user)) {
      const revoke = old.role !== user.role || old.dept !== user.dept || old.status !== user.status;
      batch.push(statement(env.DB, `UPDATE users SET payload = ?, auth_version = auth_version + ? WHERE id = ? AND ${guarded}`, JSON.stringify(user), revoke ? 1 : 0, user.id, ...guardArgs));
    }
  }
  const previousReports = new Map(before.reports.map(report => [report.id, report]));
  for (const report of after.reports) if (changed(previousReports.get(report.id), report)) {
    batch.push(statement(env.DB, `INSERT INTO reports(id, date, dept, author_id, status, payload) SELECT ?, ?, ?, ?, ?, ? WHERE ${guarded} ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload = excluded.payload`, report.id, report.date, report.dept, report.authorId, report.status, JSON.stringify(report), ...guardArgs));
    batch.push(statement(env.DB, `UPDATE files SET report_id = NULL WHERE report_id = ? AND ${guarded}`, report.id, ...guardArgs));
    for (const file of report.files) batch.push(statement(env.DB, `UPDATE files SET report_id = ? WHERE id = ? AND owner_id = ? AND (report_id IS NULL OR report_id = ?) AND ${guarded}`, report.id, file.id, report.authorId, report.id, ...guardArgs));
  }
  const existingEvents = new Set(before.events.map(event => event.id));
  for (const event of after.events) if (!existingEvents.has(event.id)) batch.push(statement(env.DB, `INSERT INTO events(id, actor_id, report_id, type, payload) SELECT ?, ?, ?, ?, ? WHERE ${guarded}`, event.id, event.actorId || null, event.reportId || null, event.type, JSON.stringify(event), ...guardArgs));
  const previousItems = new Map((before.catalog || []).map(item => [item.id, item]));
  for (const item of after.catalog || []) if (changed(previousItems.get(item.id), item)) {
    batch.push(statement(env.DB, `INSERT INTO catalog_items(id, payload) SELECT ?, ? WHERE ${guarded} ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`,
      item.id, JSON.stringify(item), ...guardArgs));
  }
  if (options.credential) {
    const { userId, login, salt, hash, iterations } = options.credential;
    if (hash) batch.push(statement(env.DB, `UPDATE users SET login = ?, salt = ?, hash = ?, iterations = ?, auth_version = auth_version + 1 WHERE id = ? AND ${guarded}`, login, salt, hash, iterations, userId, ...guardArgs));
    else batch.push(statement(env.DB, `UPDATE users SET login = ?, auth_version = auth_version + 1 WHERE id = ? AND ${guarded}`, login, userId, ...guardArgs));
  }
  let results;
  try { results = await env.DB.batch(batch); } catch (error) {
    if (/UNIQUE constraint failed: users.login/i.test(String(error))) throw new ApiError(400, 'Этот логин уже используется.');
    if (/UNIQUE constraint failed: reports.date, reports.dept/i.test(String(error))) throw new ApiError(409, 'За выбранную дату уже существует отчёт участка. Обновите данные.');
    throw error;
  }
  if (results[0]?.meta?.changes !== 1) throw new ApiError(409, 'Данные уже изменились. Обновите их, проверьте изменения и повторите действие.');
  after.revision = nextRevision;
  return nextRevision;
}
async function canonicalFiles(env, payload, user, state) {
  const existing = state.reports.find(report => report.id === payload.id || report.date === payload.date && report.dept === payload.dept);
  if (payload.files === undefined) return payload;
  if (!Array.isArray(payload.files) || payload.files.length > 20) throw new ApiError(400, 'Можно прикрепить не более 20 файлов.');
  const seen = new Set(), files = [];
  for (const file of payload.files) {
    const id = typeof file === 'string' ? file : file?.id;
    if (typeof id !== 'string' || seen.has(id)) throw new ApiError(400, 'Некорректные сведения о вложениях.');
    seen.add(id);
    const record = await statement(env.DB, 'SELECT * FROM files WHERE id = ?', id).first();
    if (!record || record.owner_id !== user.id || record.report_id && record.report_id !== existing?.id) throw new ApiError(403, 'Файл недоступен или принадлежит другому отчёту.');
    files.push({ id: record.id, name: record.name, size: record.size, type: record.type });
  }
  return { ...payload, files };
}
async function mutate(request, env, user, path) {
  const body = await readJSON(request), before = await readState(env);
  user = await authenticate(request, env); // Revalidate after the snapshot; a concurrent revocation also changes the CAS revision.
  if (!Number.isSafeInteger(body.revision) || body.revision !== before.revision) throw new ApiError(409, 'Данные уже изменились. Обновите их, проверьте изменения и повторите действие.');
  const store = createStore(createData(before.today), before); store.load();
  let result, options = {};
  try {
    switch (path) {
      case '/api/reports/draft': case '/api/reports/submit': {
        if (user.role !== 'staff') throw new ApiError(403, 'Отчёты отправляют сотрудники своего участка.');
        const submitted = body.payload;
        if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted) || !Number.isSafeInteger(submitted.baseVersion) || submitted.baseVersion < 0) throw new ApiError(400, 'Не указана версия формы отчёта. Обновите страницу и откройте отчёт заново.');
        const currentReport = submitted.id ? before.reports.find(report => report.id === submitted.id) : before.reports.find(report => report.date === submitted.date && report.dept === submitted.dept);
        const currentVersion = currentReport?.version ?? 0;
        if (submitted.baseVersion !== currentVersion) throw new ApiError(409, 'Этот отчёт уже изменён на другом устройстве. Откройте обновлённый отчёт перед сохранением.');
        const payload = await canonicalFiles(env, submitted, user, before);
        result = path.endsWith('draft') ? store.saveDraft(payload, user) : store.submitReport(payload, user); break;
      }
      case '/api/reports/approve':
        if (user.role !== 'director') throw new ApiError(403, 'Проверка доступна руководителю.');
        result = store.approve(body.reportId, user); break;
      case '/api/reports/return':
        if (user.role !== 'director') throw new ApiError(403, 'Проверка доступна руководителю.');
        result = store.returnReport(body.reportId, body.reason, user); break;
      case '/api/users':
        if (user.role !== 'admin') throw new ApiError(403, 'Изменять пользователей может администратор.');
        result = store.upsertUser(body.data, user); break;
      case '/api/settings':
        if (!['admin', 'director'].includes(user.role)) throw new ApiError(403, 'Изменять план может руководитель или администратор.');
        if (user.role === 'director' && body.data && typeof body.data === 'object' && !Array.isArray(body.data) && Object.keys(body.data).some(field => field !== 'dailyPlan')) throw new ApiError(403, 'Руководитель может изменять только план выпуска. Пороги и начальный остаток доступны администратору.');
        result = store.updateSettings(body.data, user); break;
      case '/api/catalog':
        if (!mayCreateCatalog(user, body.data?.kind) || user.role === 'staff' &&
          (body.data?.id || body.data?.status && body.data.status !== 'active')) {
          throw new ApiError(403, 'Оператор может только добавлять новые позиции своего участка. Изменять общую номенклатуру может руководитель или администратор.');
        }
        result = store.upsertCatalog(body.data, user); break;
      case '/api/users/credentials': {
        if (user.role !== 'admin') throw new ApiError(403, 'Управление доступом доступно администратору.');
        const target = before.users.find(entry => entry.id === body.userId);
        if (!target) throw new ApiError(400, 'Пользователь не найден.');
        const login = normalizeLogin(body.login);
        const current = await statement(env.DB, 'SELECT hash FROM users WHERE id = ?', target.id).first();
        const credential = body.password ? await newCredential(body.password, env.ARZU_AUTH_PEPPER) : null;
        if (!credential && !current?.hash) throw new ApiError(400, 'Для нового доступа задайте пароль минимум из 9 символов.');
        if (before.users.some(entry => entry.id !== target.id && entry.login === login)) throw new ApiError(400, 'Этот логин уже используется.');
        options = { credential: { userId: target.id, login, ...credential } };
        result = { userId: target.id, login }; break;
      }
      default: throw new ApiError(404, 'Действие не найдено.');
    }
  } catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, error.message || 'Проверьте данные формы.'); }
  const after = store.get();
  // A report's edit base belongs to the rendered form, independently of a freshly polled workspace revision.
  const previousVersions = new Map(before.reports.map(report => [report.id, report]));
  for (const report of after.reports) {
    const previous = previousVersions.get(report.id);
    if (changed(previous, report)) report.version = (previous?.version ?? 0) + 1;
  }
  if (path.startsWith('/api/reports/') && result?.id) result = clone(after.reports.find(report => report.id === result.id));
  if (options.credential) after.events.unshift({ id: 'e-' + crypto.randomUUID(), at: new Date().toISOString(), actor: user.name, actorId: user.id, action: 'Доступ пользователя обновлён', detail: before.users.find(entry => entry.id === body.userId).name, type: 'credentials', reportId: null });
  await commitState(env, before, after, options);
  return json({ state: visibleState(await readState(env), user), result });
}
async function upload(request, env, user) {
  if (user.role !== 'staff') throw new ApiError(403, 'Вложения загружают сотрудники вместе с отчётом.');
  if (!env.BUCKET) throw new ApiError(503, 'Хранилище вложений ещё не подключено.');
  const type = request.headers.get('content-type');
  if (!type?.toLowerCase().startsWith('multipart/form-data')) throw new ApiError(400, 'Выберите файл для загрузки.');
  const bytes = await readLimited(request, LIMIT + 1024 * 1024);
  let form;
  try { form = await new Request(request.url, { method: 'POST', headers: { 'content-type': type }, body: bytes }).formData(); } catch { throw new ApiError(400, 'Не удалось прочитать загруженный файл.'); }
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size || file.size > LIMIT) throw new ApiError(400, 'Файл должен иметь размер от 1 байта до 10 МБ.');
  const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 200) || 'Вложение';
  const mime = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(file.type) ? file.type : 'application/octet-stream';
  const id = 'f-' + crypto.randomUUID(), objectKey = user.id + '/' + id;
  // Reserve metadata atomically before storing the private object; a failed upload releases only its own reservation.
  const inserted = await statement(env.DB, 'INSERT INTO files(id, owner_id, report_id, object_key, name, size, type, created_at) SELECT ?, ?, NULL, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM files WHERE owner_id = ? AND report_id IS NULL) < 20', id, user.id, objectKey, name, file.size, mime, Date.now(), user.id).run();
  if (inserted.meta.changes !== 1) throw new ApiError(400, 'Достигнут лимит: 20 несвязанных вложений. Сохраните их в отчёте или удалите ненужные.');
  try { await env.BUCKET.put(objectKey, await file.arrayBuffer(), { httpMetadata: { contentType: mime } }); }
  catch { await statement(env.DB, 'DELETE FROM files WHERE id = ? AND owner_id = ? AND report_id IS NULL', id, user.id).run(); throw new ApiError(503, 'Файл не загружен. Попробуйте ещё раз.'); }
  return json({ id, name, size: file.size, type: mime }, 201);
}
async function getFile(request, env, user, id) {
  if (!env.BUCKET) throw new ApiError(503, 'Хранилище вложений недоступно.');
  const file = await statement(env.DB, 'SELECT * FROM files WHERE id = ?', id).first();
  const report = file?.report_id ? await statement(env.DB, 'SELECT author_id FROM reports WHERE id = ?', file.report_id).first() : null;
  if (!file || !(user.role === 'staff' && (file.owner_id === user.id || report?.author_id === user.id) || user.role === 'director' && report)) throw new ApiError(404, 'Вложение не найдено или недоступно.');
  const object = await env.BUCKET.get(file.object_key);
  if (!object) throw new ApiError(404, 'Файл не найден в хранилище.');
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
  const rasterTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/heic', 'image/heif']);
  const extension = String(file.name).split('.').at(-1).toLowerCase();
  const fallbackType = {jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', gif:'image/gif', avif:'image/avif', bmp:'image/bmp', heic:'image/heic', heif:'image/heif'}[extension];
  const imageType = file.type === 'image/jpg' ? 'image/jpeg' : rasterTypes.has(file.type) ? file.type : file.type === 'application/octet-stream' ? fallbackType : null;
  if (new URL(request.url).searchParams.get('preview') === '1' && imageType) {
    return new Response(object.body, {headers: {'content-type': imageType, 'content-disposition': 'inline', 'content-length': String(file.size), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox"}});
  }
  return new Response(object.body, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="attachment"; filename*=UTF-8''${encoded}`, 'content-length': String(file.size), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}
async function deleteOrphan(env, user, id) {
  if (user.role !== 'staff') throw new ApiError(403, 'Удалять несвязанные вложения могут сотрудники.');
  if (!env.BUCKET) throw new ApiError(503, 'Хранилище вложений недоступно.');
  const file = await statement(env.DB, 'DELETE FROM files WHERE id = ? AND owner_id = ? AND report_id IS NULL RETURNING object_key', id, user.id).first();
  if (!file) throw new ApiError(404, 'Удалить можно только своё несвязанное вложение.');
  // Deleting metadata first prevents a save associating a deleted blob. An R2 failure leaves an inaccessible orphan, never a broken report.
  await env.BUCKET.delete(file.object_key);
  return json({ ok: true });
}
export async function handleRequest(request, env) {
  try {
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/api/health' && request.method === 'GET') return json({ ok: true });
    if (!['GET', 'POST', 'DELETE'].includes(request.method)) throw new ApiError(405, 'Метод не поддерживается.');
    if (request.method !== 'GET') requireOrigin(request);
    await ensureBootstrap(env);
    if (path === '/api/auth/login' && request.method === 'POST') return await login(request, env);
    if (path === '/api/auth/session' && request.method === 'GET') return json({ user: await authenticate(request, env, true), today: workingToday() });
    if (path === '/api/auth/logout' && request.method === 'POST') {
      const token = readToken(request);
      if (token) await statement(env.DB, 'DELETE FROM sessions WHERE token_hash = ?', await digest(token)).run();
      return json({}, 200, { 'set-cookie': sessionCookie(request, '', true) });
    }
    const user = await authenticate(request, env);
    if (path === '/api/state' && request.method === 'GET') return json(visibleState(await readState(env), user));
    if (path === '/api/files' && request.method === 'POST') return await upload(request, env, user);
    if (/^\/api\/files\/f-[a-f0-9-]+$/.test(path)) {
      const id = path.split('/').pop();
      if (request.method === 'GET') return await getFile(request, env, user, id);
      if (request.method === 'DELETE') return await deleteOrphan(env, user, id);
    }
    if (request.method === 'POST') return await mutate(request, env, user, path);
    throw new ApiError(404, 'Страница API не найдена.');
  } catch (error) {
    if (!(error instanceof ApiError)) console.error('ARZU request failed:', error.message);
    return json({ error: error instanceof ApiError ? error.message : 'Не удалось выполнить запрос. Повторите попытку позже.' }, error instanceof ApiError ? error.status : 500);
  }
}
