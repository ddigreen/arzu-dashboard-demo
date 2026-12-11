import type { z } from 'zod';
import { can, isAdmin, isCompanyReviewer } from '../shared/depts';
import type { itemBodySchema, itemUpdateSchema } from '../shared/schemas';
import type { Item, ItemUnit } from '../shared/types';
import { sniffImage } from './profile';
import {
  type SessionUser, badRequest, conflict, eventStatement, forbidden, guard, isGuardFailure, isUniqueFailure, newId, notFound, nowIso,
} from './core';

interface ItemRow {
  id: string; kind: 'finished' | 'material'; name: string; variant: string | null; sku: string | null;
  mg_per_piece: number | null; min_stock_g: number | null; status: 'active' | 'archived'; version: number; photo_at: string | null;
}

/** Where items without an order stand: after the ARZU pasta, before the flour (scripts/add-arzu-catalog.mjs). */
const DEFAULT_ORDER = 500;
const ITEM_COLUMNS = 'items.*, (SELECT updated_at FROM item_photos WHERE item_id = items.id) AS photo_at';
export const ITEM_PHOTO_MAX_BYTES = 400_000;

const manager = (u: SessionUser) => isAdmin(u.grants) || isCompanyReviewer(u.grants);

/** Who may see which part of the catalog. */
function visibleKinds(u: SessionUser): Array<'finished' | 'material'> {
  if (manager(u) || u.grants.some(g => g.permission === 'view' || g.permission === 'review')) return ['finished', 'material'];
  const kinds: Array<'finished' | 'material'> = [];
  if (can(u.grants, 'enter', 'production') || can(u.grants, 'enter', 'sales')) kinds.push('finished');
  if (can(u.grants, 'enter', 'warehouse')) kinds.push('material');
  return kinds;
}

/** Operators may add items for their own direction; editing shared items is for managers. */
export function mayCreate(u: SessionUser, kind: 'finished' | 'material'): boolean {
  if (manager(u)) return true;
  if (kind === 'finished') return can(u.grants, 'enter', 'production') || can(u.grants, 'enter', 'sales');
  return can(u.grants, 'enter', 'warehouse');
}

function withUnits(rows: ItemRow[], units: Array<ItemUnit & { item_id: string }>): Item[] {
  const byItem = new Map<string, ItemUnit[]>();
  for (const u of units) byItem.set(u.item_id, [...(byItem.get(u.item_id) ?? []), { unit: u.unit, piecesPerUnit: u.piecesPerUnit }]);
  return rows.map(r => ({
    id: r.id, kind: r.kind, name: r.name, variant: r.variant, sku: r.sku, mgPerPiece: r.mg_per_piece,
    minStockG: r.kind === 'material' ? r.min_stock_g : null, status: r.status, version: r.version,
    units: (byItem.get(r.id) ?? []).sort((a, b) => a.piecesPerUnit - b.piecesPerUnit),
    photo: r.photo_at ?? null,
  }));
}

export async function listItems(db: D1Database, user: SessionUser, includeArchived: boolean): Promise<Item[]> {
  const kinds = visibleKinds(user);
  if (!kinds.length) return [];
  const showArchived = includeArchived && manager(user);
  const marks = kinds.map(() => '?').join(', ');
  const [items, units] = await db.batch([
    db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE kind IN (${marks}) ${showArchived ? '' : "AND status = 'active'"} ORDER BY COALESCE(sort_order, ${DEFAULT_ORDER}), name, mg_per_piece, variant`)
      .bind(...kinds),
    db.prepare('SELECT item_id, unit, pieces_per_unit AS piecesPerUnit FROM item_units'),
  ]);
  return withUnits(items.results as unknown as ItemRow[], units.results as unknown as Array<ItemUnit & { item_id: string }>);
}

export async function getItems(db: D1Database, ids: string[]): Promise<Map<string, Item>> {
  if (!ids.length) return new Map();
  const unique = [...new Set(ids)];
  const marks = unique.map(() => '?').join(', ');
  const [items, units] = await db.batch([
    db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id IN (${marks})`).bind(...unique),
    db.prepare(`SELECT item_id, unit, pieces_per_unit AS piecesPerUnit FROM item_units WHERE item_id IN (${marks})`).bind(...unique),
  ]);
  const list = withUnits(items.results as unknown as ItemRow[], units.results as unknown as Array<ItemUnit & { item_id: string }>);
  return new Map(list.map(i => [i.id, i]));
}

function unitsFor(input: z.infer<typeof itemBodySchema>): ItemUnit[] {
  const map = new Map<string, number>([['шт.', 1]]);
  for (const u of input.units) {
    if (u.unit === 'шт.' && u.piecesPerUnit !== 1) throw badRequest('В единице «шт.» всегда 1 штука.');
    if (map.has(u.unit) && u.unit !== 'шт.') throw badRequest(`Единица «${u.unit}» указана дважды.`);
    map.set(u.unit, u.piecesPerUnit);
  }
  return [...map].map(([unit, piecesPerUnit]) => ({ unit, piecesPerUnit }));
}

const label = (i: { name: string; variant: string | null }) => i.variant ? `${i.name} · ${i.variant}` : i.name;

