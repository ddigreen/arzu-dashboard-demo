// Moves an ARZU v17 snapshot into an empty ARZU v2 database.
//
// Input: the v17 tables (users with password hashes, reports, catalog, settings), either read from a
// D1 export or taken from the director's /api/state JSON (that one has no password hashes).
// Output: SQL statements in dependency order, a summary and warnings for a person to read.
//
// Rules, one per v17 field (nothing is invented; what v2 cannot hold goes into the report note):
//  * Users keep their id, login and v17 password hash (scheme "v17"; v2 re-hashes on first login).
//    director → review:*, admin → admin:*, staff → enter:<dept>. Without a login or hash → disabled.
//  * Items keep their id. Packaging → mg per piece + an input unit. Same name twice → the package
//    becomes the variant so people can tell them apart.
//  * Reports keep their id, date, status, author and history. Production/sales lines keep their
//    snapshots. Totals-only days (before the catalog existed) get one line on the archived item
//    "Продукция без разбивки (v17)". Sales revenue was one sum per day: with one product line it goes
//    on that line, otherwise on a separate "без разбивки" line, so item quantities stay exact.
//  * Warehouse v17 kept one total in kg: a single material "Сырьё — общий остаток (v17)" carries it,
//    and the day's stock is a count (v2 then shows the difference with the book).
//  * Finance rows → operations. v17 opex was a sum inside payments: it is marked on the payments
//    that add up to it exactly (only if one such set exists), otherwise it stays in the note.
//    Transfers were a sum → one transfer operation.
//
// Only erasable TypeScript, no runtime imports: scripts/import-v17.mjs loads this file with plain Node.

export type Param = string | number | null;
export interface Statement { sql: string; params: Param[] }

type Dept = 'production' | 'warehouse' | 'sales' | 'finance';
const DEPTS: Dept[] = ['production', 'warehouse', 'sales', 'finance'];

export interface V17Package { inputUnit?: string; piecesPerUnit?: number; gramsPerPiece?: number | null }
export interface V17User {
  id: string; name: string; role: string; dept?: string | null; status?: string;
  login?: string | null; salt?: string | null; hash?: string | null; iterations?: number | null;
}
export interface V17Item {
  id: string; name: string; code?: string; kind: string; unit?: string; status?: string; package?: V17Package;
  createdBy?: string; createdAt?: string; updatedAt?: string;
}
interface V17ProductRow { id: string; itemId?: string | null; name?: string; code?: string; unit?: string; quantity?: number | null; package?: V17Package }
interface V17CashRow { id: string; direction?: string; amount?: number | null; purpose?: string; party?: string }
interface V17History { at?: string; actor?: string; actorId?: string; action?: string; reason?: string; newStatus?: string }
export interface V17Report {
  id: string; date: string; dept: string; status: string; author?: string; authorId?: string;
  createdAt?: string; updatedAt?: string; approvedAt?: string; returnReason?: string;
  values?: Record<string, number | null | undefined>;
  details?: { products?: V17ProductRow[]; cash?: V17CashRow[] };
  comment?: string; files?: Array<string | { name?: string }>; noOperations?: boolean; history?: V17History[];
}
export interface V17Settings { dailyPlan?: number | null; defectLimit?: number | null; stockMin?: number | null; openingBalance?: number | null }
export interface V17Snapshot { settings?: V17Settings; users: V17User[]; reports: V17Report[]; catalog?: V17Item[] }

export interface ImportSummary {
  users: { total: number; canLogIn: number; needPassword: number };
  items: number;
  reports: Record<string, number>;
  lines: { production: number; warehouse: number; sales: number; cash: number };
  events: number;
  plan: number | null;
  openingTiyn: number | null;
}
export interface ImportResult { statements: Statement[]; summary: ImportSummary; warnings: string[] }

