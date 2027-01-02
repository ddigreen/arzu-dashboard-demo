// Turns a table from Excel (our template or a file kept another way) into daily reports of sales or
// finance. Columns are recognised by their headers, dates and sums in the usual written forms, product,
// customer and article names by meaning rather than exact spelling. What cannot be understood is
// reported row by row; nothing is guessed silently.
import { MIN_DATE } from './dates';
import { INPUT_UNITS } from './numbers';
import type { Article, CashOperation, Counterparty, FinanceData, Item, SalesData } from './types';
import type { Cell } from './xlsx';
import { serialToIso } from './xlsx';

export type ImportDept = 'sales' | 'finance';
export type FieldKey = 'date' | 'item' | 'unit' | 'qty' | 'amount' | 'customer' | 'type' | 'inflow' | 'outflow' | 'purpose' | 'counterparty' | 'article' | 'opex';

export interface FieldSpec { key: FieldKey; label: string; required: boolean; synonyms: string[] }

export const FIELDS: Record<ImportDept, FieldSpec[]> = {
  sales: [
    { key: 'date', label: 'Дата', required: true, synonyms: ['дата', 'день', 'дата продажи', 'дата отгрузки', 'дата документа', 'дата реализации'] },
    { key: 'item', label: 'Товар', required: true, synonyms: ['товар', 'позиция', 'продукция', 'продукт', 'номенклатура', 'наименование', 'наименование товара'] },
    { key: 'unit', label: 'Единица', required: false, synonyms: ['единица', 'ед', 'ед изм', 'единица измерения', 'упаковка', 'фасовка ед'] },
    { key: 'qty', label: 'Количество', required: true, synonyms: ['количество', 'кол во', 'колво', 'кол', 'штук', 'количество шт'] },
    { key: 'amount', label: 'Сумма, ₸', required: true, synonyms: ['сумма', 'сумма тг', 'сумма тенге', 'стоимость', 'выручка', 'сумма продажи', 'итого', 'всего'] },
    { key: 'customer', label: 'Покупатель', required: false, synonyms: ['покупатель', 'клиент', 'контрагент', 'получатель', 'заказчик'] },
  ],
  finance: [
    { key: 'date', label: 'Дата', required: true, synonyms: ['дата', 'день', 'дата операции', 'дата платежа', 'дата документа', 'дата проводки'] },
    { key: 'type', label: 'Тип', required: false, synonyms: ['тип', 'вид', 'вид операции', 'тип операции', 'операция', 'направление'] },
    { key: 'amount', label: 'Сумма, ₸', required: false, synonyms: ['сумма', 'сумма тг', 'сумма тенге', 'сумма операции'] },
    { key: 'inflow', label: 'Поступление (отдельная колонка)', required: false, synonyms: ['приход', 'поступление', 'поступило', 'поступления', 'кредит', 'доход', 'сумма прихода'] },
    { key: 'outflow', label: 'Выплата (отдельная колонка)', required: false, synonyms: ['расход', 'выплата', 'выплачено', 'выплаты', 'дебет', 'списание', 'оплачено', 'сумма расхода'] },
    { key: 'purpose', label: 'Назначение', required: false, synonyms: ['назначение', 'назначение платежа', 'комментарий', 'описание', 'основание', 'содержание', 'примечание'] },
    { key: 'counterparty', label: 'Контрагент', required: false, synonyms: ['контрагент', 'плательщик', 'получатель', 'плательщик получатель', 'клиент', 'поставщик', 'покупатель'] },
    { key: 'article', label: 'Статья', required: false, synonyms: ['статья', 'статья ддс', 'статья движения денежных средств', 'статья расходов', 'статья доходов', 'категория'] },
    { key: 'opex', label: 'Операционный расход', required: false, synonyms: ['операционный расход', 'опер расход', 'операционный', 'опер'] },
  ],
};

export type Mapping = Partial<Record<FieldKey, number>>;

// ---------- text ----------

const LATIN: Record<string, string> = {
  a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о',
  p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'й', z: 'з',
};

/** Lower case, «ё» as «е», no quotes or punctuation, single spaces. */
export function plain(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"'`“”„]/g, '').replace(/[^\p{L}\p{N},.]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Words of a product name for comparing: Latin read as Cyrillic («Arzu» = «Арзу»), weights as grams
 * («300 гр», «0,3 кг» → «300г»), the "·" and commas ignored.
 */
export function nameTokens(s: string): string[] {
  let t = plain(s).replace(/[a-z]/g, ch => LATIN[ch] ?? ch);
  t = t.replace(/(\d+(?:[.,]\d+)?)\s*(кг|килограмм\p{L}*)(?![\p{L}])/gu, (_, n) => `${Math.round(Number(n.replace(',', '.')) * 1000)}г `)
    .replace(/(\d+(?:[.,]\d+)?)\s*(г|гр|грамм\p{L}*)(?![\p{L}])/gu, (_, n) => `${Math.round(Number(n.replace(',', '.')))}г `);
  return t.replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean);
}

