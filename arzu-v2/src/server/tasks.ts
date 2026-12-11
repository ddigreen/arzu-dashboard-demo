import type { z } from 'zod';
import { DEPT_LABEL, can, canReadReports, type Dept, DEPTS } from '../shared/depts';
import { MIN_DATE, isIsoDate } from '../shared/dates';
import { piecesFor } from '../shared/numbers';
import type { taskBodySchema } from '../shared/schemas';
import { type AllocTaskLine, allocateOutput } from '../shared/tasks';
import type { Task, TaskLine, TaskStatus } from '../shared/types';
import { getItems } from './catalog';
import {
  type SessionUser, badRequest, conflict, eventStatement, forbidden, guard, isGuardFailure, newId, notFound, nowIso,
} from './core';

/** Departments whose tasks can carry item lines (output is counted from their reports). */
const ITEM_DEPTS: readonly Dept[] = ['production', 'sales'];

export const mayManageTasks = (u: SessionUser, dept: Dept) => can(u.grants, 'review', dept);

interface TaskRow {
  id: string; dept: Dept; title: string; note: string | null; start_date: string; due_date: string | null;
  assignee_id: string | null; assignee_name: string | null; status: TaskStatus; version: number; created_at: string;
  created_by_name: string | null; published_at: string | null; closed_at: string | null; closed_by_name: string | null;
}

const TASK_SELECT = `SELECT t.*, a.name AS assignee_name, c.name AS created_by_name, x.name AS closed_by_name
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users c ON c.id = t.created_by
  LEFT JOIN users x ON x.id = t.closed_by`;

/**
 * Counts report output towards tasks. Approved reports count as done; drafts and
 * reports waiting for review count as pending. An open correction of an approved
 * day is ignored here (the approved revision already counts).
 */
async function progress(db: D1Database, dept: Dept, today: string): Promise<Map<string, { approved: number; pending: number }>> {
  if (!ITEM_DEPTS.includes(dept)) return new Map();
  const { results: open } = await db.prepare(
    `SELECT t.id AS task_id, t.start_date, t.due_date, t.status, t.closed_at, t.created_at, l.id, l.item_id, l.pieces
     FROM tasks t JOIN task_lines l ON l.task_id = t.id
     WHERE t.dept = ? AND t.status IN ('published', 'done')`,
  ).bind(dept).all<Record<string, string | number | null>>();
  if (!open.length) return new Map();
  const lines: AllocTaskLine[] = open.map((r, i) => ({
    key: `${r.task_id}:${r.id}`,
    itemId: r.item_id as string,
    pieces: r.pieces as number,
    start: r.start_date as string,
    // A finished task stops collecting output on the day it was closed.
    end: r.status === 'done' && r.closed_at ? (r.closed_at as string).slice(0, 10) : null,
    due: (r.due_date as string | null) ?? null,
    order: Date.parse(r.created_at as string) * 1000 + i,
  }));
  const from = lines.reduce((m, l) => (l.start < m ? l.start : m), today);
  const table = dept === 'production' ? 'production_lines' : 'sales_lines';
  const { results: outs } = await db.prepare(
    `SELECT r.date, r.status, l.item_id, l.pieces FROM ${table} l JOIN reports r ON r.id = l.report_id
     WHERE r.dept = ? AND r.date >= ? AND l.pieces IS NOT NULL AND r.no_activity = 0
       AND (r.status = 'approved' OR (r.status IN ('draft', 'submitted', 'returned') AND r.revision_no = 1))`,
  ).bind(dept, from).all<Record<string, string | number>>();
  const { byLine } = allocateOutput(lines, outs.map(o => ({
    date: o.date as string, itemId: o.item_id as string, pieces: o.pieces as number, approved: o.status === 'approved',
  })));
  return byLine;
}

async function hydrate(db: D1Database, rows: TaskRow[], today: string): Promise<Task[]> {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const { results: lineRows } = await db.prepare(
    `SELECT * FROM task_lines WHERE task_id IN (${ids.map(() => '?').join(', ')}) ORDER BY position`,
  ).bind(...ids).all<Record<string, string | number | null>>();
  const depts = [...new Set(rows.map(r => r.dept))];
  const done = new Map<string, { approved: number; pending: number }>();
  for (const d of depts) for (const [k, v] of await progress(db, d, today)) done.set(k, v);
  return rows.map(r => {
    const lines: TaskLine[] = lineRows.filter(l => l.task_id === r.id).map(l => {
      const p = r.status === 'published' || r.status === 'done' ? done.get(`${r.id}:${l.id}`) : undefined;
      return {
        id: l.id as string, itemId: l.item_id as string, itemName: l.item_name as string,
        itemVariant: (l.item_variant as string | null) ?? null, unit: l.unit as string,
        piecesPerUnit: l.pieces_per_unit as number, qty: l.qty as number, pieces: l.pieces as number,
        doneApprovedPieces: p?.approved ?? 0, donePendingPieces: p?.pending ?? 0,
      };
    });
    const complete = lines.length > 0 && lines.every(l => l.doneApprovedPieces >= l.pieces);
    return {
      id: r.id, dept: r.dept, title: r.title, note: r.note, startDate: r.start_date, dueDate: r.due_date,
      assigneeId: r.assignee_id, assigneeName: r.assignee_name, status: r.status, version: r.version,
      createdByName: r.created_by_name, publishedAt: r.published_at, closedAt: r.closed_at, closedByName: r.closed_by_name,
      lines, complete,
      overdue: r.status === 'published' && r.due_date !== null && r.due_date < today && !complete,
    };
  });
}

