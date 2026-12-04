// Creates the first administrator in the production (or local) database, or — if the login already
// exists (e.g. moved from v17) — gives that user a new password and administrator rights.
//   AUTH_PEPPER=<the same secret as on the server> node scripts/create-admin.mjs --login admin --name "Администратор" --remote
// Prints a generated password once; change it after the first login.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../src/server/security.ts';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const remote = process.argv.includes('--remote');
const login = (arg('login', 'admin') ?? 'admin').trim().toLowerCase();
const name = arg('name', 'Администратор');
const pepper = process.env.AUTH_PEPPER;
if (!pepper || pepper.length < 16) {
  console.error('Set AUTH_PEPPER to the same secret as on the server (at least 16 characters).');
  process.exit(1);
}
if (!/^[a-z0-9._-]{3,40}$/.test(login)) {
  console.error('Login: 3–40 latin letters, digits, dots, dashes.');
  process.exit(1);
}
const password = randomBytes(12).toString('base64url');
const { hash, salt, iterations } = await hashPassword(password, pepper);
const id = 'u_' + randomUUID().replace(/-/g, '');
const now = new Date().toISOString();
const q = v => `'${String(v).replace(/'/g, "''")}'`;
const sql = `INSERT INTO users (id, login, name, password_hash, password_salt, password_iterations, password_scheme, status, auth_version, version, created_at, updated_at)
VALUES (${q(id)}, ${q(login)}, ${q(name)}, ${q(hash)}, ${q(salt)}, ${iterations}, 'v2', 'active', 1, 1, ${q(now)}, ${q(now)})
ON CONFLICT(login) DO UPDATE SET password_hash = excluded.password_hash, password_salt = excluded.password_salt,
  password_iterations = excluded.password_iterations, password_scheme = 'v2', status = 'active',
  auth_version = users.auth_version + 1, version = users.version + 1, updated_at = excluded.updated_at;
INSERT OR IGNORE INTO grants (user_id, permission, dept) SELECT id, 'admin', '*' FROM users WHERE login = ${q(login)};`;
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', remote ? '--remote' : '--local', '--command', sql], { stdio: 'inherit' });
console.log(`\nAdministrator "${login}" is ready. One-time password: ${password}\nLog in and set a new password in «Пользователи».`);
