// First administrator for the production (or local) database — or new access for an existing login
// (for example one moved from v17): the user gets administrator rights and a way to sign in.
//
// Recommended — a one-time link; the person opens it and chooses the password themselves:
//   node scripts/create-admin.mjs --login admin --name "Администратор" --url https://arzu-v2.<account>.workers.dev --remote
// Without --url a one-time password is printed instead (needs the server secret):
//   AUTH_PEPPER=<server secret> node scripts/create-admin.mjs --login admin --name "Администратор" --remote
// Run it in your own terminal: the link or password is shown only there.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const remote = process.argv.includes('--remote');
const login = (arg('login', 'admin') ?? 'admin').trim().toLowerCase();
const name = arg('name', 'Администратор');
const site = arg('url');
if (!/^[a-z0-9._-]{3,40}$/.test(login)) {
  console.error('Логин: 3–40 латинских букв, цифр, точек, дефисов.');
  process.exit(1);
}
if (site && !/^https?:\/\/[^/\s]+\/?$/.test(site)) {
  console.error('--url: адрес сайта, например https://arzu-v2.example.workers.dev');
  process.exit(1);
}

const id = 'u_' + randomUUID().replace(/-/g, '');
const now = new Date().toISOString();
const q = v => `'${String(v).replace(/'/g, "''")}'`;
const byLogin = `(SELECT id FROM users WHERE login = ${q(login)})`;
const grant = `INSERT OR IGNORE INTO grants (user_id, permission, dept) SELECT id, 'admin', '*' FROM users WHERE login = ${q(login)};`;

let sql;
let message;
if (site) {
  // The password stays as it is until the link is used; only the link's SHA-256 is stored.
  const token = randomBytes(32).toString('hex');
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
  sql = `INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, password_scheme, status, auth_version, version, created_at, updated_at)
VALUES (${q(id)}, ${q(login)}, ${q(name)}, '', '', 100000, 'none', 'active', 1, 1, ${q(now)}, ${q(now)})
ON CONFLICT(login) DO UPDATE SET status = 'active', version = users.version + 1, updated_at = excluded.updated_at;
${grant}
DELETE FROM access_links WHERE user_id = ${byLogin};
INSERT INTO access_links (token_hash, user_id, expires_at, created_by, created_at)
SELECT ${q(createHash('sha256').update(token).digest('hex'))}, id, ${expires}, 'create-admin', ${q(now)} FROM users WHERE login = ${q(login)};`;
  message = `\nАдминистратор «${login}» готов. Откройте ссылку и придумайте пароль (действует 7 дней, один раз):\n${site.replace(/\/$/, '')}/#/welcome/${token}`;
} else {
  const pepper = process.env.AUTH_PEPPER;
  if (!pepper || pepper.length < 16) {
    console.error('Укажите --url сайта (ссылка для входа) или AUTH_PEPPER — тот же секрет, что на сервере.');
    process.exit(1);
  }
  const { hashPassword } = await import('../src/server/security.ts');
  const password = randomBytes(12).toString('base64url');
  const { hash, salt, iterations } = await hashPassword(password, pepper);
  sql = `INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, password_scheme, status, auth_version, version, created_at, updated_at)
VALUES (${q(id)}, ${q(login)}, ${q(name)}, ${q(hash)}, ${q(salt)}, ${iterations}, 'v2', 'active', 1, 1, ${q(now)}, ${q(now)})
ON CONFLICT(login) DO UPDATE SET password_hash = excluded.password_hash, password_salt = excluded.password_salt,
  password_iterations = excluded.password_iterations, password_scheme = 'v2', status = 'active',
  auth_version = users.auth_version + 1, version = users.version + 1, updated_at = excluded.updated_at;
${grant}`;
  message = `\nАдминистратор «${login}» готов. Одноразовый пароль: ${password}\nВойдите и задайте свой пароль в «Сотрудники».`;
}

// Wrangler from this project (npx can stall waiting for a prompt).
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const persist = arg('persist-to'); // local only: a separate test database folder
execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', remote ? '--remote' : '--local', ...(persist && !remote ? ['--persist-to', persist] : []), '--command', sql],
  { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(message);
