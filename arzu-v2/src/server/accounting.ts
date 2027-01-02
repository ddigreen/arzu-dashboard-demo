import type { z } from 'zod';
import {
  type AccrualRow, type PartyInfo, type PartyMove, counterpartyKey, isMonth, monthEnd, monthOf, monthStart, monthsInRange,
  profitAndLoss, receivables, toCsv,
} from '../shared/accounting';
import { can, isAdmin, isCompanyReviewer } from '../shared/depts';
import { isIsoDate } from '../shared/dates';
import { cashBalance } from '../shared/metrics';
import type {
  articleBodySchema, articleUpdateSchema, counterpartyBodySchema, counterpartyUpdateSchema,
} from '../shared/schemas';
import type { Article, Cashflow, CashflowArticle, CashflowOperation, Counterparty, PnlMonth, Receivable } from '../shared/types';
import {
  type SessionUser, badRequest, conflict, eventStatement, forbidden, guard, isGuardFailure, isUniqueFailure, newId, notFound, nowIso,
} from './core';
import { loadOpenings } from './metrics';

// ---------- permissions ----------

const manager = (u: SessionUser) => isAdmin(u.grants) || isCompanyReviewer(u.grants);
export const isAccountant = (u: SessionUser) => can(u.grants, 'enter', 'accounting');
export const accountingAccess = (u: SessionUser) => isAccountant(u) || can(u.grants, 'view', 'accounting');
const mayManageDirectories = (u: SessionUser) => isAccountant(u) || manager(u);
const mayReadArticles = (u: SessionUser) =>
  accountingAccess(u) || can(u.grants, 'enter', 'finance') || can(u.grants, 'view', 'finance') || isAdmin(u.grants);
const mayReadParties = (u: SessionUser) => mayReadArticles(u) || can(u.grants, 'enter', 'sales') || can(u.grants, 'view', 'sales');

function requireAccounting(u: SessionUser) {
  if (!accountingAccess(u)) throw forbidden('Раздел бухгалтерии доступен бухгалтеру и руководителю.');
}

// ---------- articles ----------

interface ArticleRow { id: string; name: string; kind: 'expense' | 'income'; status: 'active' | 'archived'; position: number; version: number }

export async function listArticles(db: D1Database, user: SessionUser): Promise<Article[]> {
  if (!mayReadArticles(user)) throw forbidden();
  const { results } = await db.prepare('SELECT id, name, kind, status, position, version FROM articles ORDER BY kind, position, name')
    .all<ArticleRow>();
  return results;
}

export async function getArticles(db: D1Database, ids: string[]): Promise<Map<string, ArticleRow>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const { results } = await db.prepare(`SELECT * FROM articles WHERE id IN (${unique.map(() => '?').join(', ')})`)
    .bind(...unique).all<ArticleRow>();
  return new Map(results.map(r => [r.id, r]));
}