export async function listTasks(
  db: D1Database, user: SessionUser, today: string, filter: { dept: string | null; activeOn: string | null; status: string | null },
): Promise<Task[]> {
  const depts = DEPTS.filter(d => canReadReports(user.grants, d) && (!filter.dept || filter.dept === d));
  if (!depts.length) return [];
  const where: string[] = [`t.dept IN (${depts.map(() => '?').join(', ')})`];
  const args: unknown[] = [...depts];
  // Drafts are visible only to those who manage the department's tasks.
  const managed = depts.filter(d => mayManageTasks(user, d));
  where.push(managed.length
    ? `(t.status <> 'draft' OR t.dept IN (${managed.map(() => '?').join(', ')}))`
    : `t.status <> 'draft'`);
  args.push(...managed);
  if (filter.status) { where.push('t.status = ?'); args.push(filter.status); }
  if (filter.activeOn) {
    if (!isIsoDate(filter.activeOn)) throw badRequest('Некорректная дата.');
    where.push(`t.status = 'published' AND t.start_date <= ?`);
    args.push(filter.activeOn);
  }
  const { results } = await db.prepare(
    `${TASK_SELECT} WHERE ${where.join(' AND ')}
     ORDER BY CASE t.status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
       COALESCE(t.due_date, '9999-12-31'), t.created_at LIMIT 300`,
  ).bind(...args).all<TaskRow>();
  return hydrate(db, results, today);
}

async function loadTask(db: D1Database, id: string, today: string): Promise<Task> {
  const row = await db.prepare(`${TASK_SELECT} WHERE t.id = ?`).bind(id).first<TaskRow>();
  if (!row) throw notFound('Задание не найдено.');
  return (await hydrate(db, [row], today))[0];
}

async function taskLines(db: D1Database, dept: Dept, input: z.infer<typeof taskBodySchema>['lines']) {
  if (!input.length) return [];
  if (!ITEM_DEPTS.includes(dept)) throw badRequest(`Для участка «${DEPT_LABEL[dept]}» задание может быть только текстовым, без позиций.`);
  const items = await getItems(db, input.map(l => l.itemId));
  return input.map((l, i) => {
    const item = items.get(l.itemId);
    if (!item || item.kind !== 'finished' || item.status !== 'active') throw badRequest(`Строка ${i + 1}: позиция не найдена или в архиве.`);
    const unit = item.units.find(u => u.unit === l.unit);
    if (!unit) throw badRequest(`Строка ${i + 1}: у позиции нет единицы «${l.unit}».`);
    return {
      id: newId('tl'), itemId: item.id, itemName: item.name, itemVariant: item.variant, unit: unit.unit,
      piecesPerUnit: unit.piecesPerUnit, qty: l.qty, pieces: piecesFor(l.qty, unit.piecesPerUnit),
    };
  });
}

async function checkAssignee(db: D1Database, dept: Dept, assigneeId: string | null) {
  if (!assigneeId) return;
  const ok = await db.prepare(
    `SELECT 1 FROM users u JOIN grants g ON g.user_id = u.id
     WHERE u.id = ? AND u.status = 'active' AND g.permission = 'enter' AND g.dept = ?`,
  ).bind(assigneeId, dept).first();
  if (!ok) throw badRequest('Исполнитель должен быть сотрудником этого участка.');
}

function checkDates(body: z.infer<typeof taskBodySchema>) {
  if (!isIsoDate(body.startDate) || body.startDate < MIN_DATE) throw badRequest('Некорректная дата начала.');
  if (body.dueDate !== null && (!isIsoDate(body.dueDate) || body.dueDate < body.startDate)) {
    throw badRequest('Срок не может быть раньше даты начала.');
  }
}

export async function createTask(db: D1Database, user: SessionUser, body: z.infer<typeof taskBodySchema>, today: string): Promise<Task> {
  const dept = body.dept as Dept;
  if (!mayManageTasks(user, dept)) throw forbidden('Задания для этого участка создаёт руководитель.');
  checkDates(body);
  await checkAssignee(db, dept, body.assigneeId);
  const lines = await taskLines(db, dept, body.lines);
  const id = newId('t');
  const now = nowIso();
  const status: TaskStatus = body.publish ? 'published' : 'draft';
  await db.batch([
    db.prepare(`INSERT INTO tasks (id, dept, title, note, start_date, due_date, assignee_id, status, version, created_by,
        created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
      .bind(id, dept, body.title, body.note || null, body.startDate, body.dueDate, body.assigneeId, status, user.id, now, now,
        body.publish ? now : null),
    ...lines.map((l, position) => db.prepare(`INSERT INTO task_lines (task_id, id, position, item_id, item_name, item_variant, unit,
        pieces_per_unit, qty, pieces) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, l.id, position, l.itemId, l.itemName, l.itemVariant, l.unit, l.piecesPerUnit, l.qty, l.pieces)),
    eventStatement(db, user, 'task', id, body.publish ? 'Задание создано и опубликовано' : 'Задание создано (черновик)', body.title),
  ]);
  return loadTask(db, id, today);
}

