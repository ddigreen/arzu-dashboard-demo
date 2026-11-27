export const PASSWORD_ITERATIONS = 100000;
export const SESSION_TTL = 8 * 60 * 60 * 1000;
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function hex(bytes) { return [...bytes].map(n => n.toString(16).padStart(2, '0')).join(''); }
export function unhex(value) {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{2})+$/i.test(value)) throw new ApiError(400, 'Некорректная запись доступа.');
  return Uint8Array.from(value.match(/../g), n => parseInt(n, 16));
}
export function randomToken() { return hex(crypto.getRandomValues(new Uint8Array(32))); }
export async function digest(value) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))); }
export function normalizeLogin(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{3,64}$/.test(value.trim())) throw new ApiError(400, 'Логин: от 3 до 64 латинских букв, цифр, точек, дефисов или подчёркиваний.');
  return value.trim().toLowerCase();
}
export async function passwordHash(password, salt, iterations = PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations }, key, 256)));
}
export function requirePepper(pepper) {
  if (typeof pepper !== 'string' || pepper.length < 32) throw new ApiError(503, 'Серверная авторизация ещё не настроена.');
  return pepper;
}
export async function pepperPassword(password, pepper) {
  requirePepper(pepper);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(password))));
}
export async function newCredential(password, pepper) {
  if (typeof password !== 'string' || password.length < 9 || password.length > 256) throw new ApiError(400, 'Новый пароль должен содержать от 9 до 256 символов.');
  const salt = hex(crypto.getRandomValues(new Uint8Array(24)));
  return { salt, hash: await passwordHash(await pepperPassword(password, pepper), salt), iterations: PASSWORD_ITERATIONS };
}
export async function verifyPassword(password, record, pepper) {
  const prepared = await pepperPassword(typeof password === 'string' ? password : '', pepper);
  const actual = await passwordHash(prepared, record?.salt || '00000000000000000000000000000000', record?.iterations || PASSWORD_ITERATIONS);
  const expected = record?.hash || '0'.repeat(64);
  let mismatch = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) mismatch |= actual.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
  return mismatch === 0 && !!record?.hash;
}
export function requireOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) throw new ApiError(403, 'Запрос должен быть отправлен с сайта ARZU. Обновите страницу.');
}
export function sessionCookie(request, token, clear = false) {
  const url = new URL(request.url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return `arzu_session=${clear ? '' : token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : SESSION_TTL / 1000}${url.protocol === 'https:' || !loopback ? '; Secure' : ''}`;
}
export function readToken(request) {
  const value = request.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith('arzu_session='))?.slice(13);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
