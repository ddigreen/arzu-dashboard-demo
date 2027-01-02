// Excel templates for the sales and finance reports. The lists inside (products, units, customers,
// articles) are taken from the site at the moment of download, so a picked value always matches.
import { INPUT_UNITS } from '../shared/numbers';
import type { ImportDept } from '../shared/importRows';
import type { Article, Counterparty, Item } from '../shared/types';
import { type ColumnSpec, buildXlsx } from '../shared/xlsx';
import { addDays } from '../shared/dates';

const label = (i: Item) => (i.variant ? `${i.name} · ${i.variant}` : i.name);

export const SALES_COLUMNS: ColumnSpec[] = [
  { header: 'Дата', width: 13, kind: 'date', prompt: 'День продажи, например 05.06.2026' },
  { header: 'Товар', width: 46, list: 'list_items', listStyle: 'warning', prompt: 'Выберите из списка — он из «Номенклатуры» сайта' },
  { header: 'Единица', width: 10, list: 'list_units', prompt: 'шт. — пачки; кор. — если в номенклатуре указано, сколько штук в коробке' },
  { header: 'Количество', width: 12, kind: 'whole', prompt: 'Целое число' },
  { header: 'Сумма, ₸', width: 15, kind: 'money', prompt: 'Сумма за всю строку, в тенге' },
  { header: 'Покупатель', width: 34, list: 'list_customers', listStyle: 'information', prompt: 'Из списка или новый' },
];

export const FINANCE_COLUMNS: ColumnSpec[] = [
  { header: 'Дата', width: 13, kind: 'date', prompt: 'День операции, например 05.06.2026' },
  { header: 'Тип', width: 14, list: 'list_types', prompt: 'Поступление, Выплата или Перевод (между своими счетами и кассой)' },
  { header: 'Сумма, ₸', width: 15, kind: 'money', prompt: 'В тенге' },
  { header: 'Назначение', width: 40, prompt: 'За что: «Оплата по счёту 15», «Зарплата за май»' },
  { header: 'Контрагент', width: 32, list: 'list_parties', listStyle: 'information', prompt: 'Кто заплатил или кому. Для поступлений обязательно' },
  { header: 'Статья', width: 30, list: 'list_articles', listStyle: 'warning', prompt: 'Необязательно — бухгалтер может указать позже' },
  { header: 'Операционный расход', width: 20, list: 'list_yesno', prompt: '«да» — текущие расходы: зарплата, аренда, коммунальные' },
];

