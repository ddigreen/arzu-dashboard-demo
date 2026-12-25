import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import { todayIn } from '../shared/dates';
import {
  articleBodySchema, articleUpdateSchema, classifySchema, correctionBodySchema, counterpartyBodySchema, counterpartyUpdateSchema,
  draftBodySchema, firstIssue, itemBodySchema, itemUpdateSchema, openingBodySchema, planBodySchema, returnBodySchema,
  taskBodySchema, taskStatusSchema, taskUpdateSchema, userCreateSchema, userUpdateSchema, versionBodySchema,
  accessPasswordSchema, accessTokenSchema, forgotSchema, profilePasswordSchema,
} from '../shared/schemas';
import {
  cashflow, classifyOperation, createArticle, createCounterparty, customerDebts, exportCsv, listArticles, listCounterparties, pnl,
  updateArticle, updateCounterparty,
} from './accounting';
import { assignees, createTask, listTasks, setTaskStatus, updateTask } from './tasks';
import { canReadReports } from '../shared/depts';
import { authenticate, login, logout } from './auth';
import { createItem, deleteItemPhoto, listItems, loadItemPhoto, saveItemPhoto, updateItem } from './catalog';
import { type AppEnv, ApiError, badRequest, forbidden, notFound } from './core';
import { reviewChecks } from './checks';
import { dayContext, itemDays, listSettings, metrics, setOpening, setPlan, stockBefore } from './metrics';
import {
  dayStatus, discardCorrection, getDay, history, listReports, loadReport, previousReport, pulse, reportCalendar, review, reviewQueue, saveDraft,
  startCorrection, submit, undoReview,
} from './reports';
import { changeOwnPassword, deleteAvatar, endOtherSessions, loadAvatar, requestPasswordReset, saveAvatar } from './profile';
import { addPhoto, deletePhoto, loadPhoto } from './photos';
import { sameOrigin } from './security';
import { accessLinkInfo, createAccessLink, createUser, listUsers, mayManageUsers, setPasswordByLink, updateUser } from './users';

export const app = new Hono<AppEnv>().basePath('/api');

const today = (c: Context<AppEnv>) => todayIn(c.env.APP_TIMEZONE || 'Asia/Almaty');

async function body<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw badRequest('Тело запроса должно быть JSON.'); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw badRequest(firstIssue(parsed.error));
  return parsed.data;
}

app.onError((error, c) => {
  if (error instanceof ApiError) return c.json({ error: error.message, ...(error.body ?? {}) }, error.status);
  console.error('ARZU request failed', error);
  return c.json({ error: 'Не удалось выполнить запрос. Повторите попытку позже.' }, 500);
});
app.notFound(c => c.json({ error: 'Адрес API не найден.' }, 404));

app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && !sameOrigin(c.req.raw)) throw forbidden('Запрос отклонён: другой источник.');
  await next();
  // Profile photos set their own long cache (their URL changes with every new photo).
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

app.get('/health', c => c.json({ ok: true }));

app.post('/auth/login', async c => {
  const raw = (await c.req.json().catch(() => ({}))) as { login?: unknown; password?: unknown };
  if (typeof raw.login !== 'string' || typeof raw.password !== 'string' || !raw.login || !raw.password) {
    throw badRequest('Введите логин и пароль.');
  }
  const { me, cookie } = await login(c.env, c.req.raw, raw.login, raw.password);
  c.header('Set-Cookie', cookie);
  return c.json({ user: me, today: today(c) });
});

app.post('/auth/logout', async c => {
  c.header('Set-Cookie', await logout(c.env, c.req.raw));
  return c.json({ ok: true });
});

// "Забыли пароль?" (no session): the answer is the same whether the login exists or not.
app.post('/auth/forgot', async c => {
  await requestPasswordReset(c.env.DB, (await body(c, forgotSchema)).login);
  return c.json({ ok: true });
});

