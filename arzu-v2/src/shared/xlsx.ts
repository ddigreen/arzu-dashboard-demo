// A small reader and writer for Excel files (.xlsx) and CSV, enough for report templates:
// an .xlsx file is a zip of XML parts. Writing makes a template with lists to pick from (data
// validation), a date column and a hidden sheet of lists; reading returns the cell values of every
// sheet. No formulas, no formatting beyond that.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export type Cell = string | number | boolean | null;
export interface SheetData { name: string; hidden: boolean; rows: Cell[][] }

// ---------- dates ----------

const DAY_MS = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** "2026-06-05" → Excel's day number (the way dates are stored in a cell). */
export function isoToSerial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EXCEL_EPOCH) / DAY_MS);
}

export function serialToIso(serial: number): string {
  return new Date(EXCEL_EPOCH + Math.floor(serial) * DAY_MS).toISOString().slice(0, 10);
}

// ---------- writing ----------

export interface ColumnSpec {
  header: string;
  width: number;
  kind?: 'text' | 'date' | 'whole' | 'money';
  /** A defined name of a list on the lists sheet (see `lists`). */
  list?: string;
  /** stop — only values from the list; warning — warns but allows; information — just suggests. */
  listStyle?: 'stop' | 'warning' | 'information';
  /** Shown when the cell is selected. */
  prompt?: string;
}

export interface SheetSpec {
  name: string;
  columns?: ColumnSpec[];
  /** Rows under the header; a date column takes ISO dates ("2026-06-05"). */
  rows?: Cell[][];
  /** Plain lines of text (an instructions sheet), one per row, no header. */
  text?: string[];
  /** Rows (after the header) that get the lists and checks. */
  inputRows?: number;
}

export interface ListSpec { name: string; title: string; values: string[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // Characters XML 1.0 does not allow.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

export function colName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// Style indexes in styles.xml below.
const ST = { header: 1, date: 2, money: 3, wrap: 4, title: 5 } as const;

function cellXml(ref: string, value: Cell, style = 0): string {
  const s = style ? ` s="${style}"` : '';
  if (value === null || value === '') return style ? `<c r="${ref}"${s}/>` : '';
  if (typeof value === 'number') return `<c r="${ref}"${s}><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

const styleOf = (c?: ColumnSpec) => (c?.kind === 'date' ? ST.date : c?.kind === 'money' ? ST.money : 0);

function sheetXml(spec: SheetSpec): string {
  const rows: string[] = [];
  let validations: string[] = [];
  let cols = '';
  let pane = '';
  if (spec.text) {
    spec.text.forEach((line, i) => rows.push(`<row r="${i + 1}">${cellXml(`A${i + 1}`, line, i === 0 ? ST.title : ST.wrap)}</row>`));
    cols = '<cols><col min="1" max="1" width="110" customWidth="1"/></cols>';
  } else if (spec.columns) {
    const columns = spec.columns;
    cols = `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"${styleOf(c) ? ` style="${styleOf(c)}"` : ''}/>`).join('')}</cols>`;
    pane = '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>';
    rows.push(`<row r="1">${columns.map((c, i) => cellXml(`${colName(i)}1`, c.header, ST.header)).join('')}</row>`);
    (spec.rows ?? []).forEach((row, r) => {
      const n = r + 2;
      rows.push(`<row r="${n}">${row.map((v, i) => {
        const c = columns[i];
        const value = c?.kind === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? isoToSerial(v) : v;
        return cellXml(`${colName(i)}${n}`, value, styleOf(c));
      }).join('')}</row>`);
    });
    const last = (spec.inputRows ?? 1000) + 1;
    // A sheet without input rows (an example, the lists) gets no checks: a range like A2:A1 breaks the file.
    validations = last < 2 ? [] : columns.flatMap((c, i) => {
      const range = `${colName(i)}2:${colName(i)}${last}`;
      const prompt = c.prompt ? ` showInputMessage="1" promptTitle="${esc(c.header).slice(0, 32)}" prompt="${esc(c.prompt).slice(0, 255)}"` : '';
      if (c.list) {
        const style = c.listStyle ?? 'stop';
        return [`<dataValidation type="list" errorStyle="${style}" allowBlank="1" showErrorMessage="${style === 'information' ? 0 : 1}"${prompt} errorTitle="Нет в списке" error="Выберите значение из списка." sqref="${range}"><formula1>${c.list}</formula1></dataValidation>`];
      }
      if (c.kind === 'date') {
        return [`<dataValidation type="date" operator="between" allowBlank="1" showErrorMessage="1"${prompt} errorTitle="Дата" error="Введите дату, например 05.06.2026." sqref="${range}"><formula1>${isoToSerial('2000-01-01')}</formula1><formula2>${isoToSerial('2099-12-31')}</formula2></dataValidation>`];
      }
      if (c.kind === 'whole') {
        return [`<dataValidation type="whole" operator="greaterThan" allowBlank="1" showErrorMessage="1"${prompt} errorTitle="Количество" error="Целое число больше нуля." sqref="${range}"><formula1>0</formula1></dataValidation>`];
      }
      if (c.kind === 'money') {
        return [`<dataValidation type="decimal" operator="greaterThan" allowBlank="1" showErrorMessage="1"${prompt} errorTitle="Сумма" error="Сумма больше нуля, например 125000 или 125000,50." sqref="${range}"><formula1>0</formula1></dataValidation>`];
      }
      return prompt ? [`<dataValidation allowBlank="1"${prompt} sqref="${range}"/>`] : [];
    });
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + cols
    + `<sheetData>${rows.join('')}</sheetData>`
    + (validations.length ? `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>` : '')
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + '</worksheet>';
}

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts>'
  + '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><sz val="13"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FF2F5FE0"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="6">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '</cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>';

/** A workbook: the given sheets, then a hidden «Списки» sheet holding the lists by name. */
export function buildXlsx(sheets: SheetSpec[], lists: ListSpec[] = []): Uint8Array {
  const all: Array<SheetSpec & { hidden?: boolean }> = [...sheets];
  const defined: string[] = [];
  if (lists.length) {
    const longest = Math.max(...lists.map(l => l.values.length));
    const rows: Cell[][] = Array.from({ length: longest }, (_, r) => lists.map(l => l.values[r] ?? null));
    all.push({ name: 'Списки', columns: lists.map(l => ({ header: l.title, width: 40 })), rows, inputRows: 0, hidden: true });
    lists.forEach((l, i) => {
      const col = colName(i);
      // A list needs at least one cell even when empty.
      defined.push(`<definedName name="${l.name}">'Списки'!$${col}$2:$${col}$${Math.max(2, l.values.length + 1)}</definedName>`);
    });
  }
  const files: Record<string, Uint8Array> = {};
  files['[Content_Types].xml'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + all.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + '</Types>');
  files['_rels/.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  files['xl/workbook.xml'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'
    + all.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')
    + '</sheets>'
    + (defined.length ? `<definedNames>${defined.join('')}</definedNames>` : '')
    + '</workbook>');
  files['xl/_rels/workbook.xml.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + all.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${all.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + '</Relationships>');
  files['xl/styles.xml'] = strToU8(STYLES);
  all.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s)); });
  return zipSync(files, { level: 6 });
}