function download(bytes: Uint8Array, name: string) {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const steps = (what: string) => [
  `Готовый файл загрузите на сайте: «Отчёт за день» → «${what}» → «Загрузить из Excel». Сайт покажет, что принято и что нет, разложит строки по дням и отправит отчёты на проверку руководителю.`,
  'Дни, отчёт за которые уже отправлен или подтверждён, сайт не меняет — он их пропустит и покажет это.',
  'Можно загружать и свои таблицы: сайт узнаёт колонки по заголовкам («Дата», «Сумма», «Кол-во»…). Старый формат .xls сначала сохраните как .xlsx.',
];

export function downloadTemplate(dept: ImportDept, dirs: { items: Item[]; parties: Counterparty[]; articles: Article[] }, today: string) {
  const { bytes, name } = templateFile(dept, dirs, today);
  download(bytes, name);
}

/** The template as file bytes: the lists filled from the site's catalog and directories. */
export function templateFile(dept: ImportDept, dirs: { items: Item[]; parties: Counterparty[]; articles: Article[] }, today: string): { bytes: Uint8Array; name: string } {
  const items = dirs.items.filter(i => i.kind === 'finished' && i.status === 'active');
  const parties = dirs.parties.filter(p => p.status === 'active');
  const d1 = addDays(today, -1);
  const d0 = today;
  if (dept === 'sales') {
    const customers = parties.filter(p => p.kind !== 'supplier').map(p => p.name);
    const boxed = items.find(i => i.units.some(u => u.unit === 'кор.'));
    const [a, b] = [boxed ?? items[0], items.find(i => i !== (boxed ?? items[0]))];
    const example = [
      a && [d1, label(a), boxed ? 'кор.' : 'шт.', boxed ? 10 : 200, boxed ? 250000 : 125000, customers[0] ?? 'Magnum'],
      b && [d1, label(b), 'шт.', 40, 52000, customers[1] ?? customers[0] ?? 'Артемида Тараз'],
      a && [d0, label(a), 'шт.', 120, 75000, null],
    ].filter(Boolean) as Array<Array<string | number | null>>;
    return { name: 'ARZU-шаблон-продажи.xlsx', bytes: buildXlsx([
      { name: 'Продажи', columns: SALES_COLUMNS, inputRows: 2000 },
      { name: 'Пример', columns: SALES_COLUMNS, rows: example, inputRows: 0 },
      { name: 'Как заполнять', text: [
        'Шаблон отчёта продаж ARZU',
        'Одна строка — одна продажа: дата, товар, единица, количество, сумма, покупатель. Заполняйте лист «Продажи»; лист «Пример» — образец.',
        'Товар и единицу выберите из списка в ячейке (стрелка справа от ячейки). Списки — из «Номенклатуры» сайта на день скачивания; появился новый товар — скачайте шаблон заново.',
        'Единица: «шт.» — пачки или мешки; «кор.» — коробки, если в номенклатуре указано, сколько штук в коробке.',
        'Дата — например 05.06.2026. В одном файле можно вести день, неделю или месяц: сайт сам разложит продажи по дням.',
        'Сумма — в тенге, за всю строку. Покупатель — из списка или новый: так сходятся долги покупателей.',
        ...steps('Продажи'),
      ] },
    ], [
      { name: 'list_items', title: 'Товары', values: items.map(label) },
      { name: 'list_units', title: 'Единицы', values: [...INPUT_UNITS] },
      { name: 'list_customers', title: 'Покупатели', values: customers },
    ]) };
  }
  const active = dirs.articles.filter(a => a.status === 'active');
  const income = active.find(a => a.kind === 'income')?.name ?? null;
  const salary = active.find(a => a.kind === 'expense' && /зарплат|оплат.*труд/i.test(a.name))?.name ?? active.find(a => a.kind === 'expense')?.name ?? null;
  return { name: 'ARZU-шаблон-финансы.xlsx', bytes: buildXlsx([
    { name: 'Финансы', columns: FINANCE_COLUMNS, inputRows: 3000 },
    { name: 'Пример', columns: FINANCE_COLUMNS, inputRows: 0, rows: [
      [d1, 'Поступление', 1000000, 'Оплата по счёту 15', parties[0]?.name ?? 'Magnum', income, null],
      [d1, 'Выплата', 300000, 'Зарплата за май', 'Сотрудники', salary, 'да'],
      [d0, 'Перевод', 200000, 'Взнос наличных в банк', null, null, null],
    ] },
    { name: 'Как заполнять', text: [
      'Шаблон отчёта финансов ARZU',
      'Одна строка — одна операция: дата, тип, сумма, назначение, контрагент, статья. Заполняйте лист «Финансы»; лист «Пример» — образец.',
      'Тип: «Поступление» — деньги пришли; «Выплата» — ушли; «Перевод» — между своими счетами и кассой (взнос наличных в банк, снятие): не доход и не расход.',
      'Контрагент — кто заплатил или кому заплатили. Для поступлений обязательно: по нему считаются долги покупателей.',
      'Статья — необязательно; бухгалтер может указать её позже в «Бухгалтерии». «Операционный расход» — «да» для текущих расходов.',
      'Дата — например 05.06.2026. В одном файле можно вести день, неделю или месяц.',
      ...steps('Финансы'),
    ] },
  ], [
    { name: 'list_types', title: 'Типы', values: ['Поступление', 'Выплата', 'Перевод'] },
    { name: 'list_parties', title: 'Контрагенты', values: parties.map(p => p.name) },
    { name: 'list_articles', title: 'Статьи', values: active.map(a => a.name) },
    { name: 'list_yesno', title: 'Да/нет', values: ['да', 'нет'] },
  ]) };
}