// One-time links (no session yet). The token travels in the body, never in a URL the server logs.
app.post('/access/info', async c => c.json(await accessLinkInfo(c.env.DB, (await body(c, accessTokenSchema)).token)));
app.post('/access/password', async c => {
  const { me, cookie } = await setPasswordByLink(c.env, c.req.url, await body(c, accessPasswordSchema));
  c.header('Set-Cookie', cookie);
  return c.json({ user: me, today: today(c) });
});

// Everything below requires a valid session.
app.use('*', async (c, next) => {
  const user = await authenticate(c.env, c.req.raw);
  if (!user) throw new ApiError(401, 'Сессия завершена. Войдите снова.');
  c.set('user', user);
  await next();
});

app.get('/me', c => c.json({ user: c.get('user'), today: today(c) }));

// ---- own profile ----
app.put('/profile/avatar', async c => c.json(await saveAvatar(c.env.DB, c.get('user'), await c.req.arrayBuffer())));
app.delete('/profile/avatar', async c => {
  await deleteAvatar(c.env.DB, c.get('user'));
  return c.json({ avatar: null });
});
app.post('/profile/password', async c => {
  c.header('Set-Cookie', await changeOwnPassword(c.env, c.req.raw, c.get('user'), await body(c, profilePasswordSchema)));
  return c.json({ ok: true });
});
app.post('/profile/sessions/end-others', async c => c.json(await endOtherSessions(c.env.DB, c.req.raw, c.get('user'))));
// Colleagues' photos (in «Сотрудники», the menu): any signed-in person; ?v= changes with each new photo.
app.get('/avatars/:id', async c => {
  const { mime, bytes } = await loadAvatar(c.env.DB, c.req.param('id'));
  return new Response(bytes.slice().buffer, { headers: { 'Content-Type': mime, 'Cache-Control': 'private, max-age=31536000, immutable' } });
});
app.get('/pulse', async c => c.json(await pulse(c.env.DB, c.get('user'), today(c))));

// ---- catalog ----
app.get('/items', async c => c.json(await listItems(c.env.DB, c.get('user'), c.req.query('archived') === '1')));
app.post('/items', async c => c.json(await createItem(c.env.DB, c.get('user'), await body(c, itemBodySchema)), 201));
app.put('/items/:id', async c => c.json(await updateItem(c.env.DB, c.get('user'), c.req.param('id'), await body(c, itemUpdateSchema))));
// Product photo: ?v= in the URL changes with every new photo, so it may be cached for long.
app.put('/items/:id/photo', async c => c.json(await saveItemPhoto(c.env.DB, c.get('user'), c.req.param('id'), await c.req.arrayBuffer())));
app.delete('/items/:id/photo', async c => c.json(await deleteItemPhoto(c.env.DB, c.get('user'), c.req.param('id'))));
app.get('/items/:id/photo', async c => {
  const { mime, bytes } = await loadItemPhoto(c.env.DB, c.get('user'), c.req.param('id'));
  return new Response(bytes.slice().buffer, { headers: { 'Content-Type': mime, 'Cache-Control': 'private, max-age=31536000, immutable' } });
});