const sameTokens = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ');

/** Customer and supplier names without legal forms: «ТОО "Магнум Кэш энд Керри"» = «Магнум Кэш энд Керри». */
export function partyKey(s: string): string {
  // \b does not see Cyrillic letters, hence the explicit look-arounds.
  return plain(s).replace(/(?<![\p{L}\p{N}])(тоо|ип|ао|зао|ооо|чп|llp|too|ltd|кх|пк)(?![\p{L}\p{N}])/gu, ' ')
    .replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
}

const itemLabel = (i: Pick<Item, 'name' | 'variant'>) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

// ---------- values ----------

/** A date as people write it, or as Excel stores it → "YYYY-MM-DD"; null when it is not a date. */
export function parseDateCell(v: Cell): string | null {
  if (v === null || v === '' || typeof v === 'boolean') return null;
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialToIso(v) : null;
  const s = v.trim();
  let y: number; let m: number; let d: number;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) { y = +match[1]; m = +match[2]; d = +match[3]; } else {
    match = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:\D|$)/);
    if (!match) return null;
    d = +match[1]; m = +match[2]; y = +match[3];
    if (y < 100) y += 2000;
  }
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const back = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(back.getTime()) || back.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** «1 234 567,50 ₸», «1,234,567.50», 1234567.5 → tiyn. Negative keeps its sign. */
export function parseMoneyCell(v: Cell): number | null {
  if (v === null || v === '' || typeof v === 'boolean') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  let s = v.replace(/[\s  ]/g, '').replace(/(₸|тг\.?|тенге|kzt)/gi, '');
  const negative = /^[-−(]/.test(s);
  s = s.replace(/[-−()+]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // The later one is the decimal mark; the other separates thousands.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma > -1) {
    s = s.length - lastComma - 1 === 3 && s.indexOf(',') !== lastComma ? s.replace(/,/g, '') : s.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const tiyn = Math.round(Number(s) * 100);
  return Number.isSafeInteger(tiyn) ? (negative ? -tiyn : tiyn) : null;
}

export function parseCountCell(v: Cell): number | null {
  if (v === null || v === '' || typeof v === 'boolean') return null;
  const n = typeof v === 'number' ? v : Number(v.replace(/[\s ]/g, '').replace(',', '.'));
  return Number.isInteger(n) && n > 0 && n <= 1_000_000_000 ? n : null;
}

const UNIT_WORDS: Array<[RegExp, string]> = [
  [/^(шт|штук\p{L}*|штука)$/u, 'шт.'], [/^(уп|упак\p{L}*|пач\p{L}*|пак\p{L}*)$/u, 'уп.'], [/^(кор|короб\p{L}*|ящ\p{L}*)$/u, 'кор.'],
  [/^(меш|мешок|мешк\p{L}*)$/u, 'меш.'], [/^(ед|единиц\p{L}*)$/u, 'ед.'],
];

export function parseUnitCell(v: Cell): string | null {
  if (v === null || v === '') return null;
  const s = plain(String(v)).replace(/\.$/, '').replace(/\./g, '');
  if ((INPUT_UNITS as readonly string[]).includes(`${s}.`)) return `${s}.`;
  for (const [re, unit] of UNIT_WORDS) if (re.test(s)) return unit;
  return null;
}

type Direction = CashOperation['direction'];
export function parseDirectionCell(v: Cell): Direction | null {
  if (v === null || v === '') return null;
  const s = plain(String(v));
  if (/(перевод|перемещ|внутрен|между сч|инкасс)/.test(s)) return 'transfer';
  if (/^(in|\+|прих|поступ|доход|получ|оплата от|кредит)/.test(s)) return 'in';
  if (/^(out|-|расх|выпла|оплата|списан|платеж|дебет)/.test(s)) return 'out';
  return null;
}

/** Moving money between one's own accounts and cash desks: not income, not expense. */
const INTERNAL = /(перевод (денег )?с одного сч|между (своими )?сч|взнос наличн|получение наличн|снятие наличн|инкассац|внутреннее перемещ)/;

const yes = (v: Cell) => v === true || (v !== null && /^(да|yes|1|true|x|х|\+|v)$/i.test(String(v).trim()));

// ---------- header ----------

function headerScore(text: string, synonyms: string[]): number {
  const h = plain(text).replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!h) return 0;
  let best = 0;
  for (const syn of synonyms) {
    if (h === syn) best = Math.max(best, 3);
    else if (h.startsWith(`${syn} `)) best = Math.max(best, 2);
    else if (` ${h} `.includes(` ${syn} `)) best = Math.max(best, 1);
  }
  return best;
}

/** Each field → the column with the best-matching header; a column serves one field. */
export function guessMapping(dept: ImportDept, header: Cell[]): Mapping {
  const pairs: Array<{ key: FieldKey; col: number; score: number }> = [];
  for (const f of FIELDS[dept]) {
    header.forEach((cell, col) => {
      if (typeof cell !== 'string') return;
      const score = headerScore(cell, f.synonyms);
      if (score) pairs.push({ key: f.key, col, score });
    });
  }
  pairs.sort((a, b) => b.score - a.score || a.col - b.col);
  const mapping: Mapping = {};
  const used = new Set<number>();
  for (const p of pairs) {
    if (mapping[p.key] !== undefined || used.has(p.col)) continue;
    mapping[p.key] = p.col;
    used.add(p.col);
  }
  // Separate «Приход» and «Расход» columns make a single «Сумма» column unnecessary (it is often a running total).
  if (dept === 'finance' && mapping.inflow !== undefined && mapping.outflow !== undefined) delete mapping.amount;
  return mapping;
}

const mappingScore = (dept: ImportDept, m: Mapping) => FIELDS[dept].reduce((s, f) => s + (m[f.key] !== undefined ? (f.required ? 3 : 1) : 0), 0);

export interface TableGuess { sheet: number; headerRow: number; mapping: Mapping; columns: string[] }

/** The sheet and row that look most like a header of this department's table (first 20 rows). */
export function findTable(dept: ImportDept, sheets: Array<{ name: string; hidden: boolean; rows: Cell[][] }>): TableGuess | null {
  let best: (TableGuess & { score: number }) | null = null;
  sheets.forEach((sheet, s) => {
    if (sheet.hidden) return;
    sheet.rows.slice(0, 20).forEach((row, r) => {
      const mapping = guessMapping(dept, row);
      const score = mappingScore(dept, mapping);
      if (mapping.date === undefined || score < 4) return;
      if (!best || score > best.score) {
        best = { sheet: s, headerRow: r, mapping, score, columns: row.map((c, i) => (c === null || c === '' ? `Колонка ${i + 1}` : String(c))) };
      }
    });
  });
  // Assigned inside the callback, which TypeScript does not follow.
  const found = best as (TableGuess & { score: number }) | null;
  if (!found) return null;
  return { sheet: found.sheet, headerRow: found.headerRow, mapping: found.mapping, columns: found.columns };
}

// ---------- rows ----------

export interface Directories {
  items: Item[];
  parties: Counterparty[];
  articles: Article[];
  /** Earlier choices of the person: a name as written → the id it means. */
  itemAliases?: Record<string, string>;
  articleAliases?: Record<string, string>;
}

export interface RowIssue { row: number; message: string; skipped: boolean }

export interface ImportAnalysis {
  dept: ImportDept;
  /** Report data by date, ready to save as drafts. */
  days: Array<{ date: string; rows: number; totalTiyn: number; data: SalesData | FinanceData }>;
  issues: RowIssue[];
  /** Names that did not match the catalog / the list of articles: the person picks the right one. */
  unknownItems: Array<{ name: string; rows: number[] }>;
  unknownArticles: Array<{ kind: Article['kind']; name: string; rows: number[] }>;
  rowsRead: number;
  rowsTaken: number;
}

/** Keys under which a person's choice for an unknown name is remembered; '' as the value means «skip». */
export function aliasKey(s: string): string { return nameTokens(s).sort().join(' '); }
export function articleAliasKey(kind: Article['kind'], name: string): string { return `${kind}:${plain(name)}`; }

export function matchItem(name: string, items: Item[], aliases: Record<string, string> = {}): Item | null {
  const active = items.filter(i => i.kind === 'finished' && i.status === 'active');
  const key = aliasKey(name);
  const aliased = aliases[key] && active.find(i => i.id === aliases[key]);
  if (aliased) return aliased;
  const tokens = nameTokens(name);
  if (!tokens.length) return null;
  const exact = active.filter(i => sameTokens(nameTokens(itemLabel(i)), tokens) || (!i.variant && sameTokens(nameTokens(i.name), tokens)));
  if (exact.length === 1) return exact[0];
  // «Жайма 300 г» without the brand: the only product that has all these words.
  const contains = active.filter(i => { const all = nameTokens(itemLabel(i)); return tokens.every(t => all.includes(t)); });
  return contains.length === 1 ? contains[0] : null;
}

export function matchArticle(name: string, direction: Direction, articles: Article[], aliases: Record<string, string> = {}): Article | null {
  if (direction === 'transfer') return null;
  const kind = direction === 'in' ? 'income' : 'expense';
  const fits = articles.filter(a => a.status === 'active' && a.kind === kind);
  const aliased = aliases[articleAliasKey(kind, name)];
  if (aliased) return fits.find(a => a.id === aliased) ?? null;
  const p = plain(name);
  return fits.find(a => plain(a.name) === p) ?? null;
}

const MAX_LINES_PER_DAY = 100;

/**
 * Reads the rows under the header. `today` caps the dates (no future reports); `newId` makes line ids.
 * Row numbers in issues are as Excel shows them (1-based).
 */
export function analyzeRows(
  dept: ImportDept, rows: Cell[][], headerRow: number, mapping: Mapping, dirs: Directories, today: string, newId: () => string,
): ImportAnalysis {
  const issues: RowIssue[] = [];
  const unknownItems = new Map<string, number[]>();
  const unknownArticles = new Map<string, number[]>();
  const byDate = new Map<string, { rows: number; totalTiyn: number; lines: SalesData['lines']; ops: CashOperation[] }>();
  const parties = new Map(dirs.parties.map(p => [partyKey(p.name), p.name]));
  const get = (row: Cell[], key: FieldKey): Cell => (mapping[key] === undefined ? null : row[mapping[key]!] ?? null);
  const text = (v: Cell) => (v === null ? '' : String(v).trim());
  let rowsRead = 0;
  let rowsTaken = 0;

  rows.slice(headerRow + 1).forEach((row, i) => {
    const n = headerRow + i + 2;
    if (!row.some(v => v !== null && String(v).trim() !== '')) return;
    rowsRead++;
    const rawDate = get(row, 'date');
    const date = parseDateCell(rawDate);
    if (!date) {
      // Totals and section titles («Итого», «Поступления») have no date: not an error.
      if (row.some(v => typeof v === 'string' && /^(итого|всего|итог|поступлени|выбыти|остаток|сальдо)/i.test(v.trim()))) { rowsRead--; return; }
      issues.push({ row: n, skipped: true, message: rawDate === null ? 'нет даты' : `непонятная дата «${text(rawDate)}» — напишите, например, 05.06.2026` });
      return;
    }
    if (date > today) { issues.push({ row: n, skipped: true, message: `дата ${date.split('-').reverse().join('.')} ещё не наступила` }); return; }
    if (date < MIN_DATE) { issues.push({ row: n, skipped: true, message: 'слишком ранняя дата' }); return; }
    const day = byDate.get(date) ?? { rows: 0, totalTiyn: 0, lines: [], ops: [] };

    if (dept === 'sales') {
      const name = text(get(row, 'item'));
      if (!name) { issues.push({ row: n, skipped: true, message: 'не указан товар' }); return; }
      if (dirs.itemAliases?.[aliasKey(name)] === '') { issues.push({ row: n, skipped: true, message: `товар «${name}» пропущен по вашему выбору` }); return; }
      const item = matchItem(name, dirs.items, dirs.itemAliases);
      if (!item) { unknownItems.set(name, [...(unknownItems.get(name) ?? []), n]); return; }
      const rawUnit = get(row, 'unit');
      const unit = rawUnit === null || rawUnit === '' ? 'шт.' : parseUnitCell(rawUnit);
      if (!unit) { issues.push({ row: n, skipped: true, message: `непонятная единица «${text(rawUnit)}» — шт., кор., уп., меш. или ед.` }); return; }
      if (!item.units.some(u => u.unit === unit)) {
        issues.push({ row: n, skipped: true, message: `у товара «${itemLabel(item)}» нет единицы «${unit}» — добавьте её в «Номенклатуре» (сколько штук в ${unit}) или укажите в штуках` });
        return;
      }
      const qty = parseCountCell(get(row, 'qty'));
      if (qty === null) { issues.push({ row: n, skipped: true, message: `количество «${text(get(row, 'qty'))}» — нужно целое число больше нуля` }); return; }
      const amount = parseMoneyCell(get(row, 'amount'));
      if (amount === null || amount <= 0) { issues.push({ row: n, skipped: true, message: `сумма «${text(get(row, 'amount'))}» — нужна сумма больше нуля` }); return; }
      const rawCustomer = text(get(row, 'customer'));
      const customer = rawCustomer ? (parties.get(partyKey(rawCustomer)) ?? rawCustomer).slice(0, 200) : null;
      day.lines.push({ id: newId(), itemId: item.id, unit, qty, amountTiyn: amount, customer });
      day.totalTiyn += amount;
    } else {
      let direction = parseDirectionCell(get(row, 'type'));
      let amount: number | null = null;
      const inflow = parseMoneyCell(get(row, 'inflow'));
      const outflow = parseMoneyCell(get(row, 'outflow'));
      if (mapping.amount !== undefined) amount = parseMoneyCell(get(row, 'amount'));
      if ((amount === null || amount === 0) && inflow) { amount = inflow; direction ??= 'in'; }
      if ((amount === null || amount === 0) && outflow) { amount = outflow; direction ??= 'out'; }
      if (amount === null || amount === 0) {
        issues.push({ row: n, skipped: true, message: 'нет суммы' });
        return;
      }
      if (amount < 0) { direction ??= 'out'; amount = -amount; }
      const purposeText = text(get(row, 'purpose'));
      const articleText = text(get(row, 'article'));
      if (INTERNAL.test(plain(`${purposeText} ${articleText}`))) direction = 'transfer';
      if (!direction) {
        issues.push({ row: n, skipped: true, message: 'не понятно, поступление это или выплата — заполните колонку «Тип»' });
        return;
      }
      let counterparty = text(get(row, 'counterparty')) || null;
      if (counterparty) counterparty = (parties.get(partyKey(counterparty)) ?? counterparty).slice(0, 200);
      let articleId: string | null = null;
      if (articleText && direction !== 'transfer') {
        const kind = direction === 'in' ? 'income' : 'expense';
        const article = matchArticle(articleText, direction, dirs.articles, dirs.articleAliases);
        if (article) articleId = article.id;
        // '' — the person chose «без статьи»: the accountant classifies it later.
        else if (dirs.articleAliases?.[articleAliasKey(kind, articleText)] !== '') {
          const key = `${kind}:${articleText}`;
          unknownArticles.set(key, [...(unknownArticles.get(key) ?? []), n]);
        }
      }
      let purpose = purposeText || articleText || counterparty || '';
      if (!purpose) { purpose = direction === 'in' ? 'Поступление' : direction === 'out' ? 'Выплата' : 'Перевод'; issues.push({ row: n, skipped: false, message: 'назначение не указано — записано «' + purpose + '»' }); }
      if (direction === 'in' && !counterparty) {
        counterparty = 'Не указан';
        issues.push({ row: n, skipped: false, message: 'плательщик не указан — записано «Не указан»' });
      }
      day.ops.push({
        id: newId(), direction, amountTiyn: amount, purpose: purpose.slice(0, 200), counterparty,
        isOpex: direction === 'out' && yes(get(row, 'opex')), articleId,
      });
      day.totalTiyn += direction === 'out' ? -amount : direction === 'in' ? amount : 0;
    }
    day.rows++;
    rowsTaken++;
    byDate.set(date, day);
  });

  const days: ImportAnalysis['days'] = [];
  for (const [date, d] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const count = dept === 'sales' ? d.lines.length : d.ops.length;
    if (count > MAX_LINES_PER_DAY) {
      issues.push({ row: 0, skipped: true, message: `${date.split('-').reverse().join('.')}: ${count} строк — в одном отчёте не больше ${MAX_LINES_PER_DAY}. Объедините одинаковые строки.` });
      rowsTaken -= d.rows;
      continue;
    }
    days.push({
      date, rows: d.rows, totalTiyn: d.totalTiyn,
      data: dept === 'sales' ? { noActivity: false, note: 'Загружено из Excel', lines: d.lines } : { noActivity: false, note: 'Загружено из Excel', operations: d.ops },
    });
  }
  return {
    dept, days, issues: issues.sort((a, b) => a.row - b.row), rowsRead, rowsTaken,
    unknownItems: [...unknownItems].map(([name, rowsOf]) => ({ name, rows: rowsOf })),
    unknownArticles: [...unknownArticles].map(([key, rowsOf]) => {
      const [kind, ...rest] = key.split(':');
      return { kind: kind as Article['kind'], name: rest.join(':'), rows: rowsOf };
    }),
  };
}
