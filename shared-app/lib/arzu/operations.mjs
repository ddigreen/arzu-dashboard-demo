import '../../public/dashboard/product-math.js';
const P = globalThis.ARZUProductMath;
const MAX = 1e12;
const MAX_LINES = 100;
const KINDS = ['finished', 'material'];
const MATERIAL_UNITS = ['кг', 'г', 'т', 'л', 'мл', 'шт.', 'ед.', 'уп.', 'кор.', 'м'];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => { throw new Error(message); };

function text(value, max, label) {
  if (value == null) return '';
  if (typeof value !== 'string') invalid(label + ': укажите текст.');
  const result = value.trim().normalize('NFC').replace(/\s+/g, ' ');
  if (result.length > max) invalid(label + ': слишком длинное значение.');
  return result;
}

export function catalogRecord(data, catalog) {
  if (!plain(data)) invalid('Проверьте карточку номенклатуры.');
  const old = data.id ? catalog.find(item => item.id === data.id) : null;
  if (data.id && !old) invalid('Позиция номенклатуры не найдена.');
  const kind = data.kind;
  if (!KINDS.includes(kind) || (old && old.kind !== kind)) invalid('Выберите группу. Группу существующей позиции изменить нельзя.');
  const name = text(data.name, 140, 'Наименование');
  const code = text(data.code, 50, 'Артикул');
  if (!name) invalid('Укажите наименование.');
  const unit = kind === 'finished' ? 'ед.' : data.unit;
  if (kind === 'material' && !MATERIAL_UNITS.includes(unit)) invalid('Выберите единицу измерения.');
  const status = data.status || 'active';
  if (!['active', 'archived'].includes(status)) invalid('Укажите корректный статус.');
  const normalize = value => value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const pack = kind === 'finished' ? P.packaging(data.package ?? old?.package) : undefined;
  const packageKey = value => JSON.stringify(P.packaging(value));
  if (catalog.some(item => item.id !== old?.id && item.kind === kind &&
    ((code && item.code && normalize(item.code) === normalize(code)) ||
      (normalize(item.name) === normalize(name) && normalize(item.code || '') === normalize(code) &&
        (kind !== 'finished' || packageKey(item.package) === packageKey(pack)))))) {
    invalid('Позиция с таким наименованием и артикулом уже есть в этой группе.');
  }
  if (!old && catalog.length >= 1000) invalid('Справочник может содержать не более 1000 позиций.');
  return { id: old?.id ?? 'n-' + crypto.randomUUID(), name, code, kind, unit, status,
    ...(pack ? {package: pack} : {}) };
}

function number(value, label, integer = false) {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX ||
    (integer ? !Number.isSafeInteger(value) : Math.abs(value - Math.round(value * 100) / 100) > 1e-9)) {
    invalid(integer ? label + ': укажите целое количество больше нуля.' :
      label + ': укажите сумму больше нуля, не более двух знаков после запятой.');
  }
  return integer ? value : Math.round(value * 100) / 100;
}

function rows(source) {
  if (!Array.isArray(source) || source.length > MAX_LINES) invalid('В одном отчёте допускается до 100 строк детализации.');
  const ids = new Set();
  return source.map(row => {
    if (!plain(row) || typeof row.id !== 'string' || !/^[\w-]{1,64}$/.test(row.id) || ids.has(row.id)) {
      invalid('Некорректные или повторяющиеся строки отчёта.');
    }
    ids.add(row.id);
    return row;
  });
}

