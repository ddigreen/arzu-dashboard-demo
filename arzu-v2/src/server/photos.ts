// Photos of documents attached to a daily report. Whoever enters the department's report adds or
// removes them while the report can be edited; everyone who may read the report may see them.
import { can, canReadReports, type Dept } from '../shared/depts';
import type { ReportPhoto } from '../shared/types';
import { type SessionUser, badRequest, eventStatement, forbidden, newId, notFound, nowIso } from './core';
import { sniffImage } from './profile';

/** The phone shrinks each photo to at most 1600 px; this only stops oversized uploads. */
export const PHOTO_MAX_BYTES = 700_000;
export const PHOTOS_PER_REPORT = 3;

interface Owner { report_id: string; dept: Dept; date: string; status: string }

async function editableReport(db: D1Database, user: SessionUser, reportId: string): Promise<Owner> {
  const r = await db.prepare('SELECT id AS report_id, dept, date, status FROM reports WHERE id = ?').bind(reportId).first<Owner>();
  if (!r) throw notFound('Отчёт не найден.');
  if (!can(user.grants, 'enter', r.dept)) throw forbidden('Фото добавляет тот, кто заполняет отчёт участка.');
  if (r.status !== 'draft' && r.status !== 'returned') throw badRequest('Отчёт уже отправлен. Фото можно менять в черновике или после возврата.');
  return r;
}

export async function addPhoto(db: D1Database, user: SessionUser, reportId: string, body: ArrayBuffer): Promise<ReportPhoto> {
  const r = await editableReport(db, user, reportId);
  const bytes = new Uint8Array(body);
  if (!bytes.length) throw badRequest('Выберите фото.');
  if (bytes.length > PHOTO_MAX_BYTES) throw badRequest('Фото слишком большое.');
  const mime = sniffImage(bytes);
  if (!mime) throw badRequest('Подходят только фото в формате JPEG, PNG или WebP.');
  const id = newId('ph');
  const at = nowIso();
  // The count check and the insert are one statement: two uploads at once cannot exceed the limit.
  const res = await db.batch([
    db.prepare(`INSERT INTO report_photos (id, report_id, position, mime, data, size, created_by, created_at)
        SELECT ?, ?, COALESCE(MAX(position), 0) + 1, ?, ?, ?, ?, ? FROM report_photos WHERE report_id = ?
        HAVING COUNT(*) < ?`)
      .bind(id, reportId, mime, body, bytes.length, user.id, at, reportId, PHOTOS_PER_REPORT),
    // History only when the photo was actually added.
    db.prepare(`INSERT INTO events (id, at, actor_id, actor_name, entity, entity_id, action, detail)
        SELECT ?, ?, ?, ?, 'report', ?, 'Добавлено фото', NULL WHERE changes() > 0`)
      .bind(newId('ev'), at, user.id, user.name, `${r.dept}:${r.date}`),
  ]);
  if (!res[0].meta.changes) throw badRequest(`К отчёту можно приложить не больше ${PHOTOS_PER_REPORT} фото.`);
  return { id, size: bytes.length, createdAt: at };
}

export async function deletePhoto(db: D1Database, user: SessionUser, photoId: string) {
  const p = await db.prepare('SELECT report_id FROM report_photos WHERE id = ?').bind(photoId).first<{ report_id: string }>();
  if (!p) throw notFound('Фото не найдено.');
  const r = await editableReport(db, user, p.report_id);
  await db.batch([
    db.prepare('DELETE FROM report_photos WHERE id = ?').bind(photoId),
    eventStatement(db, user, 'report', `${r.dept}:${r.date}`, 'Удалено фото', null),
  ]);
}

export async function loadPhoto(db: D1Database, user: SessionUser, photoId: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const p = await db.prepare(`SELECT p.mime, p.data, r.dept FROM report_photos p JOIN reports r ON r.id = p.report_id WHERE p.id = ?`)
    .bind(photoId).first<{ mime: string; data: ArrayBuffer | number[]; dept: Dept }>();
  if (!p || !canReadReports(user.grants, p.dept)) throw notFound('Фото не найдено.');
  return { mime: p.mime, bytes: p.data instanceof ArrayBuffer ? new Uint8Array(p.data) : Uint8Array.from(p.data) };
}
