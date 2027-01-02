import type { z } from 'zod';
import { DAILY_DEPTS, DEPT_LABEL, can, canReadReports, deptsWith, type Dept, DEPTS, isAdmin, isCompanyReviewer } from '../shared/depts';
import { MIN_DATE, isIsoDate } from '../shared/dates';
import { NumberError, formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn, isProductionBoxUnit, piecesFor, weightMgFor } from '../shared/numbers';
import {
  type correctionBodySchema, type draftBodySchema, accountingProblems, dataSchemaFor, financeProblems, firstIssue,
  productionProblems, salesProblems, warehouseProblems,
} from '../shared/schemas';
import type {
  AccountingData, AccountingLine, CashOperation, DayStatus, DayView, DraftData, FinanceData, HistoryEvent, ProductionData, ProductionLine, Report,
  CalendarDay, ReportCalendar, ReportPhoto, ReportStatus, ReportSummary, ReportTotals, SalesData, SalesLine, WarehouseData, WarehouseLine,
} from '../shared/types';
import { getArticles } from './accounting';
import { getItems } from './catalog';
import { checkRange } from './metrics';
import { openRequests } from './profile';
import {
  type SessionUser, badRequest, conflict, eventStatement, forbidden, guard, isGuardFailure, isUniqueFailure, newId, notFound,
  nowIso,
} from './core';

const OPEN: ReportStatus[] = ['draft', 'submitted', 'returned'];
const EDITABLE: ReportStatus[] = ['draft', 'returned'];
const historyKey = (dept: string, date: string) => `${dept}:${date}`;

// ---------- reading ----------

interface ReportRow {
  id: string; dept: Dept; date: string; revision_no: number; supersedes_id: string | null; status: ReportStatus;
  version: number; last_client_mutation: string | null; no_activity: number; note: string | null;
  defect_pieces: number | null; raw_used_g: number | null; correction_reason: string | null; return_reason: string | null;
  created_by_name: string | null; updated_by_name: string | null; submitted_by_name: string | null; submitted_at: string | null;
  reviewed_by_name: string | null; reviewed_at: string | null; updated_at: string;
}

const REPORT_SELECT = `SELECT r.*, cu.name AS created_by_name, uu.name AS updated_by_name,
  su.name AS submitted_by_name, ru.name AS reviewed_by_name
  FROM reports r
  LEFT JOIN users cu ON cu.id = r.created_by
  LEFT JOIN users uu ON uu.id = r.updated_by
  LEFT JOIN users su ON su.id = r.submitted_by
  LEFT JOIN users ru ON ru.id = r.reviewed_by`;

export function totalsOf(
  lines: ProductionLine[], operations: CashOperation[], warehouseLines: WarehouseLine[] = [], salesLines: SalesLine[] = [],
  accountingLines: AccountingLine[] = [],
): ReportTotals {
  let pieces: number | null = null;
  let weightMg: number | null = null;
  let piecesWithoutWeight = 0;
  // A report belongs to one department, so only one of these lists is non-empty.
  for (const l of [...lines, ...salesLines]) {
    if (l.pieces === null) continue;
    pieces = (pieces ?? 0) + l.pieces;
    if (l.weightMg === null) piecesWithoutWeight += l.pieces;
    else weightMg = (weightMg ?? 0) + l.weightMg;
  }
  const sum = (pick: (o: CashOperation) => boolean) =>
    operations.reduce((s, o) => s + (pick(o) ? o.amountTiyn ?? 0 : 0), 0);
  return {
    pieces, weightMg, piecesWithoutWeight,
    revenueTiyn: salesLines.reduce((s, l) => s + (l.amountTiyn ?? 0), 0),
    receivedG: warehouseLines.reduce((s, l) => s + (l.receivedG ?? 0), 0),
    issuedG: warehouseLines.reduce((s, l) => s + (l.issuedG ?? 0), 0),
    countedLines: warehouseLines.filter(l => l.countedG !== null).length,
    expenseTiyn: accountingLines.reduce((s, l) => s + (l.articleKind === 'expense' ? l.amountTiyn ?? 0 : 0), 0),
    otherIncomeTiyn: accountingLines.reduce((s, l) => s + (l.articleKind === 'income' ? l.amountTiyn ?? 0 : 0), 0),
    inflowTiyn: sum(o => o.direction === 'in'),
    outflowTiyn: sum(o => o.direction === 'out'),
    opexTiyn: sum(o => o.direction === 'out' && o.isOpex),
    transferTiyn: sum(o => o.direction === 'transfer'),
  };
}