export function operationalDetails(payload, previous, catalog, required) {
  const product = ['production', 'sales'].includes(payload.dept);
  const finance = payload.dept === 'finance';
  const field = product ? 'products' : 'cash';
  const old = previous?.details?.[field];
  const source = payload.details;
  if (source !== undefined && source !== null && (!plain(source) || !(product || finance) ||
    Object.keys(source).some(key => key !== field) || !Array.isArray(source[field]))) {
    invalid('Детализация не соответствует участку отчёта.');
  }
  if (!(product || finance)) return { details: undefined, derived: {} };
  const enabled = product ? catalog.some(item => item.kind === 'finished' && item.status === 'active') : finance;
  // A legacy draft with existing figures stays editable. A new report uses detail
  // as soon as the applicable catalog exists (and always for new finance reports).
  const oldTotals = product ? [previous?.values?.[payload.dept === 'production' ? 'output' : 'units']] :
    [previous?.values?.receipts, previous?.values?.payments];
  const legacy = previous && !old && oldTotals.some(value => typeof value === 'number' && value > 0);
  const supplied = source?.[field] ?? old;
  if (supplied === undefined && (!enabled || legacy)) return { details: undefined, derived: {} };
  const input = rows(supplied ?? []);
  if (payload.noOperations === true && input.length) invalid('При отметке «Операций не было» удалите строки операций.');
  const previousRows = new Map((old || []).map(row => [row.id, row]));
  if (product) {
    const ids = new Set(), items = new Map(catalog.map(item => [item.id, item]));
    const entries = input.map(row => {
      const before = previousRows.get(row.id);
      const item = row.itemId ? items.get(row.itemId) : null;
      if (row.itemId && (item?.kind !== 'finished' || (item.status !== 'active' && before?.itemId !== item.id))) {
        invalid('Выберите активную позицию готовой продукции из справочника.');
      }
      if (item && ids.has(item.id)) invalid('Каждую позицию укажите один раз, сложив количество.');
      if (item) ids.add(item.id);
      const quantity = number(row.quantity, 'Количество', true);
      if (required && (!item || quantity === null)) invalid('Выберите продукцию и укажите количество в каждой строке.');
      const snapshot = item && before?.itemId === item.id ? before : item;
      // Existing lines retain their own package, including unknown weight on v16
      // records. Updating the shared catalog must never change historical mass.
      const pack = item && before?.itemId === item.id ? P.rowPackage(before) : P.packaging(item?.package);
      if (row.package !== undefined && JSON.stringify(P.packaging(row.package)) !== JSON.stringify(pack)) {
        invalid('Фасовка позиции изменилась. Примените актуальную фасовку строки и проверьте количество перед сохранением.');
      }
      const converted = P.calculate(quantity, pack);
      return { id: row.id, itemId: item?.id ?? null, name: snapshot?.name ?? '',
        code: snapshot?.code ?? '', unit: pack.inputUnit, quantity, package: pack, ...converted };
    });
    if (required && !entries.length && !payload.noOperations &&
      !(payload.dept === 'production' && payload.values?.raw > 0)) {
      invalid('Добавьте хотя бы одну позицию продукции или отметьте отсутствие операций.');
    }
    const totals = P.summarizeRows(entries);
    const total = !required && !payload.noOperations && (!entries.length || entries.some(row => row.quantity === null)) ?
      null : totals.baseUnits;
    if (total > MAX) invalid('Итог продукции превышает допустимое количество.');
    return { details: { products: entries }, derived: { [payload.dept === 'production' ? 'output' : 'units']: total } };
  }
  const entries = input.map(row => {
    if (!['receipt', 'payment'].includes(row.direction)) invalid('Укажите поступление или выплату.');
    const amount = number(row.amount, 'Сумма');
    const purpose = text(row.purpose, 240, 'Назначение');
    const party = text(row.party, 140, row.direction === 'receipt' ? 'Плательщик' : 'Получатель');
    if (required && (amount === null || !purpose || (row.direction === 'receipt' && !party))) {
      invalid('Заполните сумму и назначение каждой операции. Для поступления укажите плательщика.');
    }
    return { id: row.id, direction: row.direction, amount, purpose, party };
  });
  if (required && !entries.length && !payload.noOperations && !(payload.values?.transfers > 0)) {
    invalid('Добавьте денежную операцию, укажите внутренний перевод или отметьте отсутствие операций.');
  }
  const sum = direction => entries.reduce((acc, row) => acc + (row.direction === direction ? Math.round((row.amount ?? 0) * 100) : 0), 0) / 100;
  return { details: { cash: entries }, derived: { receipts: sum('receipt'), payments: sum('payment') } };
}

export function detailChanges(before, after) {
  const index = detail => new Map((detail?.products ?? detail?.cash ?? []).map(row => [row.id, row]));
  const old = index(before), next = index(after);
  return [...new Set([...old.keys(), ...next.keys()])].flatMap(id => {
    const a = old.get(id) ?? null, b = next.get(id) ?? null;
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ old: a, new: b }];
  });
}

export function mayCreateCatalog(user, kind) {
  return ['director', 'admin'].includes(user.role) ||
    user.role === 'staff' && (['production', 'sales'].includes(user.dept) && kind === 'finished' ||
      user.dept === 'warehouse' && kind === 'material');
}
