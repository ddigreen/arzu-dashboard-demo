// Adds the ARZU product range (seed/arzu-catalog.json, taken from https://arzu.com.kz/products/) to the
// catalog as finished products, each with its photo from seed/arzu-photos/.
//
//   node scripts/add-arzu-catalog.mjs            local database (wrangler dev)
//   node scripts/add-arzu-catalog.mjs --remote   the live site's database
//   node scripts/add-arzu-catalog.mjs --dry-run  only write arzu-catalog.sql, change nothing
//
// Safe to run again: a product that already exists (same name and pack size) is skipped; a photo is
// only added to a product that has none. One piece = one pack; boxes ("кор.") the director adds
// in «Номенклатура» once it is known how many packs a box holds.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const remote = process.argv.includes('--remote');
const dryRun = process.argv.includes('--dry-run');
const catalog = JSON.parse(readFileSync(new URL('seed/arzu-catalog.json', root), 'utf8'));
const photosDir = new URL('seed/arzu-photos/', root);

// D1 refuses a single SQL statement over 100 000 bytes; a photo goes in as hex (twice its size).
const MAX_PHOTO_BYTES = 46_000;
const now = new Date().toISOString();
const q = v => (v === null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const same = it => `kind = 'finished' AND name = ${q(it.name)} AND IFNULL(variant, '') = ${q(it.variant ?? '')}`;
const actor = `COALESCE((SELECT id FROM users WHERE login = 'admin'), 'arzu-catalog')`;

// Order as on the site; flour after everything, including items added by hand (they sort at 500).
const GROUP_ORDER = { 'Жайма': 100, 'Лапша': 200, 'Макароны': 300, 'Мука': 900 };
const seen = {};

const statements = [];
const missing = [];
for (const it of catalog.items) {
  if (!(it.group in GROUP_ORDER)) throw new Error(`Неизвестная группа «${it.group}» у ${it.key}`);
  seen[it.group] = (seen[it.group] ?? 0) + 1;
  const order = GROUP_ORDER[it.group] + seen[it.group];
  if (!/^[a-z0-9-]+$/.test(it.key) || !it.name || !(it.grams > 0)) throw new Error(`Неверная строка каталога: ${JSON.stringify(it)}`);
  const id = `it_arzu_${it.key.replace(/-/g, '_')}`;
  const label = it.variant ? `${it.name} · ${it.variant}` : it.name;
  statements.push(
    `INSERT INTO items (id, kind, name, variant, sku, mg_per_piece, min_stock_g, status, version, created_by, created_at, updated_at)
SELECT ${q(id)}, 'finished', ${q(it.name)}, ${q(it.variant)}, NULL, ${Math.round(it.grams * 1000)}, NULL, 'active', 1, ${actor}, ${q(now)}, ${q(now)}
WHERE NOT EXISTS (SELECT 1 FROM items WHERE ${same(it)});`,
    `INSERT OR IGNORE INTO item_units (item_id, unit, pieces_per_unit) SELECT id, 'шт.', 1 FROM items WHERE id = ${q(id)};`,
    `UPDATE items SET sort_order = ${order} WHERE ${same(it)} AND sort_order IS NULL;`,
    `INSERT OR IGNORE INTO events (id, at, actor_id, actor_name, entity, entity_id, action, detail)
SELECT ${q('ev_arzu_' + it.key)}, ${q(now)}, NULL, 'Каталог arzu.com.kz', 'item', id, 'Позиция создана', ${q(`${label} · ${it.page}`)} FROM items WHERE id = ${q(id)};`,
  );
  const file = new URL(it.photo, photosDir);
  if (!it.photo || !existsSync(file)) { missing.push(label); continue; }
  if (statSync(file).size > MAX_PHOTO_BYTES) throw new Error(`Фото ${it.photo} больше ${MAX_PHOTO_BYTES} байт — уменьшите его.`);
  const hex = readFileSync(file).toString('hex');
  statements.push(
    `INSERT INTO item_photos (item_id, mime, data, updated_at)
SELECT id, 'image/jpeg', X'${hex}', ${q(now)} FROM items WHERE ${same(it)} AND id NOT IN (SELECT item_id FROM item_photos) LIMIT 1;`,
  );
}

const out = fileURLToPath(new URL('arzu-catalog.sql', root));
writeFileSync(out, statements.join('\n') + '\n');
console.log(`Позиций в списке: ${catalog.items.length}. SQL: ${out}`);
if (missing.length) console.log(`Без фото (файла нет в seed/arzu-photos/): ${missing.join('; ')}`);
if (dryRun) process.exit(0);

const wrangler = fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', root));
execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', remote ? '--remote' : '--local', '--file', out, ...(remote ? ['--yes'] : [])],
  { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: '1' } });
console.log(remote ? 'Готово: каталог добавлен на сайт.' : 'Готово: каталог добавлен в локальную базу.');
