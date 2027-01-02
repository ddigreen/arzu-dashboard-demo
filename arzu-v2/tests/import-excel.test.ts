import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  aliasKey, analyzeRows, findTable, guessMapping, matchItem, nameTokens, parseDateCell, parseDirectionCell, parseMoneyCell,
  parseUnitCell, partyKey,
} from '../src/shared/importRows';
import type { Article, Counterparty, FinanceData, Item, SalesData } from '../src/shared/types';
import { buildXlsx, isoToSerial, readCsv, readSpreadsheet, readXlsx, serialToIso } from '../src/shared/xlsx';

const item = (id: string, name: string, variant: string | null, units: Array<[string, number]> = [['шт.', 1]]): Item => ({
  id, kind: 'finished', name, variant, sku: null, mgPerPiece: 300_000, minStockG: null, status: 'active', version: 1,
  units: units.map(([unit, piecesPerUnit]) => ({ unit, piecesPerUnit })), photo: null,
});
const items: Item[] = [
  item('zh300', 'Arzu Жайма', '300 г', [['шт.', 1], ['кор.', 20]]),
  item('zh3kg', 'Arzu Жайма Опт', '3 кг'),
  item('classic', 'Arzu Classic', '900 г'),
  item('astau', 'Астау', '980 г'),
  item('horns6', 'Арзу Рожки №6', '400 г'),
  item('flour50', 'Арзу Мука Высший Сорт', '50 кг'),
];
const parties: Counterparty[] = [
  { id: 'p1', name: 'Magnum', bin: null, kind: 'customer', openingDebtTiyn: 0, openingDate: null, status: 'active', version: 1 },
  { id: 'p2', name: 'Артемида Тараз', bin: null, kind: 'customer', openingDebtTiyn: 0, openingDate: null, status: 'active', version: 1 },
];
const articles: Article[] = [
  { id: 'a1', name: 'Оплата от покупателей', kind: 'income', status: 'active', position: 1, version: 1 },
  { id: 'a2', name: 'Зарплата', kind: 'expense', status: 'active', position: 1, version: 1 },
  { id: 'a3', name: 'Сырьё и материалы', kind: 'expense', status: 'active', position: 2, version: 1 },
];
let seq = 0;
const newId = () => `l${++seq}`;

describe('reading values as people write them', () => {
  it('dates: Excel day numbers, 05.06.2026, 5/6/26, ISO; nonsense is not a date', () => {
    expect(serialToIso(isoToSerial('2026-06-05'))).toBe('2026-06-05');
    expect(parseDateCell(isoToSerial('2020-06-30'))).toBe('2020-06-30');
    expect(parseDateCell('05.06.2026')).toBe('2026-06-05');
    expect(parseDateCell('5/6/26')).toBe('2026-06-05');
    expect(parseDateCell('2026-06-05')).toBe('2026-06-05');
    expect(parseDateCell('05.06.2026 0:00:00')).toBe('2026-06-05');
    expect(parseDateCell('31.02.2026')).toBeNull();
    expect(parseDateCell('Итого')).toBeNull();
    expect(parseDateCell(12)).toBeNull();
  });

  it('sums with spaces, commas, dots, currency signs and minus', () => {
    expect(parseMoneyCell('1 234 567,50 ₸')).toBe(123_456_750);
    expect(parseMoneyCell('1.234.567,50')).toBe(123_456_750);
    expect(parseMoneyCell('1,234,567.50')).toBe(123_456_750);
    expect(parseMoneyCell('125000 тг')).toBe(12_500_000);
    expect(parseMoneyCell(125000.5)).toBe(12_500_050);
    expect(parseMoneyCell('-45 000')).toBe(-4_500_000);
    expect(parseMoneyCell('(45 000)')).toBe(-4_500_000);
    expect(parseMoneyCell('сорок')).toBeNull();
  });

  it('units, directions of money and company names', () => {
    expect(parseUnitCell('кор')).toBe('кор.');
    expect(parseUnitCell('Коробка')).toBe('кор.');
    expect(parseUnitCell('штук')).toBe('шт.');
    expect(parseUnitCell('пачка')).toBe('уп.');
    expect(parseUnitCell('литр')).toBeNull();
    expect(parseDirectionCell('Поступление')).toBe('in');
    expect(parseDirectionCell('Оплата от покупателя')).toBe('in');
    expect(parseDirectionCell('выплата')).toBe('out');
    expect(parseDirectionCell('Перевод между счетами')).toBe('transfer');
    expect(partyKey('ТОО «Артемида Тараз»')).toBe(partyKey('Артемида Тараз'));
  });

  it('matches products by meaning: Latin = Cyrillic, grams = kilograms, brand may be omitted', () => {
    expect(nameTokens('Arzu Жайма 0,3 кг')).toEqual(nameTokens('Арзу Жайма · 300 г'));
    expect(matchItem('Arzu Жайма · 300 г', items)?.id).toBe('zh300');
    expect(matchItem('арзу жайма 300гр', items)?.id).toBe('zh300');
    expect(matchItem('Жайма 300 г', items)?.id).toBe('zh300');
    expect(matchItem('Жайма Опт 3кг', items)?.id).toBe('zh3kg');
    expect(matchItem('Рожки №6 400г', items)?.id).toBe('horns6');
    expect(matchItem('Классик 900 г', items)?.id).toBe('classic');
    expect(matchItem('Жайма', items)).toBeNull(); // two products: ask the person
    expect(matchItem('Жайма', items, { [aliasKey('Жайма')]: 'zh3kg' })?.id).toBe('zh3kg');
  });
});

