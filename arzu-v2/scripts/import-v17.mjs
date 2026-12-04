// Turns ARZU v17 data into an SQL file for an EMPTY ARZU v2 database (after migrations, before any user).
//
//   node scripts/import-v17.mjs --from <v17 data> --out import-v17.sql
//   npx wrangler d1 execute DB --remote --file import-v17.sql
//
// <v17 data> can be:
//   * an SQL export of the v17 D1 database (wrangler d1 export … --output v17.sql) — keeps passwords;
//   * the v17 SQLite file itself — keeps passwords;
//   * the JSON the v17 site returns at /api/state when the director is logged in — everything except
//     passwords; then run scripts/create-admin.mjs and set the others' passwords in «Пользователи».
// Passwords keep working only if the v2 server knows the v17 secret: AUTH_PEPPER_V17.
// The output file holds password hashes and names: keep it private and delete it after the import.
import { readFileSync, writeFileSync } from 'node:fs';
import { convertV17, toSqlScript } from '../src/import/v17.ts';

const arg = name => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : null; };
const from = arg('from');
const out = arg('out') ?? 'import-v17.sql';
if (!from) {
  console.error('Укажите файл с данными v17: --from v17.sql | v17.sqlite | state.json');
  process.exit(1);
}

const almatyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

async function openSqlite(source) {
  process.removeAllListeners('warning'); // node:sqlite prints an "experimental" notice; it is not useful here
  const { DatabaseSync } = await import('node:sqlite');
  if (source.file) return new DatabaseSync(source.file, { readOnly: true });
  const db = new DatabaseSync(':memory:');
  db.exec(source.sql);
  return db;
}

function fromTables(db) {
  const tables = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map(r => r.name));
  for (const t of ['workspace', 'users', 'reports']) {
    if (!tables.has(t)) throw new Error(`В данных нет таблицы «${t}» — это не база ARZU v17.`);
  }
  const workspace = db.prepare(`SELECT settings_payload FROM workspace WHERE id = 'main'`).get();
  return {
    settings: workspace ? JSON.parse(workspace.settings_payload) : {},
    users: db.prepare('SELECT * FROM users ORDER BY rowid').all()
      .map(r => ({ ...JSON.parse(r.payload), login: r.login, salt: r.salt, hash: r.hash, iterations: r.iterations })),
    reports: db.prepare('SELECT payload FROM reports ORDER BY date, dept').all().map(r => JSON.parse(r.payload)),
    catalog: tables.has('catalog_items') ? db.prepare('SELECT payload FROM catalog_items ORDER BY rowid').all().map(r => JSON.parse(r.payload)) : [],
  };
}

async function readSnapshot(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000') return { kind: 'база SQLite', snapshot: fromTables(await openSqlite({ file: path })) };
  const textContent = bytes.toString('utf8').replace(/^﻿/, '');
  if (/^\s*[{[]/.test(textContent)) {
    const json = JSON.parse(textContent);
    const state = json.state && Array.isArray(json.state.reports) ? json.state : json;
    return { kind: 'JSON состояния', snapshot: state };
  }
  return { kind: 'SQL-выгрузка', snapshot: fromTables(await openSqlite({ sql: textContent })) };
}

const { kind, snapshot } = await readSnapshot(from);
const now = new Date().toISOString();
const today = arg('today') ?? almatyToday();
const { statements, summary, warnings } = convertV17(snapshot, { now, today });
const withHashes = snapshot.users.some(u => u.hash);
writeFileSync(out, toSqlScript(statements, [
  `ARZU v17 → v2, ${now}. Источник: ${kind}.`,
  'Только для пустой базы v2 после миграций. Содержит хеши паролей и имена — не публикуйте и удалите после переноса.',
]), { mode: 0o600 });

const statusLabel = { approved: 'подтверждено', submitted: 'на проверке', returned: 'возвращено', draft: 'черновики' };
console.log(`Готово: ${out} (${statements.length} команд). Источник: ${kind}.`);
console.log(`Пользователи: ${summary.users.total} (смогут войти со старым паролем: ${summary.users.canLogIn}, нужен пароль: ${summary.users.needPassword}).`);
console.log(`Номенклатура: ${summary.items}.`);
console.log('Отчёты: ' + Object.entries(summary.reports).map(([s, n]) => `${statusLabel[s] ?? s} ${n}`).join(', ') + '.');
console.log(`Строки: производство ${summary.lines.production}, склад ${summary.lines.warehouse}, продажи ${summary.lines.sales}, деньги ${summary.lines.cash}. Записей истории: ${summary.events}.`);
if (summary.plan !== null) console.log(`План выпуска: ${summary.plan} шт./день.`);
if (summary.openingTiyn !== null) console.log(`Начальный остаток денег: ${(summary.openingTiyn / 100).toLocaleString('ru-RU')} ₸.`);
if (!withHashes) console.log('\nВ данных нет паролей: после переноса выполните scripts/create-admin.mjs с логином администратора из v17.');
if (warnings.length) {
  console.log('\nПроверьте:');
  for (const w of warnings) console.log(' • ' + w);
}