export async function updateTask(
  db: D1Database, user: SessionUser, id: string, body: z.infer<typeof taskBodySchema> & { baseVersion: number }, today: string,
): Promise<Task> {
  const current = await loadTask(db, id, today);
  if (!mayManageTasks(user, current.dept)) throw forbidden('Изменять задание может руководитель участка.');
  if (body.dept !== current.dept) throw badRequest('Участок задания изменить нельзя.');
  if (current.status === 'done' || current.status === 'cancelled') throw badRequest('Закрытое задание нельзя изменить. Верните его в работу.');
  if (current.version !== body.baseVersion) throw conflict('Задание уже изменили. Откройте его заново.');
  checkDates(body);
  await checkAssignee(db, current.dept, body.assigneeId);
  const lines = await taskLines(db, current.dept, body.lines);
  const now = nowIso();
  const publish = body.publish && current.status === 'draft';
  try {
    await db.batch([
      db.prepare(`UPDATE tasks SET title = ?, note = ?, start_date = ?, due_date = ?, assignee_id = ?, status = ?,
          version = version + 1, updated_at = ?, published_at = COALESCE(published_at, ?) WHERE id = ? AND version = ?`)
        .bind(body.title, body.note || null, body.startDate, body.dueDate, body.assigneeId, publish ? 'published' : current.status,
          now, publish ? now : null, id, body.baseVersion),
      guard(db, 'SELECT changes() = 1'),
      db.prepare('DELETE FROM task_lines WHERE task_id = ?').bind(id),
      ...lines.map((l, position) => db.prepare(`INSERT INTO task_lines (task_id, id, position, item_id, item_name, item_variant,
          unit, pieces_per_unit, qty, pieces) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, l.id, position, l.itemId, l.itemName, l.itemVariant, l.unit, l.piecesPerUnit, l.qty, l.pieces)),
      eventStatement(db, user, 'task', id, publish ? 'Задание изменено и опубликовано' : 'Задание изменено', body.title),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Задание уже изменили. Откройте его заново.');
    throw error;
  }
  return loadTask(db, id, today);
}

const STATUS_ACTION: Record<TaskStatus, string> = {
  published: 'Задание опубликовано', done: 'Задание выполнено', cancelled: 'Задание отменено', draft: 'Задание возвращено в черновик',
};

/**
 * Managers may move a task anywhere (publish, close, cancel, reopen). Department
 * staff may only mark a published task as done; the manager can reopen it.
 */
export async function setTaskStatus(
  db: D1Database, user: SessionUser, id: string, baseVersion: number, status: TaskStatus, today: string,
): Promise<Task> {
  const current = await loadTask(db, id, today);
  const manager = mayManageTasks(user, current.dept);
  const staffDone = can(user.grants, 'enter', current.dept) && current.status === 'published' && status === 'done';
  if (!manager && !staffDone) throw forbidden('Недостаточно прав для этого действия с заданием.');
  if (current.version !== baseVersion) throw conflict('Задание уже изменили. Откройте его заново.');
  if (current.status === status) return current;
  const reopen = status === 'published' && (current.status === 'done' || current.status === 'cancelled');
  const now = nowIso();
  try {
    await db.batch([
      db.prepare(`UPDATE tasks SET status = ?, version = version + 1, updated_at = ?,
          published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END,
          closed_at = CASE WHEN ? IN ('done', 'cancelled') THEN ? ELSE NULL END,
          closed_by = CASE WHEN ? IN ('done', 'cancelled') THEN ? ELSE NULL END
          WHERE id = ? AND version = ?`)
        .bind(status, now, status, now, status, now, status, user.id, id, baseVersion),
      guard(db, 'SELECT changes() = 1'),
      eventStatement(db, user, 'task', id, reopen ? 'Задание возвращено в работу' : STATUS_ACTION[status], current.title),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Задание уже изменили. Откройте его заново.');
    throw error;
  }
  return loadTask(db, id, today);
}

/** People a manager can assign: active staff who enter reports for the department. */
export async function assignees(db: D1Database, user: SessionUser, dept: string) {
  if (!(DEPTS as readonly string[]).includes(dept) || !mayManageTasks(user, dept as Dept)) throw forbidden();
  const { results } = await db.prepare(
    `SELECT u.id, u.name FROM users u JOIN grants g ON g.user_id = u.id
     WHERE u.status = 'active' AND g.permission = 'enter' AND g.dept = ? ORDER BY u.name`,
  ).bind(dept).all<{ id: string; name: string }>();
  return results;
}