describe('Excel files', () => {
  it('a template keeps its lists, date column and checks, and reads back', () => {
    const bytes = buildXlsx([{
      name: 'Продажи',
      columns: [
        { header: 'Дата', width: 12, kind: 'date' }, { header: 'Товар', width: 40, list: 'list_items', listStyle: 'warning' },
        { header: 'Единица', width: 10, list: 'list_units' }, { header: 'Количество', width: 12, kind: 'whole' },
        { header: 'Сумма, ₸', width: 14, kind: 'money' }, { header: 'Покупатель', width: 30, list: 'list_customers', listStyle: 'information' },
      ],
      rows: [['2026-06-05', 'Arzu Жайма · 300 г', 'кор.', 10, 125000.5, 'Magnum & Co <опт>']],
    }, { name: 'Как заполнять', text: ['Заголовок', 'Строка'] }], [
      { name: 'list_items', title: 'Товары', values: ['Arzu Жайма · 300 г', 'Астау · 980 г'] },
      { name: 'list_units', title: 'Единицы', values: ['шт.', 'кор.'] },
      { name: 'list_customers', title: 'Покупатели', values: [] },
    ]);
    const files = unzipSync(bytes);
    const workbook = strFromU8(files['xl/workbook.xml']);
    expect(workbook).toContain('state="hidden"');
    expect(workbook).toContain(`<definedName name="list_items">'Списки'!$A$2:$A$3</definedName>`);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<formula1>list_items</formula1>');
    expect(sheet).toContain('type="date"');
    expect(sheet).toContain('type="whole"');
    // No checks on sheets without input rows (an inverted range like A2:A1 makes Excel repair the file).
    const lists = strFromU8(files['xl/worksheets/sheet3.xml']);
    expect(lists).not.toContain('dataValidation');
    for (const m of sheet.matchAll(/sqref="[A-Z]+(\d+):[A-Z]+(\d+)"/g)) expect(Number(m[2])).toBeGreaterThan(Number(m[1]));

    const sheets = readXlsx(bytes);
    expect(sheets.map(s => [s.name, s.hidden])).toEqual([['Продажи', false], ['Как заполнять', false], ['Списки', true]]);
    expect(sheets[0].rows[1]).toEqual(['2026-06-05', 'Arzu Жайма · 300 г', 'кор.', 10, 125000.5, 'Magnum & Co <опт>']);
    expect(sheets[2].rows[2]).toEqual(['Астау · 980 г', 'кор.']); // empty cells are not written
  });

  it('CSV from Excel: semicolons, quotes, Windows Cyrillic', () => {
    const [sheet] = readCsv('Дата;Товар;Сумма\r\n05.06.2026;"Жайма; 300 г";"1 200,50"\r\n');
    expect(sheet.rows).toEqual([['Дата', 'Товар', 'Сумма'], ['05.06.2026', 'Жайма; 300 г', '1 200,50']]);
    const cp1251 = new Uint8Array([0xc4, 0xe0, 0xf2, 0xe0, 0x3b, 0x31]); // «Дата;1» in windows-1251
    expect(readSpreadsheet('a.csv', cp1251)[0].rows[0]).toEqual(['Дата', '1']);
    expect(() => readSpreadsheet('june.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toThrow(/\.xlsx/);
  });
});

describe('a table becomes daily reports', () => {
  it('sales: finds the header under a title, splits by day, reports what it could not take', () => {
    const rows = [
      ['Продажи за июнь', null, null, null, null, null],
      [null],
      ['Дата', 'Наименование товара', 'Ед.', 'Кол-во', 'Сумма, тг', 'Клиент'],
      ['01.06.2026', 'Arzu Жайма 300 гр', 'кор', 10, '250 000', 'ТОО «Артемида Тараз»'],
      ['01.06.2026', 'Астау 980г', null, '40', 52000, null],
      [isoToSerial('2026-06-02'), 'Жайма 300 г', 'шт', 5, '6 250,00', 'magnum'],
      ['02.06.2026', 'Жайма', 'шт', 5, 100, null], // unknown: «Жайма» alone is two products
      ['03.06.2026', 'Arzu Classic 900 г', 'кор', 2, 1000, null], // Classic has no boxes
      ['04.06.2026', 'Астау 980 г', 'шт', 0, 1000, null],
      ['31.12.2099', 'Астау 980 г', 'шт', 1, 1000, null],
      ['Итого', null, null, 60, 308_250, null],
    ];
    const table = findTable('sales', [{ name: 'Лист1', hidden: false, rows }]);
    expect(table).toMatchObject({ sheet: 0, headerRow: 2, mapping: { date: 0, item: 1, unit: 2, qty: 3, amount: 4, customer: 5 } });
    const a = analyzeRows('sales', rows, table!.headerRow, table!.mapping, { items, parties, articles }, '2026-12-09', newId);
    expect(a.days.map(d => [d.date, d.rows, d.totalTiyn])).toEqual([['2026-06-01', 2, 30_200_000], ['2026-06-02', 1, 625_000]]);
    const first = a.days[0].data as SalesData;
    expect(first.lines[0]).toMatchObject({ itemId: 'zh300', unit: 'кор.', qty: 10, amountTiyn: 25_000_000, customer: 'Артемида Тараз' });
    expect(first.lines[1]).toMatchObject({ itemId: 'astau', unit: 'шт.', qty: 40, customer: null });
    expect((a.days[1].data as SalesData).lines[0].customer).toBe('Magnum');
    expect(a.unknownItems).toEqual([{ name: 'Жайма', rows: [7] }]);
    expect(a.issues.map(i => i.row)).toEqual([8, 9, 10]);
    expect(a.issues[0].message).toContain('нет единицы «кор.»');
    expect(a.rowsRead).toBe(7); // the «Итого» row is not data
    expect(a.rowsTaken).toBe(3);

    // The person says «Жайма» here means Жайма Опт: next time it is taken.
    const again = analyzeRows('sales', rows, 2, table!.mapping, { items, parties, articles, itemAliases: { [aliasKey('Жайма')]: 'zh3kg' } }, '2026-12-09', newId);
    expect(again.unknownItems).toEqual([]);
    expect(again.days[1].rows).toBe(2);
  });

  it('finance: separate in/out columns, internal transfers, articles, opex', () => {
    const rows = [
      ['Дата операции', 'Плательщик / получатель', 'Назначение платежа', 'Статья ДДС', 'Приход', 'Расход', 'Опер. расход'],
      ['01.06.2026', 'ТОО Магнум', 'Оплата по счёту 15', 'Оплата от покупателей', '1 000 000', null, null],
      ['01.06.2026', 'Иванов', 'Зарплата за май', 'Зарплата', null, '300 000', 'да'],
      ['02.06.2026', null, 'Взнос наличных в банк', null, null, '200 000', null],
      ['02.06.2026', 'Поставщик муки', 'Мука', 'Мука и прочее', null, '400 000', null],
      ['03.06.2026', null, null, null, '50 000', null, null],
      ['03.06.2026', 'X', 'без суммы', null, null, null, null],
    ];
    const mapping = guessMapping('finance', rows[0]);
    expect(mapping).toEqual({ date: 0, counterparty: 1, purpose: 2, article: 3, inflow: 4, outflow: 5, opex: 6 });
    const a = analyzeRows('finance', rows, 0, mapping, { items, parties, articles }, '2026-12-09', newId);
    const [d1, d2, d3] = a.days.map(d => d.data as FinanceData);
    expect(d1.operations).toMatchObject([
      { direction: 'in', amountTiyn: 100_000_000, counterparty: 'ТОО Магнум', articleId: 'a1', isOpex: false },
      { direction: 'out', amountTiyn: 30_000_000, purpose: 'Зарплата за май', articleId: 'a2', isOpex: true },
    ]);
    expect(d2.operations.map(o => o.direction)).toEqual(['transfer', 'out']);
    expect(d3.operations[0]).toMatchObject({ direction: 'in', counterparty: 'Не указан', purpose: 'Поступление' });
    expect(a.unknownArticles).toEqual([{ kind: 'expense', name: 'Мука и прочее', rows: [5] }]);
    expect(a.issues.find(i => i.row === 7)).toMatchObject({ skipped: true, message: 'нет суммы' });
    expect(a.days[0].totalTiyn).toBe(70_000_000);
  });
});