export async function createItem(db: D1Database, user: SessionUser, input: z.infer<typeof itemBodySchema>): Promise<Item> {
  if (!mayCreate(user, input.kind)) throw forbidden('Вы не можете добавлять позиции этой группы.');
  const id = newId('it');
  const now = nowIso();
  const units = unitsFor(input);
  try {
    await db.batch([
      db.prepare(`INSERT INTO items (id, kind, name, variant, sku, mg_per_piece, min_stock_g, status, version, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?)`)
        .bind(id, input.kind, input.name, input.variant || null, input.sku || null, input.mgPerPiece,
          input.kind === 'material' ? input.minStockG : null, user.id, now, now),
      ...units.map(u => db.prepare('INSERT INTO item_units (item_id, unit, pieces_per_unit) VALUES (?, ?, ?)').bind(id, u.unit, u.piecesPerUnit)),
      eventStatement(db, user, 'item', id, 'Позиция создана', label(input)),
    ]);
  } catch (error) {
    if (isUniqueFailure(error, 'items')) throw badRequest('Позиция с таким артикулом уже есть в этой группе.');
    throw error;
  }
  return (await getItems(db, [id])).get(id)!;
}

export async function updateItem(db: D1Database, user: SessionUser, id: string, input: z.infer<typeof itemUpdateSchema>): Promise<Item> {
  if (!manager(user)) throw forbidden('Изменять общие позиции могут руководитель и администратор.');
  const current = (await getItems(db, [id])).get(id);
  if (!current) throw notFound('Позиция не найдена.');
  if (current.kind !== input.kind) throw badRequest('Группу позиции изменить нельзя.');
  if (current.version !== input.baseVersion) throw conflict('Позицию уже изменили. Откройте её заново.');
  const units = unitsFor(input);
  try {
    await db.batch([
      db.prepare(`UPDATE items SET name = ?, variant = ?, sku = ?, mg_per_piece = ?, min_stock_g = ?, status = ?, version = version + 1,
          updated_at = ? WHERE id = ? AND version = ?`)
        .bind(input.name, input.variant || null, input.sku || null, input.mgPerPiece, input.kind === 'material' ? input.minStockG : null,
          input.status, nowIso(), id, input.baseVersion),
      guard(db, 'SELECT changes() = 1'),
      db.prepare('DELETE FROM item_units WHERE item_id = ?').bind(id),
      ...units.map(u => db.prepare('INSERT INTO item_units (item_id, unit, pieces_per_unit) VALUES (?, ?, ?)').bind(id, u.unit, u.piecesPerUnit)),
      eventStatement(db, user, 'item', id, input.status === 'archived' && current.status === 'active' ? 'Позиция в архиве' : 'Позиция изменена',
        `${label(current)} → ${label(input)}; ${current.mgPerPiece ?? '—'} → ${input.mgPerPiece ?? '—'} мг/шт`),
    ]);
  } catch (error) {
    if (isGuardFailure(error)) throw conflict('Позицию уже изменили. Откройте её заново.');
    if (isUniqueFailure(error, 'items')) throw badRequest('Позиция с таким артикулом уже есть в этой группе.');
    throw error;
  }
  return (await getItems(db, [id])).get(id)!;
}

// ---- product photo ----

/** Managers set the photo; everyone who sees the item's group sees it. */
export async function saveItemPhoto(db: D1Database, user: SessionUser, id: string, body: ArrayBuffer): Promise<Item> {
  if (!manager(user)) throw forbidden('Фото позиции меняют руководитель и администратор.');
  const item = (await getItems(db, [id])).get(id);
  if (!item) throw notFound('Позиция не найдена.');
  const bytes = new Uint8Array(body);
  if (!bytes.length) throw badRequest('Выберите фото.');
  if (bytes.length > ITEM_PHOTO_MAX_BYTES) throw badRequest('Фото слишком большое.');
  const mime = sniffImage(bytes);
  if (!mime) throw badRequest('Подходят только фото в формате JPEG, PNG или WebP.');
  await db.batch([
    db.prepare(`INSERT INTO item_photos (item_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`)
      .bind(id, mime, body, nowIso()),
    eventStatement(db, user, 'item', id, item.photo ? 'Фото позиции заменено' : 'Фото позиции добавлено', label(item)),
  ]);
  return (await getItems(db, [id])).get(id)!;
}

export async function deleteItemPhoto(db: D1Database, user: SessionUser, id: string): Promise<Item> {
  if (!manager(user)) throw forbidden('Фото позиции меняют руководитель и администратор.');
  const item = (await getItems(db, [id])).get(id);
  if (!item) throw notFound('Позиция не найдена.');
  if (item.photo) {
    await db.batch([
      db.prepare('DELETE FROM item_photos WHERE item_id = ?').bind(id),
      eventStatement(db, user, 'item', id, 'Фото позиции удалено', label(item)),
    ]);
  }
  return (await getItems(db, [id])).get(id)!;
}

export async function loadItemPhoto(db: D1Database, user: SessionUser, id: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const row = await db.prepare(`SELECT p.mime, p.data, i.kind FROM item_photos p JOIN items i ON i.id = p.item_id WHERE p.item_id = ?`)
    .bind(id).first<{ mime: string; data: ArrayBuffer | number[]; kind: 'finished' | 'material' }>();
  if (!row || !visibleKinds(user).includes(row.kind)) throw notFound('Фото нет.');
  return { mime: row.mime, bytes: row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data) };
}