export async function createArticle(db: D1Database, user: SessionUser, body: z.infer<typeof articleBodySchema>): Promise<Article> {
  if (!mayManageDirectories(user)) throw forbidden('Статьи ведёт бухгалтер.');
  const id = newId('ar');
  const now = nowIso();
  const position = (await db.prepare('SELECT COALESCE(MAX(position), 0) + 10 AS p FROM articles WHERE kind = ?').bind(body.kind)
    .first<{ p: number }>())?.p ?? 10;
  try {
    await db.batch([
      db.prepare('INSERT INTO articles (id, name, kind, status, position, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
        .bind(id, body.name, body.kind, body.status, position, now, now),
      eventStatement(db, user, 'article', id, 'Статья создана', body.name),
    ]);
  } catch (error) {
    if (isUniqueFailure(error, 'articles')) throw badRequest('Такая статья уже есть.');
    throw error;
  }
  return (await listArticles(db, user)).find(a => a.id === id)!;
}

export async function updateArticle(db: D1Database, user: SessionUser, id: string, body: z.infer<typeof articleUpdateSchema>) {
  if (!mayManageDirectories(user)) throw forbidden('Статьи ведёт бухгалтер.');
  const current = (await getArticles(db, [id])).get(id);
  if (!current) throw notFound('Статья не найдена.');
  if (current.kind !== body.kind) throw badRequest('Тип статьи изменить нельзя.');
  try {
    await db.batch([
      db.prepare('UPDATE articles SET name = ?, status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?')
        .bind(body.name, body.status, nowIso(), id, body.baseVersion),
      guard(db, 'SELECT changes() = 1'),
      eventStatement(db, user, 'article', id, 'Статья изменена', `${current.name} → ${body.name}`),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Статью уже изменили.');
    if (isUniqueFailure(error, 'articles')) throw badRequest('Такая статья уже есть.');
    throw error;
  }
}

// ---------- counterparties ----------

interface PartyRow {
  id: string; name: string; bin: string | null; kind: Counterparty['kind']; opening_debt_tiyn: number; opening_date: string | null;
  status: Counterparty['status']; version: number;
}
const toParty = (r: PartyRow): Counterparty => ({
  id: r.id, name: r.name, bin: r.bin, kind: r.kind, openingDebtTiyn: r.opening_debt_tiyn, openingDate: r.opening_date,
  status: r.status, version: r.version,
});

export async function listCounterparties(db: D1Database, user: SessionUser): Promise<Counterparty[]> {
  if (!mayReadParties(user)) throw forbidden();
  const { results } = await db.prepare('SELECT * FROM counterparties ORDER BY name COLLATE NOCASE').all<PartyRow>();
  return results.map(toParty);
}

function checkOpening(body: z.infer<typeof counterpartyBodySchema>) {
  if (body.openingDate !== null && !isIsoDate(body.openingDate)) throw badRequest('Некорректная дата начального долга.');
  if (body.openingDebtTiyn !== 0 && body.openingDate === null) throw badRequest('Укажите дату, на которую известен начальный долг.');
}

export async function createCounterparty(db: D1Database, user: SessionUser, body: z.infer<typeof counterpartyBodySchema>) {
  const staff = can(user.grants, 'enter', 'sales') || can(user.grants, 'enter', 'finance');
  if (!mayManageDirectories(user) && !staff) throw forbidden();
  // Staff may add a name; opening balances are set by accounting only.
  if (!mayManageDirectories(user) && (body.openingDebtTiyn !== 0 || body.openingDate !== null)) {
    throw forbidden('Начальный долг указывает бухгалтер.');
  }
  checkOpening(body);
  const id = newId('cp');
  const now = nowIso();
  try {
    await db.batch([
      db.prepare(`INSERT INTO counterparties (id, name, bin, kind, opening_debt_tiyn, opening_date, status, version, created_by,
          created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
        .bind(id, body.name, body.bin, body.kind, body.openingDebtTiyn, body.openingDate, body.status, user.id, now, now),
      eventStatement(db, user, 'counterparty', id, 'Контрагент добавлен', body.name),
    ]);
  } catch (error) {
    if (isUniqueFailure(error, 'counterparties')) throw badRequest('Контрагент с таким названием уже есть.');
    throw error;
  }
  const row = await db.prepare('SELECT * FROM counterparties WHERE id = ?').bind(id).first<PartyRow>();
  return toParty(row!);
}

export async function updateCounterparty(db: D1Database, user: SessionUser, id: string, body: z.infer<typeof counterpartyUpdateSchema>) {
  if (!mayManageDirectories(user)) throw forbidden('Контрагентов изменяет бухгалтер.');
  checkOpening(body);
  try {
    await db.batch([
      db.prepare(`UPDATE counterparties SET name = ?, bin = ?, kind = ?, opening_debt_tiyn = ?, opening_date = ?, status = ?,
          version = version + 1, updated_at = ? WHERE id = ? AND version = ?`)
        .bind(body.name, body.bin, body.kind, body.openingDebtTiyn, body.openingDate, body.status, nowIso(), id, body.baseVersion),
      guard(db, 'SELECT changes() = 1'),
      eventStatement(db, user, 'counterparty', id, 'Контрагент изменён', body.name),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Карточку уже изменили. Откройте её заново.');
    if (isUniqueFailure(error, 'counterparties')) throw badRequest('Контрагент с таким названием уже есть.');
    throw error;
  }
}

// ---------- profit and loss ----------

export async function pnl(db: D1Database, user: SessionUser, from: string, to: string, today: string): Promise<PnlMonth[]> {
  requireAccounting(user);
  if (!isMonth(from) || !isMonth(to) || from > to) throw badRequest('Некорректный период: укажите месяцы ГГГГ-ММ.');
  const months = monthsInRange(from, to);
  if (months.length > 24) throw badRequest('Не больше 24 месяцев.');
  const [sales, accruals] = await db.batch([
    db.prepare(`SELECT r.date, COALESCE(SUM(l.amount_tiyn), 0) AS revenue FROM reports r LEFT JOIN sales_lines l ON l.report_id = r.id
      WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date BETWEEN ? AND ? GROUP BY r.id`).bind(monthStart(from), monthEnd(to)),
    // Prefer the approved monthly report; otherwise preview the open one.
    db.prepare(`SELECT r.date, r.status, l.article_id, l.article_name, l.article_kind, l.amount_tiyn
      FROM reports r JOIN accounting_lines l ON l.report_id = r.id
      WHERE r.dept = 'accounting' AND r.date BETWEEN ? AND ? AND l.amount_tiyn IS NOT NULL
        AND (r.status = 'approved' OR (r.status IN ('draft', 'submitted', 'returned')
          AND NOT EXISTS (SELECT 1 FROM reports a WHERE a.dept = 'accounting' AND a.date = r.date AND a.status = 'approved')))`)
      .bind(monthStart(from), monthStart(to)),
  ]);
  const accrualRows: AccrualRow[] = (accruals.results as Array<Record<string, string | number>>).map(r => ({
    month: monthOf(r.date as string), status: r.status === 'approved' ? 'approved' : 'pending',
    articleId: r.article_id as string, name: r.article_name as string, kind: r.article_kind as 'expense' | 'income',
    amountTiyn: r.amount_tiyn as number,
  }));
  return profitAndLoss(months, today,
    (sales.results as Array<Record<string, string | number>>).map(r => ({ date: r.date as string, revenueTiyn: r.revenue as number })),
    accrualRows);
}

// ---------- cash flow (ДДС) ----------

export async function cashflow(db: D1Database, user: SessionUser, month: string, today: string): Promise<Cashflow> {
  requireAccounting(user);
  if (!isMonth(month)) throw badRequest('Укажите месяц ГГГГ-ММ.');
  const start = monthStart(month);
  const end = monthEnd(month) < today ? monthEnd(month) : today;
  const [ops, articles, days] = await db.batch([
    db.prepare(`SELECT r.id AS report_id, r.date, o.id, o.direction, o.amount_tiyn, o.purpose, o.counterparty, o.article_id
      FROM reports r JOIN cash_operations o ON o.report_id = r.id
      WHERE r.dept = 'finance' AND r.status = 'approved' AND r.date BETWEEN ? AND ? AND r.no_activity = 0 AND o.amount_tiyn IS NOT NULL
      ORDER BY r.date, o.position`).bind(start, end),
    db.prepare('SELECT id, name FROM articles'),
    db.prepare(`SELECT COUNT(*) AS n FROM reports WHERE dept = 'finance' AND status = 'approved' AND date BETWEEN ? AND ?`).bind(start, end),
  ]);
  const names = new Map((articles.results as Array<{ id: string; name: string }>).map(a => [a.id, a.name]));
  const operations: CashflowOperation[] = (ops.results as Array<Record<string, string | number | null>>).map(o => ({
    reportId: o.report_id as string, opId: o.id as string, date: o.date as string, direction: o.direction as CashflowOperation['direction'],
    amountTiyn: o.amount_tiyn as number, purpose: o.purpose as string, counterparty: (o.counterparty as string | null) ?? null,
    articleId: (o.article_id as string | null) ?? null,
  }));
  const byArticle = new Map<string, CashflowArticle>();
  for (const o of operations) {
    if (o.direction === 'transfer') continue;
    const key = o.articleId ?? '';
    const a = byArticle.get(key) ?? { articleId: o.articleId, name: o.articleId ? names.get(o.articleId) ?? 'Статья удалена' : 'Без статьи', inflowTiyn: 0, outflowTiyn: 0 };
    if (o.direction === 'in') a.inflowTiyn += o.amountTiyn; else a.outflowTiyn += o.amountTiyn;
    byArticle.set(key, a);
  }
  // Opening = balance at the end of the previous day; closing = at the end of the month (or today).
  const openings = await loadOpenings(db, end);
  const earliest = openings.reduce<string | null>((m, o) => (m === null || o.date < m ? o.date : m), null);
  const { results: rows } = await db.prepare(
    `SELECT r.date, r.no_activity,
       COALESCE(SUM(CASE WHEN o.direction = 'in' THEN o.amount_tiyn END), 0) AS inflow,
       COALESCE(SUM(CASE WHEN o.direction = 'out' THEN o.amount_tiyn END), 0) AS outflow
     FROM reports r LEFT JOIN cash_operations o ON o.report_id = r.id
     WHERE r.dept = 'finance' AND r.status = 'approved' AND r.date BETWEEN ? AND ? GROUP BY r.id`,
  ).bind(earliest ?? start, end).all<Record<string, number | string>>();
  const financeRows = rows.map(r => ({
    date: r.date as string, noActivity: r.no_activity === 1, inflowTiyn: r.inflow as number, outflowTiyn: r.outflow as number,
    opexTiyn: 0, transferTiyn: 0,
  }));
  const dayBefore = new Date(Date.parse(start) - 86_400_000).toISOString().slice(0, 10);
  const opening = openings.some(o => o.date === start)
    ? { balance: { valueTiyn: openings.find(o => o.date === start)!.amountTiyn, reason: null } }
    : cashBalance(dayBefore, financeRows, openings);
  const closing = cashBalance(end, financeRows, openings);
  const inflow = operations.filter(o => o.direction === 'in').reduce((s, o) => s + o.amountTiyn, 0);
  const outflow = operations.filter(o => o.direction === 'out').reduce((s, o) => s + o.amountTiyn, 0);
  return {
    month, openingTiyn: opening.balance.valueTiyn, closingTiyn: closing.balance.valueTiyn,
    balanceReason: closing.balance.reason, inflowTiyn: inflow, outflowTiyn: outflow,
    daysApproved: (days.results[0] as { n: number }).n, daysExpected: start <= today ? Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1 : 0,
    byArticle: [...byArticle.values()].sort((a, b) => (b.inflowTiyn + b.outflowTiyn) - (a.inflowTiyn + a.outflowTiyn)),
    operations,
  };
}

/**
 * The accountant classifies an approved payment by article. Amounts and the report
 * itself are untouched; the change is recorded in the report's history.
 */
export async function classifyOperation(db: D1Database, user: SessionUser, reportId: string, opId: string, articleId: string | null) {
  if (!isAccountant(user) && !isCompanyReviewer(user.grants)) throw forbidden('Статью назначает бухгалтер.');
  const op = await db.prepare(`SELECT o.direction, o.article_id, o.amount_tiyn, r.dept, r.date FROM cash_operations o
    JOIN reports r ON r.id = o.report_id WHERE o.report_id = ? AND o.id = ?`).bind(reportId, opId)
    .first<{ direction: string; article_id: string | null; amount_tiyn: number; dept: string; date: string }>();
  if (!op || op.dept !== 'finance') throw notFound('Операция не найдена.');
  if (articleId !== null) {
    const article = (await getArticles(db, [articleId])).get(articleId);
    if (!article) throw badRequest('Статья не найдена.');
    if (op.direction === 'transfer') throw badRequest('Внутренний перевод не относится ни к доходам, ни к расходам.');
    if ((op.direction === 'in') !== (article.kind === 'income')) throw badRequest('Тип статьи не совпадает с направлением платежа.');
  }
  await db.batch([
    db.prepare('UPDATE cash_operations SET article_id = ? WHERE report_id = ? AND id = ?').bind(articleId, reportId, opId),
    eventStatement(db, user, 'report', `finance:${op.date}`, 'Бухгалтер указал статью платежа', `${(op.amount_tiyn / 100).toFixed(2)} ₸ → ${articleId ?? 'без статьи'}`),
  ]);
}

// ---------- receivables ----------

export async function customerDebts(db: D1Database, user: SessionUser, asOf: string): Promise<Receivable[]> {
  requireAccounting(user);
  if (!isIsoDate(asOf)) throw badRequest('Некорректная дата.');
  const [sales, payments, parties] = await db.batch([
    db.prepare(`SELECT l.customer AS name, r.date, l.amount_tiyn FROM sales_lines l JOIN reports r ON r.id = l.report_id
      WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date <= ? AND l.customer IS NOT NULL AND l.amount_tiyn IS NOT NULL`).bind(asOf),
    db.prepare(`SELECT o.counterparty AS name, r.date, o.amount_tiyn FROM cash_operations o JOIN reports r ON r.id = o.report_id
      WHERE r.dept = 'finance' AND r.status = 'approved' AND r.date <= ? AND o.direction = 'in' AND o.counterparty IS NOT NULL
        AND o.amount_tiyn IS NOT NULL`).bind(asOf),
    db.prepare(`SELECT id, name, bin, opening_debt_tiyn, opening_date FROM counterparties WHERE kind IN ('customer', 'both') AND status = 'active'`),
  ]);
  const moves = (rows: unknown[]): PartyMove[] => (rows as Array<Record<string, string | number>>)
    .filter(r => counterpartyKey(r.name as string))
    .map(r => ({ name: (r.name as string).trim(), date: r.date as string, amountTiyn: r.amount_tiyn as number }));
  const info: PartyInfo[] = (parties.results as Array<Record<string, string | number | null>>).map(p => ({
    id: p.id as string, name: p.name as string, bin: (p.bin as string | null) ?? null,
    openingDebtTiyn: p.opening_debt_tiyn as number, openingDate: (p.opening_date as string | null) ?? null,
  }));
  return receivables(asOf, moves(sales.results), moves(payments.results), info);
}

// ---------- CSV export ----------

const money = (tiyn: number | null) => (tiyn === null ? null : (tiyn / 100).toFixed(2).replace('.', ','));

export async function exportCsv(db: D1Database, user: SessionUser, kind: string, from: string, to: string, today: string): Promise<string> {
  requireAccounting(user);
  if (kind === 'pnl') {
    const rows = await pnl(db, user, from.slice(0, 7), to.slice(0, 7), today);
    return toCsv(['Месяц', 'Выручка', 'Прочие доходы', 'Расходы', 'Прибыль', 'Рентабельность, %', 'Месячный отчёт'],
      rows.map(r => [r.month, money(r.revenueTiyn), money(r.otherIncomeTiyn), money(r.expensesTiyn), money(r.profitTiyn),
        r.marginPct === null ? null : String(r.marginPct).replace('.', ','),
        r.accrualStatus === 'approved' ? 'подтверждён' : r.accrualStatus === 'pending' ? 'не подтверждён' : 'нет']));
  }
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw badRequest('Некорректный период.');
  if (kind === 'cash') {
    const { results } = await db.prepare(`SELECT r.date, o.direction, o.amount_tiyn, o.purpose, o.counterparty, a.name AS article
      FROM reports r JOIN cash_operations o ON o.report_id = r.id LEFT JOIN articles a ON a.id = o.article_id
      WHERE r.dept = 'finance' AND r.status = 'approved' AND r.date BETWEEN ? AND ? ORDER BY r.date, o.position`).bind(from, to)
      .all<Record<string, string | number | null>>();
    const dir = { in: 'Поступление', out: 'Выплата', transfer: 'Перевод' } as Record<string, string>;
    return toCsv(['Дата', 'Тип', 'Сумма, ₸', 'Назначение', 'Контрагент', 'Статья'],
      results.map(r => [r.date as string, dir[r.direction as string], money(r.amount_tiyn as number), r.purpose as string,
        (r.counterparty as string | null) ?? null, (r.article as string | null) ?? null]));
  }
  if (kind === 'sales') {
    const { results } = await db.prepare(`SELECT r.date, l.item_name, l.item_variant, l.qty, l.unit, l.pieces, l.weight_mg,
        l.amount_tiyn, l.customer FROM reports r JOIN sales_lines l ON l.report_id = r.id
      WHERE r.dept = 'sales' AND r.status = 'approved' AND r.date BETWEEN ? AND ? ORDER BY r.date, l.position`).bind(from, to)
      .all<Record<string, string | number | null>>();
    return toCsv(['Дата', 'Позиция', 'Количество', 'Единица', 'Штук', 'Вес, кг', 'Сумма, ₸', 'Покупатель'],
      results.map(r => [r.date as string, r.item_variant ? `${r.item_name} · ${r.item_variant}` : (r.item_name as string),
        r.qty as number, r.unit as string, r.pieces as number,
        r.weight_mg === null ? null : ((r.weight_mg as number) / 1_000_000).toFixed(3).replace('.', ','),
        money(r.amount_tiyn as number | null), (r.customer as string | null) ?? null]));
  }
  throw notFound('Неизвестная выгрузка.');
}