export const PLACEHOLDER_PRODUCT = 'it_v17_total';
export const PLACEHOLDER_MATERIAL = 'mt_v17_raw';
const NOTE_MAX = 2000;
const LOGIN = /^[a-z0-9._-]{3,40}$/;
const INPUT_UNITS = ['шт.', 'уп.', 'кор.', 'меш.', 'ед.'];
const MASS_UNITS = ['кг', 'г', 'т'];

const insert = (table: string, row: Record<string, Param>): Statement => {
  const cols = Object.keys(row);
  return { sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params: cols.map(c => row[c]) };
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const scaled = (v: unknown, factor: number): number | null => { const n = num(v); return n === null ? null : Math.round(n * factor); };
const positive = (v: number | null) => (v !== null && v > 0 ? v : null);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const money = (tiyn: number) => (tiyn / 100).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ₸';
const nameKey = (s: string) => s.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

function pack(p: V17Package | undefined, legacyUnit = 'ед.') {
  const unit = p?.inputUnit && INPUT_UNITS.includes(p.inputUnit) ? p.inputUnit : INPUT_UNITS.includes(legacyUnit) ? legacyUnit : 'ед.';
  const ppu = Number.isSafeInteger(p?.piecesPerUnit) && (p!.piecesPerUnit as number) >= 1 ? (p!.piecesPerUnit as number) : 1;
  const g = num(p?.gramsPerPiece);
  return { unit, ppu, mg: g !== null && g > 0 ? Math.round(g * 1000) : null };
}

function piecesAndWeight(qty: number | null, ppu: number, mg: number | null) {
  if (qty === null) return { pieces: null, weight: null };
  const pieces = BigInt(qty) * BigInt(ppu);
  const weight = mg === null ? null : pieces * BigInt(mg);
  const safe = (b: bigint | null) => (b === null || b > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(b));
  return { pieces: safe(pieces), weight: safe(weight) };
}

/** The one set of payments that adds up to the opex sum, or null when there is none or more than one. */
export function opexPayments(amounts: number[], target: number): number[] | null {
  if (target <= 0) return [];
  if (amounts.length > 16) return amounts.reduce((s, a) => s + a, 0) === target ? amounts.map((_, i) => i) : null;
  let found: number[] | null = null;
  for (let mask = 1; mask < 1 << amounts.length; mask++) {
    let sum = 0;
    const picked: number[] = [];
    for (let i = 0; i < amounts.length; i++) if (mask & (1 << i)) { sum += amounts[i]; picked.push(i); }
    if (sum !== target) continue;
    if (found) return null;
    found = picked;
  }
  return found;
}

function note(comment: string | undefined, extras: string[]): string | null {
  const head = extras.length ? ['Перенесено из v17:', ...extras.map(e => '• ' + e)].join('\n') : '';
  let body = text(comment);
  const room = NOTE_MAX - head.length - (body && head ? 2 : 0);
  if (body.length > room) body = body.slice(0, Math.max(0, room - 1)) + '…';
  return [body, head].filter(Boolean).join('\n\n') || null;
}

export function convertV17(snapshot: V17Snapshot, options: { now: string; today: string }): ImportResult {
  if (!snapshot || !Array.isArray(snapshot.users) || !Array.isArray(snapshot.reports)) {
    throw new Error('Это не данные ARZU v17: нет списка пользователей или отчётов.');
  }
  const { now, today } = options;
  const warnings: string[] = [];
  const statements: Statement[] = [];
  const events: Statement[] = [];
  const summary: ImportSummary = {
    users: { total: 0, canLogIn: 0, needPassword: 0 }, items: 0, reports: {},
    lines: { production: 0, warehouse: 0, sales: 0, cash: 0 }, events: 0, plan: null, openingTiyn: null,
  };
  let evSeq = 0;
  const event = (at: string | undefined, actorId: string | null, actorName: string | null, entity: string, entityId: string, action: string, detail: string | null) => {
    events.push(insert('events', {
      id: `ev_v17_${++evSeq}`, at: at && !Number.isNaN(Date.parse(at)) ? at : now, actor_id: actorId, actor_name: actorName,
      entity, entity_id: entityId, action: action.slice(0, 300), detail: detail ? detail.slice(0, 2000) : null,
    }));
  };

  // The import is for an empty database only: stop before anything is written otherwise.
  statements.push({
    sql: 'INSERT INTO _guard (ok) SELECT NULL WHERE EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM items) OR EXISTS (SELECT 1 FROM reports)',
    params: [],
  });

  // ---- users ----
  const users = snapshot.users.filter(u => u && typeof u.id === 'string');
  const byId = new Map(users.map(u => [u.id, u]));
  const manager = users.find(u => u.role === 'director' && u.status !== 'disabled') ?? users.find(u => u.role === 'admin');
  const fallbackActor = manager?.id ?? 'v17-import';
  const logins = new Set<string>();
  for (const u of users) {
    const name = text(u.name) || u.id;
    let login = text(u.login).toLowerCase();
    const originalLogin = login;
    if (login && !LOGIN.test(login)) login = login.replace(/[^a-z0-9._-]/g, '').slice(0, 40);
    if (!LOGIN.test(login) || logins.has(login)) {
      const base = ('v17-' + u.id.toLowerCase().replace(/[^a-z0-9._-]/g, '')).slice(0, 36);
      let candidate = base.length >= 3 ? base : 'v17-user';
      for (let i = 2; logins.has(candidate); i++) candidate = `${base}-${i}`;
      login = candidate;
    }
    if (originalLogin && login !== originalLogin) warnings.push(`Логин «${originalLogin}» (${name}) не подходит для v2 — назначен «${login}».`);
    logins.add(login);
    const hasHash = !!(u.hash && u.salt && /^[a-f0-9]{64}$/i.test(u.hash) && /^([a-f0-9]{2})+$/i.test(u.salt) && Number.isSafeInteger(u.iterations));
    const active = u.status === 'active' && hasHash && !!originalLogin;
    statements.push(insert('users', {
      id: u.id, login, name, password_hash: hasHash ? u.hash!.toLowerCase() : '', password_salt: hasHash ? u.salt!.toLowerCase() : '',
      password_iterations: hasHash ? (u.iterations as number) : 100000, password_scheme: hasHash ? 'v17' : 'none',
      status: active ? 'active' : 'disabled', auth_version: 1, version: 1, created_at: now, updated_at: now,
    }));
    const grant = u.role === 'director' ? ['review', '*'] : u.role === 'admin' ? ['admin', '*']
      : u.role === 'staff' && DEPTS.includes(u.dept as Dept) ? ['enter', u.dept as string] : null;
    if (grant) statements.push(insert('grants', { user_id: u.id, permission: grant[0], dept: grant[1] }));
    else warnings.push(`${name}: в v17 роль «${u.role}» без понятного участка — права не выданы.`);
    summary.users.total++;
    if (active) summary.users.canLogIn++;
    else {
      summary.users.needPassword++;
      if (u.status !== 'disabled') warnings.push(`${name}: в v17 не было ${originalLogin ? 'пароля' : 'логина'} — задайте логин и пароль в «Пользователи» и включите доступ.`);
    }
    event(now, null, 'Перенос данных', 'user', u.id, 'Перенесён из ARZU v17', `${name}: ${grant ? grant.join(':') : 'без прав'}`);
  }
  if (!users.some(u => u.role === 'admin' && u.status === 'active' && u.hash)) {
    warnings.push('Нет администратора с паролем: после переноса выполните scripts/create-admin.mjs, чтобы войти.');
  }
  const authorOf = (r: V17Report): string => {
    if (r.authorId && byId.has(r.authorId)) return r.authorId;
    const same = users.filter(u => u.role === 'staff' && u.dept === r.dept && text(u.name) === text(r.author));
    return same.length === 1 ? same[0].id : r.authorId || fallbackActor;
  };

  // ---- items ----
  const catalog = (snapshot.catalog ?? []).filter(i => i && typeof i.id === 'string' && (i.kind === 'finished' || i.kind === 'material'));
  const sameName = new Map<string, number>();
  for (const i of catalog) sameName.set(`${i.kind}|${nameKey(text(i.name))}`, (sameName.get(`${i.kind}|${nameKey(text(i.name))}`) ?? 0) + 1);
  const skus = new Set<string>();
  const itemRows = (id: string, kind: string, name: string, variant: string | null, sku: string | null, mg: number | null, minStockG: number | null,
    status: string, createdBy: string, createdAt: string, updatedAt: string, units: Array<[string, number]>) => {
    statements.push(insert('items', {
      id, kind, name, variant, sku, mg_per_piece: mg, min_stock_g: minStockG, status, version: 1,
      created_by: createdBy, created_at: createdAt, updated_at: updatedAt,
    }));
    for (const [unit, ppu] of units) statements.push(insert('item_units', { item_id: id, unit, pieces_per_unit: ppu }));
    summary.items++;
  };
  for (const i of catalog) {
    const name = text(i.name) || 'Без названия';
    let sku: string | null = text(i.code) || null;
    if (sku && skus.has(`${i.kind}|${sku}`)) { warnings.push(`Артикул «${sku}» повторяется — у «${name}» он убран.`); sku = null; }
    if (sku) skus.add(`${i.kind}|${sku}`);
    const status = i.status === 'archived' ? 'archived' : 'active';
    const createdBy = i.createdBy && byId.has(i.createdBy) ? i.createdBy : fallbackActor;
    const twin = (sameName.get(`${i.kind}|${nameKey(name)}`) ?? 0) > 1;
    if (i.kind === 'finished') {
      const p = pack(i.package);
      const units = new Map<string, number>([['шт.', 1]]);
      if (p.unit !== 'шт.') units.set(p.unit, p.ppu);
      else if (p.ppu !== 1) {
        units.set('ед.', p.ppu);
        warnings.push(`«${name}»: в v17 «шт.» содержала ${p.ppu} шт.; в v2 эта фасовка названа «ед.». Старые отчёты не меняются.`);
      }
      const variant = twin ? [p.unit !== 'шт.' || p.ppu !== 1 ? `${p.unit} по ${p.ppu} шт.` : '', p.mg ? `${p.mg / 1000} г` : '', sku ?? ''].filter(Boolean).join(', ') || null : null;
      itemRows(i.id, 'finished', name, variant, sku, p.mg, null, status, createdBy, i.createdAt || now, i.updatedAt || i.createdAt || now, [...units]);
    } else {
      const unit = text(i.unit) || 'кг';
      const mass = MASS_UNITS.includes(unit);
      if (!mass) warnings.push(`Материал «${name}» в v17 учитывался в «${unit}», а склад v2 ведётся в килограммах.`);
      const variant = [twin && sku ? sku : '', mass ? '' : `в v17: ${unit}`].filter(Boolean).join(', ') || null;
      itemRows(i.id, 'material', name, variant, sku, null, null, status, createdBy, i.createdAt || now, i.updatedAt || i.createdAt || now, [['шт.', 1]]);
    }
  }
  const items = new Map(catalog.map(i => [i.id, i]));

  // ---- reports ----
  const reports = snapshot.reports
    .filter(r => r && typeof r.id === 'string' && DEPTS.includes(r.dept as Dept) && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.dept.localeCompare(b.dept));
  const skipped = snapshot.reports.length - reports.length;
  if (skipped) warnings.push(`Пропущено записей отчётов с неизвестным участком или датой: ${skipped}.`);
  let needProduct = false;
  let needMaterial = false;
  const lines: Statement[] = [];
  let lastStockG: number | null = null;

  for (const r of reports) {
    const dept = r.dept as Dept;
    const v = r.values ?? {};
    const status = ['draft', 'submitted', 'returned', 'approved'].includes(r.status) ? r.status : 'draft';
    if (status !== r.status) warnings.push(`Отчёт ${r.date} (${dept}): неизвестный статус «${r.status}» перенесён как черновик.`);
    const author = authorOf(r);
    const history = Array.isArray(r.history) ? r.history : [];
    const last = (test: (h: V17History) => boolean) => [...history].reverse().find(test);
    const sent = last(h => /отправлен/i.test(h.action ?? ''));
    const reviewed = last(h => h.newStatus === 'approved' || h.newStatus === 'returned');
    const extras: string[] = [];
    let noActivity = r.noOperations === true;
    let defect: number | null = null;
    let rawG: number | null = null;
    let pos = 0;
    const productLine = (table: 'production_lines' | 'sales_lines', id: string, itemId: string, itemName: string, unit: string, ppu: number,
      qty: number | null, mg: number | null, extra: Record<string, Param> = {}) => {
      const { pieces, weight } = piecesAndWeight(qty, ppu, mg);
      lines.push(insert(table, {
        report_id: r.id, id, position: pos++, item_id: itemId, item_name: itemName, item_variant: null, unit, pieces_per_unit: ppu,
        qty, pieces, mg_per_piece: mg, weight_mg: weight, ...extra, created_by: author,
      }));
      summary.lines[table === 'production_lines' ? 'production' : 'sales']++;
    };
    const detailedRows = (rows: V17ProductRow[] | undefined) => (Array.isArray(rows) ? rows : []).filter(row => {
      if (row.itemId) return true;
      extras.push('строка без выбранной продукции пропущена');
      return false;
    });
    const rowLine = (table: 'production_lines' | 'sales_lines', row: V17ProductRow, extra: Record<string, Param> = {}) => {
      const p = pack(row.package, row.unit);
      const qty = positive(num(row.quantity));
      const name = text(row.name) || text(items.get(row.itemId!)?.name) || 'Позиция из v17';
      productLine(table, row.id, row.itemId!, name, row.unit && INPUT_UNITS.includes(row.unit) ? row.unit : p.unit, p.ppu, qty, p.mg, extra);
    };

    if (dept === 'production') {
      defect = num(v.defects);
      rawG = scaled(v.raw, 1000);
      const rows = detailedRows(r.details?.products);
      if (r.details?.products) rows.forEach(row => rowLine('production_lines', row));
      else if (positive(num(v.output)) !== null) {
        needProduct = true;
        productLine('production_lines', 'v17-total', PLACEHOLDER_PRODUCT, 'Продукция без разбивки (v17)', 'ед.', 1, num(v.output), null);
        extras.push('выпуск в v17 вводился одной цифрой — он показан строкой «Продукция без разбивки»');
      }
    }

    if (dept === 'sales') {
      const revenue = positive(scaled(v.revenue, 100));
      const rows = r.details?.products ? detailedRows(r.details.products) : null;
      if (rows && rows.length === 1) {
        rowLine('sales_lines', rows[0], { amount_tiyn: revenue, customer: null });
      } else if (rows && rows.length > 1) {
        rows.forEach(row => rowLine('sales_lines', row, { amount_tiyn: null, customer: null }));
        if (revenue !== null) {
          needProduct = true;
          productLine('sales_lines', 'v17-revenue', PLACEHOLDER_PRODUCT, 'Продукция без разбивки (v17)', 'ед.', 1, null, null, { amount_tiyn: revenue, customer: null });
          extras.push('выручка в v17 вводилась одной суммой на день — она показана отдельной строкой, количество по товарам сохранено');
        }
      } else {
        // Totals-only day (no product lines in v17): quantity and revenue on one helper line.
        const units = rows ? null : positive(num(v.units));
        if (units !== null || revenue !== null) {
          needProduct = true;
          productLine('sales_lines', 'v17-total', PLACEHOLDER_PRODUCT, 'Продукция без разбивки (v17)', 'ед.', 1, units, null, { amount_tiyn: revenue, customer: null });
          extras.push('продажи в v17 вводились одной цифрой — они показаны строкой «Продукция без разбивки»');
        }
      }
      const cost = positive(scaled(v.cost, 100));
      if (cost !== null) extras.push(`себестоимость проданного: ${money(cost)}`);
    }

    if (dept === 'warehouse') {
      const stock = scaled(v.stock, 1000);
      const received = scaled(v.received, 1000);
      const issued = scaled(v.issued, 1000);
      const carried = noActivity && (stock === null || stock === lastStockG);
      if (!carried && (stock !== null || received !== null || issued !== null)) {
        noActivity = false;
        needMaterial = true;
        lines.push(insert('warehouse_lines', {
          report_id: r.id, id: 'v17-total', position: 0, item_id: PLACEHOLDER_MATERIAL, item_name: 'Сырьё — общий остаток (v17)', item_variant: null,
          received_g: received, issued_g: issued, counted_g: stock, created_by: author,
        }));
        summary.lines.warehouse++;
        if (r.noOperations) extras.push('в v17 отмечено «операций не было», но указан новый остаток — он перенесён как пересчёт');
      }
      if (status === 'approved' && stock !== null) lastStockG = stock;
    }

    if (dept === 'finance') {
      const op = (id: string, direction: string, amount: number | null, purpose: string, party: string | null, isOpex: boolean) => {
        lines.push(insert('cash_operations', {
          report_id: r.id, id, position: pos++, direction, amount_tiyn: amount, purpose, counterparty: party,
          is_opex: isOpex ? 1 : 0, created_by: author, article_id: null,
        }));
        summary.lines.cash++;
      };
      const opex = scaled(v.opex, 100) ?? 0;
      const transfers = positive(scaled(v.transfers, 100));
      const rows = Array.isArray(r.details?.cash) ? r.details!.cash! : null;
      if (rows) {
        const valid = rows.filter(row => row.direction === 'receipt' || row.direction === 'payment');
        const payments = valid.filter(row => row.direction === 'payment' && positive(scaled(row.amount, 100)) !== null);
        const picked = opexPayments(payments.map(row => scaled(row.amount, 100)!), opex);
        const opexIds = new Set((picked ?? []).map(i => payments[i].id));
        if (opex > 0 && picked === null) extras.push(`операционные расходы за день: ${money(opex)} — в v17 они не были привязаны к конкретным выплатам`);
        for (const row of valid) {
          op(row.id, row.direction === 'receipt' ? 'in' : 'out', positive(scaled(row.amount, 100)), text(row.purpose), text(row.party) || null, opexIds.has(row.id));
        }
      } else {
        const receipts = positive(scaled(v.receipts, 100));
        const paid = positive(scaled(v.payments, 100));
        if (receipts !== null) op('v17-in', 'in', receipts, 'Поступления за день (сумма из v17)', null, false);
        if (paid !== null) {
          const opexPart = Math.min(opex, paid);
          if (paid - opexPart > 0) op('v17-out', 'out', paid - opexPart, 'Выплаты за день (сумма из v17)', null, false);
          if (opexPart > 0) op('v17-opex', 'out', opexPart, 'Операционные расходы за день (сумма из v17)', null, true);
        }
        if (receipts !== null || paid !== null) extras.push('в v17 этот день вводился итогами — суммы перенесены одной операцией на каждое направление');
      }
      if (transfers !== null) op('v17-transfer', 'transfer', transfers, 'Внутренние переводы (сумма из v17)', null, false);
    }

    const files = (Array.isArray(r.files) ? r.files : []).map(f => (typeof f === 'string' ? f : text(f?.name))).filter(Boolean);
    if (files.length) extras.push(`вложения остались в v17: ${files.join(', ')}`);

    statements.push(insert('reports', {
      id: r.id, dept, date: r.date, revision_no: 1, supersedes_id: null, status, version: 1,
      no_activity: noActivity ? 1 : 0, note: note(r.comment, extras),
      defect_pieces: dept === 'production' ? (defect !== null && Number.isSafeInteger(defect) && defect >= 0 ? defect : null) : null,
      raw_used_g: dept === 'production' && rawG !== null && rawG >= 0 ? rawG : null,
      correction_reason: null,
      return_reason: status === 'returned' ? text(r.returnReason) || text(reviewed?.reason) || null : null,
      created_by: author, updated_by: last(h => !!h.actorId)?.actorId ?? author,
      created_at: r.createdAt || `${r.date}T13:00:00.000Z`, updated_at: r.updatedAt || r.createdAt || `${r.date}T13:00:00.000Z`,
      submitted_by: status === 'draft' ? null : sent?.actorId ?? author,
      submitted_at: status === 'draft' ? null : sent?.at ?? r.updatedAt ?? null,
      reviewed_by: status === 'approved' || status === 'returned' ? reviewed?.actorId ?? null : null,
      reviewed_at: status === 'approved' || status === 'returned' ? reviewed?.at ?? r.approvedAt ?? r.updatedAt ?? null : null,
    }));
    summary.reports[status] = (summary.reports[status] ?? 0) + 1;
    for (const h of history) {
      if (!h.action) continue;
      event(h.at, h.actorId && byId.has(h.actorId) ? h.actorId : null, h.actor ?? null, 'report', `${dept}:${r.date}`, h.action, text(h.reason) || null);
    }
    event(now, null, 'Перенос данных', 'report', `${dept}:${r.date}`, 'Перенесён из ARZU v17', null);
  }

  // Helper items exist only when some report needs them.
  if (needProduct) {
    itemRows(PLACEHOLDER_PRODUCT, 'finished', 'Продукция без разбивки (v17)', null, null, null, null, 'archived', fallbackActor, now, now, [['шт.', 1], ['ед.', 1]]);
  }
  const stockMinG = scaled(snapshot.settings?.stockMin, 1000);
  if (needMaterial) {
    itemRows(PLACEHOLDER_MATERIAL, 'material', 'Сырьё — общий остаток (v17)', null, null, null, stockMinG !== null && stockMinG >= 0 ? stockMinG : null,
      'active', fallbackActor, now, now, [['шт.', 1]]);
  } else if (stockMinG !== null) warnings.push('Минимальный остаток сырья из v17 не перенесён: в v17 нет отчётов склада.');

  // ---- settings ----
  const s = snapshot.settings ?? {};
  const firstDate = (dept: Dept, approvedOnly: boolean) => reports.find(r => r.dept === dept && (!approvedOnly || r.status === 'approved'))?.date;
  const plan = num(s.dailyPlan);
  if (plan !== null && Number.isSafeInteger(plan) && plan >= 0) {
    statements.push(insert('plans', { effective_from: firstDate('production', false) ?? today, daily_pieces: plan, set_by: fallbackActor, set_at: now }));
    summary.plan = plan;
  }
  const opening = scaled(s.openingBalance, 100);
  if (opening !== null) {
    statements.push(insert('cash_openings', {
      date: firstDate('finance', true) ?? firstDate('finance', false) ?? today, amount_tiyn: opening, set_by: fallbackActor, set_at: now,
    }));
    summary.openingTiyn = opening;
  }
  if (num(s.defectLimit) !== null) warnings.push(`Порог брака ${s.defectLimit}% из v17 в v2 не используется.`);

  statements.push(...lines, ...events);
  summary.events = events.length;
  return { statements, summary, warnings };
}

const literal = (v: Param): string => {
  if (v === null) return 'NULL';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('Нечисловое значение в данных переноса.');
    return String(v);
  }
  // One statement per line: line breaks inside text are written as char(10).
  return v.replace(/\r\n?/g, '\n').split('\n').map(part => `'${part.replace(/'/g, "''")}'`).join(' || char(10) || ');
};

/** SQL file for `wrangler d1 execute --file`: one statement per line, values inlined. */
export function toSqlScript(statements: Statement[], header: string[] = []): string {
  const body = statements.map(({ sql, params }) => {
    let i = 0;
    const out = sql.replace(/\?/g, () => literal(params[i++]));
    if (i !== params.length) throw new Error('Число значений не совпадает с запросом.');
    return out + ';';
  });
  return [...header.map(h => '-- ' + h), ...body].join('\n') + '\n';
}