async function hydrate(db: D1Database, rows: ReportRow[]): Promise<Report[]> {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const marks = ids.map(() => '?').join(', ');
  const [lines, ops, whLines, saleLines, accLines, photos] = await db.batch([
    db.prepare(`SELECT * FROM production_lines WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
    db.prepare(`SELECT * FROM cash_operations WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
    db.prepare(`SELECT * FROM warehouse_lines WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
    db.prepare(`SELECT * FROM sales_lines WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
    db.prepare(`SELECT * FROM accounting_lines WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
    db.prepare(`SELECT id, report_id, size, created_at FROM report_photos WHERE report_id IN (${marks}) ORDER BY position`).bind(...ids),
  ]);
  const productLine = (l: Record<string, unknown>) => ({
    id: l.id as string, itemId: l.item_id as string, itemName: l.item_name as string,
    itemVariant: (l.item_variant as string | null) ?? null, unit: l.unit as string,
    piecesPerUnit: l.pieces_per_unit as number, qty: (l.qty as number | null) ?? null,
    pieces: (l.pieces as number | null) ?? null, mgPerPiece: (l.mg_per_piece as number | null) ?? null,
    weightMg: (l.weight_mg as number | null) ?? null,
  });
  const group = <T>(rows: Array<Record<string, unknown>>, map: (r: Record<string, unknown>) => T) => {
    const by = new Map<string, T[]>();
    for (const r of rows) by.set(r.report_id as string, [...(by.get(r.report_id as string) ?? []), map(r)]);
    return by;
  };
  const linesBy = group(lines.results as Array<Record<string, unknown>>, (l): ProductionLine => {
    const line = productLine(l);
    return { ...line, piecesPerUnit: l.packing_incomplete === 1 ? null : line.piecesPerUnit };
  });
  const whBy = group(whLines.results as Array<Record<string, unknown>>, (l): WarehouseLine => ({
    id: l.id as string, itemId: l.item_id as string, itemName: l.item_name as string,
    itemVariant: (l.item_variant as string | null) ?? null, receivedG: (l.received_g as number | null) ?? null,
    issuedG: (l.issued_g as number | null) ?? null, countedG: (l.counted_g as number | null) ?? null,
  }));
  const accBy = group(accLines.results as Array<Record<string, unknown>>, (l): AccountingLine => ({
    id: l.id as string, articleId: l.article_id as string, articleName: l.article_name as string,
    articleKind: l.article_kind as AccountingLine['articleKind'], amountTiyn: (l.amount_tiyn as number | null) ?? null,
    comment: (l.comment as string | null) ?? null,
  }));
  const salesBy = group(saleLines.results as Array<Record<string, unknown>>, (l): SalesLine => ({
    ...productLine(l), amountTiyn: (l.amount_tiyn as number | null) ?? null, customer: (l.customer as string | null) ?? null,
  }));
  const photosBy = group(photos.results as Array<Record<string, unknown>>, (p): ReportPhoto => ({
    id: p.id as string, size: p.size as number, createdAt: p.created_at as string,
  }));
  const opsBy = new Map<string, CashOperation[]>();
  for (const o of ops.results as Array<Record<string, unknown>>) {
    const list = opsBy.get(o.report_id as string) ?? [];
    list.push({
      id: o.id as string, direction: o.direction as CashOperation['direction'],
      amountTiyn: (o.amount_tiyn as number | null) ?? null, purpose: o.purpose as string,
      counterparty: (o.counterparty as string | null) ?? null, isOpex: o.is_opex === 1,
      articleId: (o.article_id as string | null) ?? null,
    });
    opsBy.set(o.report_id as string, list);
  }
  return rows.map(r => {
    const reportLines = linesBy.get(r.id) ?? [];
    const operations = opsBy.get(r.id) ?? [];
    const warehouseLines = whBy.get(r.id) ?? [];
    const salesLines = salesBy.get(r.id) ?? [];
    const accountingLines = accBy.get(r.id) ?? [];
    return {
      id: r.id, dept: r.dept, date: r.date, revisionNo: r.revision_no, supersedesId: r.supersedes_id, status: r.status,
      version: r.version, lastClientMutation: r.last_client_mutation, noActivity: r.no_activity === 1, note: r.note,
      defectPieces: r.defect_pieces, rawUsedG: r.raw_used_g, correctionReason: r.correction_reason,
      returnReason: r.return_reason, createdByName: r.created_by_name, updatedByName: r.updated_by_name,
      submittedByName: r.submitted_by_name, submittedAt: r.submitted_at, reviewedByName: r.reviewed_by_name,
      reviewedAt: r.reviewed_at, updatedAt: r.updated_at, lines: reportLines, operations, warehouseLines, salesLines,
      accountingLines, totals: totalsOf(reportLines, operations, warehouseLines, salesLines, accountingLines),
      photos: photosBy.get(r.id) ?? [],
    };
  });
}

export async function loadReport(db: D1Database, id: string): Promise<Report | null> {
  const row = await db.prepare(`${REPORT_SELECT} WHERE r.id = ?`).bind(id).first<ReportRow>();
  return row ? (await hydrate(db, [row]))[0] : null;
}

async function loadDayReports(db: D1Database, dept: Dept, date: string) {
  const { results } = await db.prepare(
    `${REPORT_SELECT} WHERE r.dept = ? AND r.date = ? AND r.status IN ('draft', 'submitted', 'returned', 'approved')`,
  ).bind(dept, date).all<ReportRow>();
  const reports = await hydrate(db, results);
  return {
    open: reports.find(r => OPEN.includes(r.status)) ?? null,
    approved: reports.find(r => r.status === 'approved') ?? null,
  };
}

function assertDept(dept: string): asserts dept is Dept {
  if (!(DEPTS as readonly string[]).includes(dept)) throw notFound('Участок не найден.');
}

function assertDate(date: string, today: string, dept?: Dept) {
  if (!isIsoDate(date) || date < MIN_DATE) throw badRequest('Некорректная дата отчёта.');
  if (date > today) throw badRequest('Нельзя заполнять отчёт за будущую дату.');
  // The monthly accounting report is keyed by the first day of its month.
  if (dept === 'accounting' && !date.endsWith('-01')) throw badRequest('Отчёт бухгалтерии составляется за месяц: дата — первое число.');
}

/** The latest report before `date` (approved first on that day): the source for "как в прошлый раз". */
export async function previousReport(db: D1Database, user: SessionUser, dept: string, date: string): Promise<Report | null> {
  assertDept(dept);
  if (!canReadReports(user.grants, dept)) throw forbidden();
  if (!isIsoDate(date)) throw badRequest('Некорректная дата.');
  const row = await db.prepare(
    `${REPORT_SELECT} WHERE r.dept = ? AND r.date < ? AND r.status IN ('draft', 'submitted', 'returned', 'approved') AND r.no_activity = 0
     ORDER BY r.date DESC, CASE r.status WHEN 'approved' THEN 0 ELSE 1 END LIMIT 1`,
  ).bind(dept, date).first<ReportRow>();
  return row ? (await hydrate(db, [row]))[0] : null;
}

/** "Кто не сдал отчёт": each daily department this reviewer checks, for one date. */
export async function dayStatus(db: D1Database, user: SessionUser, date: string): Promise<DayStatus> {
  if (!isIsoDate(date)) throw badRequest('Некорректная дата.');
  const depts = DAILY_DEPTS.filter(d => can(user.grants, 'review', d));
  if (!depts.length) throw forbidden();
  const marks = depts.map(() => '?').join(', ');
  const [reports, people] = await db.batch([
    db.prepare(`SELECT r.dept, r.status, r.no_activity, r.updated_at, u.name AS author FROM reports r LEFT JOIN users u ON u.id = r.created_by
      WHERE r.date = ? AND r.dept IN (${marks}) AND r.status IN ('draft', 'submitted', 'returned', 'approved')`).bind(date, ...depts),
    db.prepare(`SELECT g.dept, u.name FROM grants g JOIN users u ON u.id = g.user_id
      WHERE g.permission = 'enter' AND u.status = 'active' AND g.dept IN (${marks}) ORDER BY u.name`).bind(...depts),
  ]);
  const rows = reports.results as Array<{ dept: Dept; status: ReportStatus; no_activity: number; updated_at: string; author: string | null }>;
  const names = people.results as Array<{ dept: Dept; name: string }>;
  return {
    date,
    depts: depts.map(dept => {
      // Approved wins; an open correction next to it does not make the day "not submitted".
      const mine = rows.filter(r => r.dept === dept);
      const r = mine.find(x => x.status === 'approved') ?? mine[0] ?? null;
      return {
        dept, status: r ? r.status as DayStatus['depts'][number]['status'] : 'missing', noActivity: r?.no_activity === 1,
        author: r?.author ?? null, updatedAt: r?.updated_at ?? null, responsible: names.filter(n => n.dept === dept).map(n => n.name),
      };
    }),
  };
}

/** Statuses of every day in a period for the daily departments this person can read. */
export async function reportCalendar(db: D1Database, user: SessionUser, from: string, to: string): Promise<ReportCalendar> {
  checkRange(from, to);
  const depts = DAILY_DEPTS.filter(d => canReadReports(user.grants, d));
  if (!depts.length) throw forbidden();
  const { results } = await db.prepare(
    `SELECT dept, date, status, no_activity FROM reports
     WHERE date BETWEEN ? AND ? AND dept IN (${depts.map(() => '?').join(', ')}) AND status IN ('draft', 'submitted', 'returned', 'approved')
     ORDER BY date`,
  ).bind(from, to, ...depts).all<{ dept: Dept; date: string; status: CalendarDay['status']; no_activity: number }>();
  return {
    from, to,
    depts: depts.map(dept => {
      const days = new Map<string, CalendarDay>();
      for (const r of results) {
        if (r.dept !== dept) continue;
        const known = days.get(r.date);
        // The approved report is the day's status; an open correction is shown next to it.
        if (r.status === 'approved') {
          days.set(r.date, { date: r.date, status: 'approved', noActivity: r.no_activity === 1, correction: known ? (known.status as 'draft' | 'submitted' | 'returned') : null });
        } else if (known) known.correction = r.status;
        else days.set(r.date, { date: r.date, status: r.status, noActivity: r.no_activity === 1, correction: null });
      }
      return { dept, days: [...days.values()] };
    }),
  };
}

export async function getDay(db: D1Database, user: SessionUser, dept: string, date: string, today: string): Promise<DayView> {
  assertDept(dept);
  if (!canReadReports(user.grants, dept)) throw forbidden();
  if (!isIsoDate(date)) throw badRequest('Некорректная дата.');
  const { open, approved } = await loadDayReports(db, dept, date);
  return { dept, date, today, open, approved };
}

export function dataOf(report: Report): DraftData {
  if (report.dept === 'finance') {
    return { noActivity: report.noActivity, note: report.note, operations: report.operations };
  }
  if (report.dept === 'accounting') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.accountingLines.map(l => ({ id: l.id, articleId: l.articleId, amountTiyn: l.amountTiyn, comment: l.comment })),
    };
  }
  if (report.dept === 'warehouse') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.warehouseLines.map(l => ({ id: l.id, itemId: l.itemId, receivedG: l.receivedG, issuedG: l.issuedG, countedG: l.countedG })),
    };
  }
  if (report.dept === 'sales') {
    return {
      noActivity: report.noActivity, note: report.note,
      lines: report.salesLines.map(l => ({ id: l.id, itemId: l.itemId, unit: l.unit, qty: l.qty, amountTiyn: l.amountTiyn, customer: l.customer })),
    };
  }
  return {
    noActivity: report.noActivity, note: report.note, defectPieces: report.defectPieces, rawUsedG: report.rawUsedG,
    lines: report.lines.map(l => ({ id: l.id, itemId: l.itemId, unit: l.unit, qty: l.qty, piecesPerUnit: l.piecesPerUnit })),
  };
}

// ---------- draft ----------

/** Finished-goods lines (production and sales) with the packaging snapshot rule. */
async function productLines(
  db: D1Database, input: Array<{ id: string; itemId: string; unit: string; qty: number | null; piecesPerUnit?: number | null }>, previous: ProductionLine[],
  production = false,
): Promise<ProductionLine[]> {
  const prev = new Map(previous.map(l => [l.id, l]));
  const ids = new Set<string>();
  const needed = input.filter(l => {
    const p = prev.get(l.id);
    return !(p && p.itemId === l.itemId && p.unit === l.unit);
  }).map(l => l.itemId);
  const items = await getItems(db, needed);
  return input.map((line, index) => {
    const n = index + 1;
    if (ids.has(line.id)) throw badRequest(`Строка ${n}: повторяющийся идентификатор.`);
    ids.add(line.id);
    const p = prev.get(line.id);
    const customPacking = production && isProductionBoxUnit(line.unit);
    // The snapshot (name, unit factor, weight) is taken when a line is added and
    // kept afterwards, so catalog edits never silently change entered data.
    let snapshot: Omit<ProductionLine, 'id' | 'qty' | 'pieces' | 'weightMg'>;
    if (p && p.itemId === line.itemId && p.unit === line.unit) {
      snapshot = { itemId: p.itemId, itemName: p.itemName, itemVariant: p.itemVariant, unit: p.unit, piecesPerUnit: p.piecesPerUnit, mgPerPiece: p.mgPerPiece };
    } else {
      const item = items.get(line.itemId);
      if (!item || item.kind !== 'finished' || item.status !== 'active') throw badRequest(`Строка ${n}: позиция не найдена или в архиве.`);
      const unit = item.units.find(u => u.unit === line.unit);
      if (!unit && !customPacking) {
        throw badRequest(`Строка ${n}: у позиции нет единицы «${line.unit}».`);
      }
      snapshot = { itemId: item.id, itemName: item.name, itemVariant: item.variant, unit: line.unit, piecesPerUnit: unit?.piecesPerUnit ?? null, mgPerPiece: item.mgPerPiece };
    }
    if (customPacking && line.piecesPerUnit !== undefined) snapshot.piecesPerUnit = line.piecesPerUnit;
    try {
      // Derived totals are always recomputed here; values sent by the client are ignored.
      const pieces = line.qty === null || snapshot.piecesPerUnit === null ? null : piecesFor(line.qty, snapshot.piecesPerUnit);
      const weightMg = pieces === null ? null : weightMgFor(pieces, snapshot.mgPerPiece);
      return { id: line.id, ...snapshot, qty: line.qty, pieces, weightMg };
    } catch (error) {
      if (error instanceof NumberError) throw badRequest(`Строка ${n}: ${error.message}`);
      throw error;
    }
  });
}

/** Raw material lines: one per material, kg stored as grams; the item name is snapshotted. */
async function materialLines(db: D1Database, data: WarehouseData, previous: WarehouseLine[]): Promise<WarehouseLine[]> {
  const prev = new Map(previous.map(l => [l.id, l]));
  const items = await getItems(db, data.lines.filter(l => prev.get(l.id)?.itemId !== l.itemId).map(l => l.itemId));
  const ids = new Set<string>();
  const materials = new Set<string>();
  return data.lines.map((line, index) => {
    const n = index + 1;
    if (ids.has(line.id)) throw badRequest(`Строка ${n}: повторяющийся идентификатор.`);
    ids.add(line.id);
    if (materials.has(line.itemId)) throw badRequest(`Строка ${n}: материал уже указан выше — объедините строки.`);
    materials.add(line.itemId);
    const p = prev.get(line.id);
    let name: { itemName: string; itemVariant: string | null };
    if (p && p.itemId === line.itemId) name = { itemName: p.itemName, itemVariant: p.itemVariant };
    else {
      const item = items.get(line.itemId);
      if (!item || item.kind !== 'material' || item.status !== 'active') throw badRequest(`Строка ${n}: материал не найден или в архиве.`);
      name = { itemName: item.name, itemVariant: item.variant };
    }
    return { id: line.id, itemId: line.itemId, ...name, receivedG: line.receivedG, issuedG: line.issuedG, countedG: line.countedG };
  });
}

/** Monthly accounting lines: article snapshot (name, kind) plus amount. */
async function accountingLines(db: D1Database, data: AccountingData, previous: AccountingLine[]): Promise<AccountingLine[]> {
  const prev = new Map(previous.map(l => [l.id, l]));
  const articles = await getArticles(db, data.lines.filter(l => prev.get(l.id)?.articleId !== l.articleId).map(l => l.articleId));
  const ids = new Set<string>();
  return data.lines.map((line, index) => {
    const n = index + 1;
    if (ids.has(line.id)) throw badRequest(`Строка ${n}: повторяющийся идентификатор.`);
    ids.add(line.id);
    const p = prev.get(line.id);
    if (p && p.articleId === line.articleId) {
      return { ...line, articleName: p.articleName, articleKind: p.articleKind };
    }
    const a = articles.get(line.articleId);
    if (!a || a.status !== 'active') throw badRequest(`Строка ${n}: статья не найдена или в архиве.`);
    return { ...line, articleName: a.name, articleKind: a.kind };
  });
}

export async function saveDraft(
  db: D1Database, user: SessionUser, dept: string, date: string, today: string, body: z.infer<typeof draftBodySchema>,
): Promise<Report> {
  assertDept(dept);
  if (!can(user.grants, 'enter', dept)) throw forbidden('Вы не заполняете отчёт этого участка.');
  assertDate(date, today, dept);
  const schema = dataSchemaFor(dept);
  if (!schema) throw badRequest(`Отчёт участка «${DEPT_LABEL[dept]}» ещё не подключён.`);
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) throw badRequest(firstIssue(parsed.error));
  const data = parsed.data as DraftData;

  const { open, approved } = await loadDayReports(db, dept, date);
  if (open) {
    // A retry of a write that already succeeded (its response was lost) is not a conflict.
    if (open.version !== body.baseVersion && open.lastClientMutation === body.clientMutationId) return open;
    if (!EDITABLE.includes(open.status)) {
      throw conflict('Отчёт уже отправлен на проверку. Изменить его можно после возврата.', { current: open });
    }
    if (open.version !== body.baseVersion) {
      throw conflict('Отчёт изменён на другом устройстве. Сравните версии и выберите, какую оставить.', { current: open });
    }
  } else {
    if (approved) throw conflict('Отчёт за этот день уже подтверждён. Чтобы изменить данные, начните исправление.', { current: approved });
    if (body.baseVersion !== 0) throw conflict('Отчёт за этот день не найден. Откройте форму заново.', { current: null });
  }

  const now = nowIso();
  const token = newId('m');
  const id = open?.id ?? newId('r');
  const statements: D1PreparedStatement[] = [];
  const production = dept === 'production' ? (data as ProductionData) : null;

  if (open) {
    statements.push(
      db.prepare(`UPDATE reports SET version = version + 1, mutation_token = ?, last_client_mutation = ?, no_activity = ?,
          note = ?, defect_pieces = ?, raw_used_g = ?, updated_by = ?, updated_at = ?
          WHERE id = ? AND version = ? AND status IN ('draft', 'returned')`)
        .bind(token, body.clientMutationId, data.noActivity ? 1 : 0, data.note || null, production?.defectPieces ?? null,
          production?.rawUsedG ?? null, user.id, now, id, body.baseVersion),
      guard(db, 'EXISTS (SELECT 1 FROM reports WHERE id = ? AND mutation_token = ?)', id, token),
    );
  } else {
    statements.push(
      db.prepare(`INSERT INTO reports (id, dept, date, revision_no, status, version, mutation_token, last_client_mutation,
          no_activity, note, defect_pieces, raw_used_g, created_by, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, 1, 'draft', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, dept, date, token, body.clientMutationId, data.noActivity ? 1 : 0, data.note || null,
          production?.defectPieces ?? null, production?.rawUsedG ?? null, user.id, user.id, now, now),
      eventStatement(db, user, 'report', historyKey(dept, date), 'Черновик создан', null),
    );
  }

  if (dept === 'accounting') {
    const lines = await accountingLines(db, data as AccountingData, open?.accountingLines ?? []);
    statements.push(db.prepare('DELETE FROM accounting_lines WHERE report_id = ?').bind(id));
    lines.forEach((l, position) => statements.push(
      db.prepare(`INSERT INTO accounting_lines (report_id, id, position, article_id, article_name, article_kind, amount_tiyn,
          comment, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, l.id, position, l.articleId, l.articleName, l.articleKind, l.amountTiyn, l.comment || null, user.id),
    ));
  } else if (dept === 'warehouse') {
    const lines = await materialLines(db, data as WarehouseData, open?.warehouseLines ?? []);
    statements.push(db.prepare('DELETE FROM warehouse_lines WHERE report_id = ?').bind(id));
    lines.forEach((l, position) => statements.push(
      db.prepare(`INSERT INTO warehouse_lines (report_id, id, position, item_id, item_name, item_variant, received_g, issued_g,
          counted_g, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, l.id, position, l.itemId, l.itemName, l.itemVariant, l.receivedG, l.issuedG, l.countedG, user.id),
    ));
  } else if (dept === 'sales') {
    const sales = data as SalesData;
    const lines = await productLines(db, sales.lines, open?.salesLines ?? []);
    statements.push(db.prepare('DELETE FROM sales_lines WHERE report_id = ?').bind(id));
    lines.forEach((l, position) => {
      const input = sales.lines[position];
      statements.push(
        db.prepare(`INSERT INTO sales_lines (report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit,
            qty, pieces, mg_per_piece, weight_mg, amount_tiyn, customer, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, l.id, position, l.itemId, l.itemName, l.itemVariant, l.unit, l.piecesPerUnit, l.qty, l.pieces,
            l.mgPerPiece, l.weightMg, input.amountTiyn, input.customer || null, user.id),
      );
    });
  } else if (production) {
    const lines = await productLines(db, production.lines, open?.lines ?? [], true);
    statements.push(db.prepare('DELETE FROM production_lines WHERE report_id = ?').bind(id));
    lines.forEach((l, position) => statements.push(
      // The flag distinguishes an unfinished row from a real factor of one in the existing column.
      db.prepare(`INSERT INTO production_lines (report_id, id, position, item_id, item_name, item_variant, unit,
          pieces_per_unit, qty, pieces, mg_per_piece, weight_mg, created_by, packing_incomplete) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, l.id, position, l.itemId, l.itemName, l.itemVariant, l.unit, l.piecesPerUnit ?? 1, l.qty, l.pieces,
          l.mgPerPiece, l.weightMg, user.id, l.piecesPerUnit === null ? 1 : 0),
    ));
  } else {
    const finance = data as FinanceData;
    const seen = new Set<string>();
    const articles = await getArticles(db, finance.operations.map(o => o.articleId ?? '').filter(Boolean));
    statements.push(db.prepare('DELETE FROM cash_operations WHERE report_id = ?').bind(id));
    finance.operations.forEach((o, position) => {
      if (seen.has(o.id)) throw badRequest(`Операция ${position + 1}: повторяющийся идентификатор.`);
      seen.add(o.id);
      // The article is optional; when given it must match the direction of the payment.
      let articleId = o.articleId ?? null;
      if (articleId) {
        const a = articles.get(articleId);
        if (!a) throw badRequest(`Операция ${position + 1}: статья не найдена.`);
        if (o.direction === 'transfer') articleId = null;
        else if ((o.direction === 'in') !== (a.kind === 'income')) throw badRequest(`Операция ${position + 1}: статья не подходит к типу операции.`);
      }
      statements.push(
        db.prepare(`INSERT INTO cash_operations (report_id, id, position, direction, amount_tiyn, purpose, counterparty,
            is_opex, created_by, article_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, o.id, position, o.direction, o.amountTiyn, o.purpose, o.counterparty || null,
            o.isOpex && o.direction === 'out' ? 1 : 0, user.id, articleId),
      );
    });
  }

  try {
    await db.batch(statements);
  } catch (error) {
    if (isGuardFailure(error) || isUniqueFailure(error, 'reports')) {
      const fresh = await loadDayReports(db, dept, date);
      if (fresh.open?.lastClientMutation === body.clientMutationId) return fresh.open;
      throw conflict('Отчёт изменён на другом устройстве. Сравните версии и выберите, какую оставить.', { current: fresh.open });
    }
    throw error;
  }
  return (await loadReport(db, id))!;
}

// ---------- workflow ----------

export function totalsText(r: Report): string {
  if (r.noActivity) {
    return {
      finance: 'движений денег не было', production: 'выпуска не было', warehouse: 'движений сырья не было', sales: 'продаж не было',
      accounting: 'начислений не было',
    }[r.dept];
  }
  if (r.dept === 'accounting') {
    return `расходы ${formatTiyn(r.totals.expenseTiyn)}, прочие доходы ${formatTiyn(r.totals.otherIncomeTiyn)}, статей: ${r.accountingLines.length}`;
  }
  if (r.dept === 'warehouse') {
    return `приход ${formatGramsAsKg(r.totals.receivedG)}, выдано ${formatGramsAsKg(r.totals.issuedG)}, пересчитано позиций: ${r.totals.countedLines}`;
  }
  if (r.dept === 'sales') {
    const weight = r.totals.weightMg !== null ? `, ${formatMgAsKg(r.totals.weightMg)}` : '';
    return `продано ${formatCount(r.totals.pieces ?? 0)} шт.${weight} на ${formatTiyn(r.totals.revenueTiyn)}, строк: ${r.salesLines.length}`;
  }
  if (r.dept === 'finance') {
    return `поступило ${formatTiyn(r.totals.inflowTiyn)}, выплачено ${formatTiyn(r.totals.outflowTiyn)}, операций: ${r.operations.length}`;
  }
  const weight = r.totals.weightMg !== null ? `, ${formatMgAsKg(r.totals.weightMg)}` : '';
  return `выпуск ${formatCount(r.totals.pieces ?? 0)} шт.${weight}, брак ${r.defectPieces ?? '—'}, строк: ${r.lines.length}`;
}

async function requireReport(db: D1Database, id: string): Promise<Report> {
  const report = await loadReport(db, id);
  if (!report) throw notFound('Отчёт не найден.');
  return report;
}

function checkVersion(report: Report, baseVersion: number) {
  if (report.version !== baseVersion) throw conflict('Отчёт уже изменён. Обновите его и повторите действие.', { current: report });
}

async function runGuarded(db: D1Database, id: string, statements: D1PreparedStatement[]): Promise<Report> {
  try {
    await db.batch(statements);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Отчёт уже изменён. Обновите его и повторите действие.', { current: await loadReport(db, id) });
    throw error;
  }
  return (await loadReport(db, id))!;
}

export async function submit(db: D1Database, user: SessionUser, id: string, baseVersion: number, today: string): Promise<Report> {
  const report = await requireReport(db, id);
  if (!can(user.grants, 'enter', report.dept)) throw forbidden('Вы не заполняете отчёт этого участка.');
  assertDate(report.date, today, report.dept);
  if (!EDITABLE.includes(report.status)) throw conflict('Отчёт уже отправлен или подтверждён.', { current: report });
  checkVersion(report, baseVersion);
  const data = dataOf(report);
  const problems = report.dept === 'accounting' ? accountingProblems(data as AccountingData)
    : report.dept === 'finance' ? financeProblems(data as FinanceData)
    : report.dept === 'warehouse' ? warehouseProblems(data as WarehouseData)
      : report.dept === 'sales' ? salesProblems(data as SalesData)
        : productionProblems(data as ProductionData, report.totals.pieces);
  if (problems.length) throw badRequest(problems.join(' '));
  const now = nowIso();
  return runGuarded(db, id, [
    db.prepare(`UPDATE reports SET status = 'submitted', version = version + 1, submitted_by = ?, submitted_at = ?,
        updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND status IN ('draft', 'returned')`)
      .bind(user.id, now, user.id, now, id, baseVersion),
    guard(db, 'SELECT changes() = 1'),
    eventStatement(db, user, 'report', historyKey(report.dept, report.date),
      report.status === 'returned' ? 'Отправлен повторно после возврата' : report.revisionNo > 1 ? 'Исправление отправлено на проверку' : 'Отправлен на проверку',
      totalsText(report)),
  ]);
}

export async function review(
  db: D1Database, user: SessionUser, id: string, baseVersion: number, decision: 'approve' | 'return', reason: string | null,
): Promise<Report> {
  const report = await requireReport(db, id);
  if (!can(user.grants, 'review', report.dept)) throw forbidden('Вы не проверяете отчёты этого участка.');
  if (report.status !== 'submitted') throw conflict('Проверять можно только отправленный отчёт.', { current: report });
  checkVersion(report, baseVersion);
  const now = nowIso();
  const key = historyKey(report.dept, report.date);
  if (decision === 'return') {
    return runGuarded(db, id, [
      db.prepare(`UPDATE reports SET status = 'returned', version = version + 1, return_reason = ?, reviewed_by = ?,
          reviewed_at = ?, updated_at = ? WHERE id = ? AND version = ? AND status = 'submitted'`)
        .bind(reason, user.id, now, now, id, baseVersion),
      guard(db, 'SELECT changes() = 1'),
      eventStatement(db, user, 'report', key, 'Возвращён на исправление', reason),
    ]);
  }
  const statements: D1PreparedStatement[] = [];
  if (report.supersedesId) {
    // The previous approved revision stays in history but stops counting in metrics.
    statements.push(
      db.prepare(`UPDATE reports SET status = 'superseded', version = version + 1, updated_at = ? WHERE id = ? AND status = 'approved'`)
        .bind(now, report.supersedesId),
      guard(db, 'SELECT changes() = 1'),
    );
  }
  statements.push(
    db.prepare(`UPDATE reports SET status = 'approved', version = version + 1, return_reason = NULL, reviewed_by = ?,
        reviewed_at = ?, updated_at = ? WHERE id = ? AND version = ? AND status = 'submitted'`)
      .bind(user.id, now, now, id, baseVersion),
    guard(db, 'SELECT changes() = 1'),
    eventStatement(db, user, 'report', key, report.supersedesId ? 'Исправление подтверждено, прежняя версия заменена' : 'Подтверждён', totalsText(report)),
  );
  return runGuarded(db, id, statements);
}

/** «Отменить» right after a decision: this long the same reviewer can take it back. */
const UNDO_MS = 2 * 60_000;

/**
 * Takes a fresh decision back: the report waits for review again and, if it had replaced an approved
 * revision, that revision counts again. Refused as soon as anyone has worked with the report since.
 */
export async function undoReview(db: D1Database, user: SessionUser, id: string, baseVersion: number): Promise<Report> {
  const report = await requireReport(db, id);
  if (!can(user.grants, 'review', report.dept)) throw forbidden('Вы не проверяете отчёты этого участка.');
  if (report.status !== 'approved' && report.status !== 'returned') throw conflict('Отменять нечего: отчёт уже ждёт проверки или изменён.', { current: report });
  checkVersion(report, baseVersion);
  const mine = await db.prepare('SELECT reviewed_by FROM reports WHERE id = ?').bind(id).first<{ reviewed_by: string | null }>();
  if (mine?.reviewed_by !== user.id) throw forbidden('Отменить решение может только тот, кто его принял.');
  if (!report.reviewedAt || Date.now() - Date.parse(report.reviewedAt) > UNDO_MS) {
    throw conflict('Отменить уже нельзя: прошло больше двух минут. Ошибку в принятом отчёте исправляют через «Реестр».', { current: report });
  }
  const now = nowIso();
  const statements = [
    db.prepare(`UPDATE reports SET status = 'submitted', version = version + 1, return_reason = NULL, reviewed_by = NULL,
        reviewed_at = NULL, updated_at = ? WHERE id = ? AND version = ? AND status = ?`).bind(now, id, baseVersion, report.status),
    guard(db, 'SELECT changes() = 1'),
  ];
  if (report.status === 'approved' && report.supersedesId) {
    statements.push(
      db.prepare(`UPDATE reports SET status = 'approved', version = version + 1, updated_at = ? WHERE id = ? AND status = 'superseded'`).bind(now, report.supersedesId),
      guard(db, 'SELECT changes() = 1'),
    );
  }
  statements.push(eventStatement(db, user, 'report', historyKey(report.dept, report.date),
    report.status === 'approved' ? 'Подтверждение отменено, отчёт снова на проверке' : 'Возврат отменён, отчёт снова на проверке', null));
  try {
    return await runGuarded(db, id, statements);
  } catch (error) {
    // Someone has already started a correction of this day.
    if (isUniqueFailure(error, 'reports')) throw conflict('Отменить уже нельзя: сотрудник начал исправление этого дня.', { current: await loadReport(db, id) });
    throw error;
  }
}

export async function startCorrection(
  db: D1Database, user: SessionUser, dept: string, date: string, body: z.infer<typeof correctionBodySchema>,
): Promise<Report> {
  assertDept(dept);
  if (!can(user.grants, 'enter', dept)) throw forbidden('Исправление начинает сотрудник, который заполняет отчёт участка.');
  const { open, approved } = await loadDayReports(db, dept, date);
  if (open) throw conflict('За этот день уже есть незавершённый отчёт или исправление.', { current: open });
  if (!approved) throw badRequest('Подтверждённого отчёта за этот день нет.');
  const id = newId('r');
  const now = nowIso();
  try {
    await db.batch([
      db.prepare(`INSERT INTO reports (id, dept, date, revision_no, supersedes_id, status, version, no_activity, note,
          defect_pieces, raw_used_g, correction_reason, created_by, updated_by, created_at, updated_at)
          SELECT ?, dept, date, revision_no + 1, id, 'draft', 1, no_activity, note, defect_pieces, raw_used_g, ?, ?, ?, ?, ?
          FROM reports WHERE id = ? AND status = 'approved'`)
        .bind(id, body.reason, user.id, user.id, now, now, approved.id),
      guard(db, 'SELECT changes() = 1'),
      db.prepare(`INSERT INTO production_lines (report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit,
          qty, pieces, mg_per_piece, weight_mg, created_by, packing_incomplete)
          SELECT ?, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces, mg_per_piece, weight_mg, created_by, packing_incomplete
          FROM production_lines WHERE report_id = ?`).bind(id, approved.id),
      db.prepare(`INSERT INTO cash_operations (report_id, id, position, direction, amount_tiyn, purpose, counterparty, is_opex, created_by,
          article_id)
          SELECT ?, id, position, direction, amount_tiyn, purpose, counterparty, is_opex, created_by, article_id
          FROM cash_operations WHERE report_id = ?`).bind(id, approved.id),
      db.prepare(`INSERT INTO accounting_lines (report_id, id, position, article_id, article_name, article_kind, amount_tiyn, comment, created_by)
          SELECT ?, id, position, article_id, article_name, article_kind, amount_tiyn, comment, created_by
          FROM accounting_lines WHERE report_id = ?`).bind(id, approved.id),
      db.prepare(`INSERT INTO warehouse_lines (report_id, id, position, item_id, item_name, item_variant, received_g, issued_g, counted_g, created_by)
          SELECT ?, id, position, item_id, item_name, item_variant, received_g, issued_g, counted_g, created_by
          FROM warehouse_lines WHERE report_id = ?`).bind(id, approved.id),
      db.prepare(`INSERT INTO sales_lines (report_id, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces,
          mg_per_piece, weight_mg, amount_tiyn, customer, created_by)
          SELECT ?, id, position, item_id, item_name, item_variant, unit, pieces_per_unit, qty, pieces, mg_per_piece, weight_mg,
          amount_tiyn, customer, created_by FROM sales_lines WHERE report_id = ?`).bind(id, approved.id),
      db.prepare(`INSERT INTO report_photos (id, report_id, position, mime, data, size, created_by, created_at)
          SELECT 'ph_' || lower(hex(randomblob(16))), ?, position, mime, data, size, created_by, created_at
          FROM report_photos WHERE report_id = ?`).bind(id, approved.id),
      eventStatement(db, user, 'report', historyKey(dept, date), 'Начато исправление подтверждённого отчёта', body.reason),
    ]);
  } catch (error) {
    if (isGuardFailure(error) || isUniqueFailure(error, 'reports')) {
      throw conflict('Отчёт уже исправляют на другом устройстве.', { current: (await loadDayReports(db, dept, date)).open });
    }
    throw error;
  }
  return (await loadReport(db, id))!;
}

export async function discardCorrection(db: D1Database, user: SessionUser, id: string, baseVersion: number): Promise<void> {
  const report = await requireReport(db, id);
  if (!can(user.grants, 'enter', report.dept)) throw forbidden();
  if (report.revisionNo < 2 || !EDITABLE.includes(report.status)) throw badRequest('Отменить можно только неотправленное исправление.');
  checkVersion(report, baseVersion);
  try {
    await db.batch([
      db.prepare('DELETE FROM production_lines WHERE report_id = ?').bind(id),
      db.prepare('DELETE FROM cash_operations WHERE report_id = ?').bind(id),
      db.prepare('DELETE FROM warehouse_lines WHERE report_id = ?').bind(id),
      db.prepare('DELETE FROM sales_lines WHERE report_id = ?').bind(id),
      db.prepare('DELETE FROM accounting_lines WHERE report_id = ?').bind(id),
      db.prepare(`DELETE FROM reports WHERE id = ? AND version = ? AND status IN ('draft', 'returned')`).bind(id, baseVersion),
      guard(db, 'SELECT changes() = 1'),
      eventStatement(db, user, 'report', historyKey(report.dept, report.date), 'Исправление отменено', null),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Исправление уже изменено. Обновите его.', { current: await loadReport(db, id) });
    throw error;
  }
}

// ---------- lists ----------

const SUMMARY_SELECT = `SELECT r.id, r.dept, r.date, r.revision_no, r.status, r.version, r.no_activity, su.name AS submitted_by_name,
  r.submitted_at, r.updated_at,
  COALESCE((SELECT SUM(pieces) FROM production_lines WHERE report_id = r.id), (SELECT SUM(pieces) FROM sales_lines WHERE report_id = r.id)) AS pieces,
  COALESCE((SELECT SUM(weight_mg) FROM production_lines WHERE report_id = r.id), (SELECT SUM(weight_mg) FROM sales_lines WHERE report_id = r.id)) AS weight_mg,
  (SELECT COALESCE(SUM(CASE WHEN weight_mg IS NULL THEN pieces ELSE 0 END), 0) FROM production_lines WHERE report_id = r.id)
    + (SELECT COALESCE(SUM(CASE WHEN weight_mg IS NULL THEN pieces ELSE 0 END), 0) FROM sales_lines WHERE report_id = r.id) AS pww,
  (SELECT COALESCE(SUM(amount_tiyn), 0) FROM sales_lines WHERE report_id = r.id) AS revenue,
  (SELECT COALESCE(SUM(received_g), 0) FROM warehouse_lines WHERE report_id = r.id) AS received,
  (SELECT COALESCE(SUM(issued_g), 0) FROM warehouse_lines WHERE report_id = r.id) AS issued,
  (SELECT COUNT(*) FROM warehouse_lines WHERE report_id = r.id AND counted_g IS NOT NULL) AS counted,
  (SELECT COALESCE(SUM(CASE WHEN article_kind = 'expense' THEN amount_tiyn END), 0) FROM accounting_lines WHERE report_id = r.id) AS expense,
  (SELECT COALESCE(SUM(CASE WHEN article_kind = 'income' THEN amount_tiyn END), 0) FROM accounting_lines WHERE report_id = r.id) AS other_income,
  (SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_tiyn END), 0) FROM cash_operations WHERE report_id = r.id) AS inflow,
  (SELECT COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_tiyn END), 0) FROM cash_operations WHERE report_id = r.id) AS outflow,
  (SELECT COALESCE(SUM(CASE WHEN direction = 'out' AND is_opex = 1 THEN amount_tiyn END), 0) FROM cash_operations WHERE report_id = r.id) AS opex,
  (SELECT COALESCE(SUM(CASE WHEN direction = 'transfer' THEN amount_tiyn END), 0) FROM cash_operations WHERE report_id = r.id) AS transfer
  FROM reports r LEFT JOIN users su ON su.id = r.submitted_by`;

function toSummary(r: Record<string, unknown>): ReportSummary {
  return {
    id: r.id as string, dept: r.dept as Dept, date: r.date as string, revisionNo: r.revision_no as number,
    status: r.status as ReportStatus, version: r.version as number, noActivity: r.no_activity === 1,
    submittedByName: (r.submitted_by_name as string | null) ?? null, submittedAt: (r.submitted_at as string | null) ?? null,
    updatedAt: r.updated_at as string,
    totals: {
      pieces: (r.pieces as number | null) ?? null, weightMg: (r.weight_mg as number | null) ?? null,
      piecesWithoutWeight: r.pww as number, revenueTiyn: r.revenue as number, receivedG: r.received as number,
      issuedG: r.issued as number, countedLines: r.counted as number, expenseTiyn: r.expense as number,
      otherIncomeTiyn: r.other_income as number, inflowTiyn: r.inflow as number, outflowTiyn: r.outflow as number,
      opexTiyn: r.opex as number, transferTiyn: r.transfer as number,
    },
  };
}

function readableDepts(user: SessionUser): Dept[] {
  return DEPTS.filter(d => canReadReports(user.grants, d));
}

export async function listReports(
  db: D1Database, user: SessionUser, filter: { from: string; to: string; dept: string | null; status: string | null },
): Promise<ReportSummary[]> {
  const depts = readableDepts(user).filter(d => !filter.dept || d === filter.dept);
  if (!depts.length) return [];
  if (!isIsoDate(filter.from) || !isIsoDate(filter.to)) throw badRequest('Некорректный период.');
  const args: unknown[] = [filter.from, filter.to, ...depts];
  let statusSql = "AND r.status <> 'superseded'";
  if (filter.status) {
    statusSql = 'AND r.status = ?';
    args.push(filter.status);
  }
  const { results } = await db.prepare(
    `${SUMMARY_SELECT} WHERE r.date BETWEEN ? AND ? AND r.dept IN (${depts.map(() => '?').join(', ')}) ${statusSql}
     ORDER BY r.date DESC, r.dept LIMIT 500`,
  ).bind(...args).all();
  return results.map(toSummary);
}

export async function reviewQueue(db: D1Database, user: SessionUser): Promise<ReportSummary[]> {
  const depts = deptsWith(user.grants, 'review');
  if (!depts.length) return [];
  const { results } = await db.prepare(
    `${SUMMARY_SELECT} WHERE r.status = 'submitted' AND r.dept IN (${depts.map(() => '?').join(', ')})
     ORDER BY r.date, r.submitted_at LIMIT 200`,
  ).bind(...depts).all();
  return results.map(toSummary);
}

export async function history(db: D1Database, user: SessionUser, dept: string, date: string): Promise<HistoryEvent[]> {
  assertDept(dept);
  if (!canReadReports(user.grants, dept)) throw forbidden();
  const { results } = await db.prepare(
    `SELECT id, at, actor_name AS actorName, action, detail FROM events WHERE entity = 'report' AND entity_id = ? ORDER BY at, rowid`,
  ).bind(historyKey(dept, date)).all<HistoryEvent>();
  return results;
}

/** Cheap change detector for polling: one row instead of the whole database. */
export async function pulse(db: D1Database, user: SessionUser, today: string) {
  const reviewable = deptsWith(user.grants, 'review');
  const readable = readableDepts(user);
  const queue = reviewable.length
    ? await db.prepare(`SELECT COUNT(*) AS n FROM reports WHERE status = 'submitted' AND dept IN (${reviewable.map(() => '?').join(', ')})`)
      .bind(...reviewable).first<{ n: number }>()
    : { n: 0 };
  const changed = readable.length
    ? await db.prepare(`SELECT MAX(updated_at) AS at FROM reports WHERE dept IN (${readable.map(() => '?').join(', ')})`)
      .bind(...readable).first<{ at: string | null }>()
    : { at: null };
  const requests = isAdmin(user.grants) || isCompanyReviewer(user.grants) ? await openRequests(db, user) : 0;
  const entered = DAILY_DEPTS.filter(dept => can(user.grants, 'enter', dept));
  const rows = entered.length
    ? (await db.prepare(`SELECT dept, status FROM reports WHERE date = ? AND dept IN (${entered.map(() => '?').join(', ')}) AND status IN ('draft', 'submitted', 'returned', 'approved')`)
      .bind(today, ...entered).all<{ dept: Dept; status: ReportStatus }>()).results
    : [];
  const reminders = entered.flatMap<{ dept: Dept; status: 'missing' | 'draft' | 'returned' }>(dept => {
    const statuses = rows.filter(row => row.dept === dept).map(row => row.status);
    if (statuses.includes('returned')) return [{ dept, status: 'returned' as const }];
    if (statuses.includes('submitted') || statuses.includes('approved')) return [];
    return [{ dept, status: statuses.includes('draft') ? 'draft' as const : 'missing' as const }];
  });
  return { queue: queue?.n ?? 0, changedAt: changed?.at ?? null, requests, today, reminders };
}