// ---------- reading ----------

const unesc = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unesc(m[1]) : null;
};

/** Text of every <t> inside a piece of XML (a shared string may be split into formatted runs). */
const textOf = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => unesc(m[1])).join('');

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Which cell styles show a date: built-in date formats and custom ones with d/m/y outside quotes. */
function dateStyles(stylesXml: string | null): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    custom.set(id, attr(m[0], 'formatCode') ?? '');
  }
  const xfs = stylesXml.match(/<(?:\w+:)?cellXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? '';
  [...xfs.matchAll(/<(?:\w+:)?xf\s[^>]*?\/?>/g)].forEach((m, i) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && /[dy]/i.test(code) && !/^[#0.,\s%]*$/.test(code))) out.add(i);
  });
  return out;
}

function readSheetXml(xml: string, shared: string[], dates: Set<number>): Cell[][] {
  const rows: Cell[][] = [];
  for (const rowMatch of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const r = Number(attr(rowMatch[0].slice(0, rowMatch[0].indexOf('>') + 1), 'r') ?? rows.length + 1) - 1;
    const row: Cell[] = [];
    let next = 0;
    for (const c of rowMatch[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const open = `<c${c[1]}>`;
      const ref = attr(open, 'r');
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const type = attr(open, 't');
      const style = Number(attr(open, 's') ?? 0);
      const inner = c[2] ?? '';
      const v = inner.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let value: Cell = null;
      if (type === 's') value = v !== undefined ? shared[Number(v)] ?? null : null;
      else if (type === 'inlineStr') value = textOf(inner);
      else if (type === 'str') value = v !== undefined ? unesc(v) : null;
      else if (type === 'b') value = v === '1';
      else if (type === 'e') value = null;
      else if (v !== undefined && v !== '') {
        const num = Number(v);
        value = Number.isFinite(num) ? (dates.has(style) && num > 0 && num < 2_958_466 ? serialToIso(num) : num) : unesc(v);
      }
      row[i] = value;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[r] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

const resolvePath = (target: string) => (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);

export function readXlsx(bytes: Uint8Array): SheetData[] {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error('Файл не открылся. Сохраните его в Excel как «Книга Excel (.xlsx)» и загрузите снова.'); }
  const text = (path: string) => (files[path] ? strFromU8(files[path]) : null);
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('Это не таблица Excel (.xlsx).');
  const rels = new Map<string, string>();
  for (const m of (text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) rels.set(id, resolvePath(target));
  }
  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m => textOf(m[1]));
  const dates = dateStyles(text('xl/styles.xml'));
  const sheets: SheetData[] = [];
  for (const m of workbook.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    const id = attr(m[0], 'r:id') ?? [...m[0].matchAll(/\s\w+:id="([^"]*)"/g)][0]?.[1] ?? null;
    const path = id ? rels.get(id) : null;
    const xml = path ? text(path) : null;
    if (!xml) continue;
    sheets.push({ name: attr(m[0], 'name') ?? '', hidden: (attr(m[0], 'state') ?? 'visible') !== 'visible', rows: readSheetXml(xml, shared, dates) });
  }
  return sheets;
}

/** CSV as saved by Excel: «;» or «,» or tab between values, quotes around values with separators. */
export function readCsv(text: string): SheetData[] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const counts = [';', ',', '\t'].map(d => [d, firstLine.split(d).length] as const);
  const sep = counts.sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return [{ name: 'CSV', hidden: false, rows: rows.map(r => r.map(v => (v.trim() === '' ? null : v.trim()))) }];
}

/** CSV saved by Excel on Windows is often in the Cyrillic Windows code page, not UTF-8. */
export function decodeText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes); } catch { return new TextDecoder('windows-1251').decode(bytes); }
}

/** An Excel or CSV file → its sheets. Old .xls files (Excel 97–2003, 1С) need to be saved as .xlsx first. */
export function readSpreadsheet(name: string, bytes: Uint8Array): SheetData[] {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isZip) return readXlsx(bytes);
  if (isOle || /\.xls$/i.test(name)) {
    throw new Error('Это файл старого формата .xls (Excel 97–2003 или 1С). Откройте его в Excel и сохраните как «Книга Excel (.xlsx)» — затем загрузите.');
  }
  return readCsv(decodeText(bytes));
}
