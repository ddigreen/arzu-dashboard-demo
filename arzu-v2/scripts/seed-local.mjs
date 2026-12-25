// Local development database: applies migrations, creates test accounts with random
// passwords and a few sample catalog items. Never run against production.
//   npm run db:seed:local
// Passwords are written to seed/dev-users.local.json (ignored by git).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hashPassword } from '../src/server/security.ts';

const root = new URL('..', import.meta.url).pathname;
const wrangler = (...args) => execFileSync('npx', ['wrangler', ...args], { cwd: root, stdio: 'inherit' });

// 1. Secret pepper for password hashing (.dev.vars is git-ignored).
const varsPath = root + '.dev.vars';
if (!existsSync(varsPath)) writeFileSync(varsPath, `AUTH_PEPPER=${randomBytes(32).toString('hex')}\n`);
const pepper = /AUTH_PEPPER=(\S+)/.exec(readFileSync(varsPath, 'utf8'))?.[1];
if (!pepper) throw new Error('AUTH_PEPPER missing in .dev.vars');

// 2. Schema.
wrangler('d1', 'migrations', 'apply', 'DB', '--local');

// 3. Accounts.
const accounts = [
  { login: 'admin', name: 'Администратор', grants: [['admin', '*']] },
  { login: 'yernar', name: 'Ернар Отаров', grants: [['review', '*']] },
  { login: 'worker', name: 'Асан (производство)', grants: [['enter', 'production']] },
  { login: 'worker2', name: 'Марат (производство)', grants: [['enter', 'production']] },
  { login: 'finance', name: 'Айгерим (финансы)', grants: [['enter', 'finance']] },
  { login: 'sklad', name: 'Бауыржан (склад)', grants: [['enter', 'warehouse']] },
  { login: 'sales', name: 'Дана (продажи)', grants: [['enter', 'sales']] },
  { login: 'buh', name: 'Гульнара (бухгалтер)', grants: [['enter', 'accounting'], ['view', 'finance'], ['view', 'sales']] },
];
// Keep passwords that were already handed out; only new accounts get new ones.
const credentialsPath = root + 'seed/dev-users.local.json';
const known = new Map(
  (existsSync(credentialsPath) ? JSON.parse(readFileSync(credentialsPath, 'utf8')) : []).map(c => [c.login, c.password]),
);
const q = v => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = new Date().toISOString();
const sql = [];
const credentials = [];
for (const [i, a] of accounts.entries()) {
  const password = known.get(a.login) ?? randomBytes(9).toString('base64url');
  const { hash, salt, iterations } = await hashPassword(password, pepper);
  const id = `u_seed_${i + 1}`;
  credentials.push({ login: a.login, password, name: a.name });
  sql.push(`INSERT OR REPLACE INTO users (id, login, name, password_hash, password_salt, password_iterations, status, auth_version, version, created_at, updated_at)
    VALUES (${q(id)}, ${q(a.login)}, ${q(a.name)}, ${q(hash)}, ${q(salt)}, ${iterations}, 'active', 1, 1, ${q(now)}, ${q(now)});`);
  sql.push(`DELETE FROM grants WHERE user_id = ${q(id)};`);
  for (const [permission, dept] of a.grants) sql.push(`INSERT INTO grants (user_id, permission, dept) VALUES (${q(id)}, ${q(permission)}, ${q(dept)});`);
}

// 4. Sample catalog (only if empty).
const items = [
  ['it_seed_1', 'Печенье овсяное', '300 г', 'PO-300', 300_000, [['кор.', 20]]],
  ['it_seed_2', 'Печенье овсяное', '400 г', 'PO-400', 400_000, [['кор.', 15]]],
  ['it_seed_3', 'Пряники медовые', null, null, null, [['уп.', 10], ['кор.', 60]]],
];
// Raw materials: tracked in kg; min stock in grams.
const materials = [
  ['mt_seed_1', 'Мука пшеничная', 'в/с', 'MK-1', 1_500_000],
  ['mt_seed_2', 'Сахар', null, 'SH-1', 600_000],
  ['mt_seed_3', 'Масло сливочное', '72,5%', 'MS-1', 150_000],
];
for (const [id, name, variant, sku, mg, units] of items) {
  sql.push(`INSERT OR IGNORE INTO items (id, kind, name, variant, sku, mg_per_piece, status, version, created_by, created_at, updated_at)
    VALUES (${q(id)}, 'finished', ${q(name)}, ${q(variant)}, ${q(sku)}, ${q(mg)}, 'active', 1, 'u_seed_1', ${q(now)}, ${q(now)});`);
  sql.push(`INSERT OR IGNORE INTO item_units (item_id, unit, pieces_per_unit) VALUES (${q(id)}, 'шт.', 1);`);
  for (const [unit, n] of units) sql.push(`INSERT OR IGNORE INTO item_units (item_id, unit, pieces_per_unit) VALUES (${q(id)}, ${q(unit)}, ${n});`);
}

for (const [id, name, variant, sku, minG] of materials) {
  sql.push(`INSERT OR IGNORE INTO items (id, kind, name, variant, sku, mg_per_piece, status, version, created_by, created_at, updated_at, min_stock_g)
    VALUES (${q(id)}, 'material', ${q(name)}, ${q(variant)}, ${q(sku)}, NULL, 'active', 1, 'u_seed_1', ${q(now)}, ${q(now)}, ${minG});`);
  sql.push(`INSERT OR IGNORE INTO item_units (item_id, unit, pieces_per_unit) VALUES (${q(id)}, 'шт.', 1);`);
}

// Sample customers (matching the names used in local test sales).
for (const [id, name, bin] of [['cp_seed_1', 'ТОО Магнум', '123456789012'], ['cp_seed_2', 'ИП Сауле', null], ['cp_seed_3', 'ТОО Small', null]]) {
  sql.push(`INSERT OR IGNORE INTO counterparties (id, name, bin, kind, opening_debt_tiyn, opening_date, status, version, created_by, created_at, updated_at)
    VALUES (${q(id)}, ${q(name)}, ${q(bin)}, 'customer', 0, NULL, 'active', 1, 'u_seed_1', ${q(now)}, ${q(now)});`);
}

mkdirSync(root + 'seed', { recursive: true });
const sqlPath = root + 'seed/.seed-local.sql';
writeFileSync(sqlPath, sql.join('\n') + '\n');
wrangler('d1', 'execute', 'DB', '--local', '--file', sqlPath);
writeFileSync(credentialsPath, JSON.stringify(credentials, null, 2) + '\n');
console.log('\nLocal accounts written to seed/dev-users.local.json');