// ---- daily reports ----
app.get('/days/:dept/:date', async c =>
  c.json(await getDay(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date'), today(c))));
app.put('/days/:dept/:date/draft', async c =>
  c.json(await saveDraft(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date'), today(c), await body(c, draftBodySchema))));
app.post('/days/:dept/:date/correction', async c =>
  c.json(await startCorrection(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date'), await body(c, correctionBodySchema)), 201));
app.get('/days/:dept/:date/previous', async c =>
  c.json({ report: await previousReport(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date')) }));
app.get('/days/:dept/:date/context', async c =>
  c.json(await dayContext(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date'))));
app.get('/report-calendar', async c => {
  const t = today(c);
  return c.json(await reportCalendar(c.env.DB, c.get('user'), c.req.query('from') ?? t, c.req.query('to') ?? t));
});
app.get('/day-status', async c => c.json(await dayStatus(c.env.DB, c.get('user'), c.req.query('date') ?? today(c))));
// Photos of documents attached to a report.
app.put('/reports/:id/photos', async c => c.json(await addPhoto(c.env.DB, c.get('user'), c.req.param('id'), await c.req.arrayBuffer()), 201));
app.delete('/photos/:id', async c => {
  await deletePhoto(c.env.DB, c.get('user'), c.req.param('id'));
  return c.json({ ok: true });
});
app.get('/photos/:id', async c => {
  const { mime, bytes } = await loadPhoto(c.env.DB, c.get('user'), c.req.param('id'));
  return new Response(bytes.slice().buffer, { headers: { 'Content-Type': mime, 'Cache-Control': 'private, max-age=31536000, immutable' } });
});
app.get('/days/:dept/:date/history', async c =>
  c.json(await history(c.env.DB, c.get('user'), c.req.param('dept'), c.req.param('date'))));

app.get('/reports', async c => {
  const t = today(c);
  return c.json(await listReports(c.env.DB, c.get('user'), {
    from: c.req.query('from') ?? t, to: c.req.query('to') ?? t,
    dept: c.req.query('dept') || null, status: c.req.query('status') || null,
  }));
});
app.get('/reports/:id', async c => {
  const report = await loadReport(c.env.DB, c.req.param('id'));
  if (!report) throw notFound('Отчёт не найден.');
  if (!canReadReports(c.get('user').grants, report.dept)) throw forbidden();
  return c.json(report);
});
app.post('/reports/:id/submit', async c => {
  const { baseVersion } = await body(c, versionBodySchema);
  return c.json(await submit(c.env.DB, c.get('user'), c.req.param('id'), baseVersion, today(c)));
});
app.post('/reports/:id/approve', async c => {
  const { baseVersion } = await body(c, versionBodySchema);
  return c.json(await review(c.env.DB, c.get('user'), c.req.param('id'), baseVersion, 'approve', null));
});
app.post('/reports/:id/return', async c => {
  const { baseVersion, reason } = await body(c, returnBodySchema);
  return c.json(await review(c.env.DB, c.get('user'), c.req.param('id'), baseVersion, 'return', reason));
});
app.post('/reports/:id/undo-review', async c => {
  const { baseVersion } = await body(c, versionBodySchema);
  return c.json(await undoReview(c.env.DB, c.get('user'), c.req.param('id'), baseVersion));
});
app.post('/reports/:id/discard', async c => {
  const { baseVersion } = await body(c, versionBodySchema);
  await discardCorrection(c.env.DB, c.get('user'), c.req.param('id'), baseVersion);
  return c.json({ ok: true });
});
app.get('/review-queue', async c => c.json(await reviewQueue(c.env.DB, c.get('user'))));
app.get('/review-queue/checks', async c => c.json(await reviewChecks(c.env.DB, c.get('user'))));

// ---- metrics & settings ----
app.get('/metrics', async c => {
  const t = today(c);
  return c.json(await metrics(c.env.DB, c.get('user'), c.req.query('from') ?? t, c.req.query('to') ?? t));
});
app.get('/metrics/items', async c => {
  const t = today(c);
  return c.json(await itemDays(c.env.DB, c.get('user'), c.req.query('from') ?? t, c.req.query('to') ?? t));
});
app.get('/warehouse/stock', async c => c.json(await stockBefore(c.env.DB, c.get('user'), c.req.query('date') ?? today(c))));
app.get('/settings', async c => c.json(await listSettings(c.env.DB, c.get('user'))));
app.put('/settings/plan', async c => {
  const b = await body(c, planBodySchema);
  await setPlan(c.env.DB, c.get('user'), b);
  return c.json(await listSettings(c.env.DB, c.get('user')));
});
app.put('/settings/opening', async c => {
  const b = await body(c, openingBodySchema);
  await setOpening(c.env.DB, c.get('user'), b.date, b.amountTiyn);
  return c.json(await listSettings(c.env.DB, c.get('user')));
});

// ---- tasks ----
app.get('/tasks', async c => c.json(await listTasks(c.env.DB, c.get('user'), today(c), {
  dept: c.req.query('dept') || null, activeOn: c.req.query('activeOn') || null, status: c.req.query('status') || null,
})));
app.get('/tasks/assignees', async c => c.json(await assignees(c.env.DB, c.get('user'), c.req.query('dept') ?? '')));
app.post('/tasks', async c => c.json(await createTask(c.env.DB, c.get('user'), await body(c, taskBodySchema), today(c)), 201));
app.put('/tasks/:id', async c => c.json(await updateTask(c.env.DB, c.get('user'), c.req.param('id'), await body(c, taskUpdateSchema), today(c))));
app.post('/tasks/:id/status', async c => {
  const b = await body(c, taskStatusSchema);
  return c.json(await setTaskStatus(c.env.DB, c.get('user'), c.req.param('id'), b.baseVersion, b.status, today(c)));
});

// ---- accounting ----
app.get('/articles', async c => c.json(await listArticles(c.env.DB, c.get('user'))));
app.post('/articles', async c => c.json(await createArticle(c.env.DB, c.get('user'), await body(c, articleBodySchema)), 201));
app.put('/articles/:id', async c => {
  await updateArticle(c.env.DB, c.get('user'), c.req.param('id'), await body(c, articleUpdateSchema));
  return c.json({ ok: true });
});
app.get('/counterparties', async c => c.json(await listCounterparties(c.env.DB, c.get('user'))));
app.post('/counterparties', async c => c.json(await createCounterparty(c.env.DB, c.get('user'), await body(c, counterpartyBodySchema)), 201));
app.put('/counterparties/:id', async c => {
  await updateCounterparty(c.env.DB, c.get('user'), c.req.param('id'), await body(c, counterpartyUpdateSchema));
  return c.json({ ok: true });
});
app.get('/accounting/pnl', async c => {
  const month = today(c).slice(0, 7);
  return c.json(await pnl(c.env.DB, c.get('user'), c.req.query('from') ?? month, c.req.query('to') ?? month, today(c)));
});
app.get('/accounting/cashflow', async c => c.json(await cashflow(c.env.DB, c.get('user'), c.req.query('month') ?? today(c).slice(0, 7), today(c))));
app.put('/accounting/operations/:reportId/:opId', async c => {
  const { articleId } = await body(c, classifySchema);
  await classifyOperation(c.env.DB, c.get('user'), c.req.param('reportId'), c.req.param('opId'), articleId);
  return c.json({ ok: true });
});
app.get('/accounting/receivables', async c => c.json(await customerDebts(c.env.DB, c.get('user'), c.req.query('asOf') ?? today(c))));
app.get('/export/:kind{[a-z]+\\.csv}', async c => {
  const kind = c.req.param('kind').replace('.csv', '');
  const t = today(c);
  const csv = await exportCsv(c.env.DB, c.get('user'), kind, c.req.query('from') ?? t, c.req.query('to') ?? t, t);
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="arzu-${kind}-${c.req.query('from') ?? t}.csv"`,
      'cache-control': 'no-store',
    },
  });
});

// ---- users (administrator and director; see users.ts for who may change whom) ----
app.use('/users/*', async (c, next) => {
  if (!mayManageUsers(c.get('user').grants)) throw forbidden('Сотрудниками управляют руководитель и администратор.');
  await next();
});
app.use('/users', async (c, next) => {
  if (!mayManageUsers(c.get('user').grants)) throw forbidden('Сотрудниками управляют руководитель и администратор.');
  await next();
});
app.get('/users', async c => c.json(await listUsers(c.env.DB)));
app.post('/users', async c => {
  const id = await createUser(c.env, c.get('user'), await body(c, userCreateSchema));
  return c.json({ id }, 201);
});
app.put('/users/:id', async c => {
  await updateUser(c.env, c.get('user'), c.req.param('id'), await body(c, userUpdateSchema));
  return c.json({ ok: true });
});
app.post('/users/:id/link', async c => c.json(await createAccessLink(c.env.DB, c.get('user'), c.req.param('id')), 201));
