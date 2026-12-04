// Passwords: HMAC-SHA256 with a server-side pepper, then PBKDF2-SHA256 with a
// per-user salt. Sessions: random 32-byte token in an HttpOnly cookie; only its
// SHA-256 is stored.

export const PBKDF2_ITERATIONS = 100_000; // Workers' WebCrypto upper limit
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const COOKIE = 'arzu_session';

const enc = new TextEncoder();

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomHex(bytes = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function peppered(password: string, pepper: string): Promise<ArrayBuffer> {
  if (!pepper || pepper.length < 16) throw new Error('AUTH_PEPPER is missing or too short.');
  const key = await crypto.subtle.importKey('raw', enc.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(password));
}

export async function hashPassword(password: string, pepper: string, saltHex = randomHex(16), iterations = PBKDF2_ITERATIONS) {
  const material = await crypto.subtle.importKey('raw', await peppered(password, pepper), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex) as BufferSource, iterations }, material, 256,
  );
  return { hash: toHex(bits), salt: saltHex, iterations };
}

export async function verifyPassword(
  password: string, pepper: string, record: { password_hash: string; password_salt: string; password_iterations: number },
): Promise<boolean> {
  const { hash } = await hashPassword(password, pepper, record.password_salt, record.password_iterations);
  if (hash.length !== record.password_hash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ record.password_hash.charCodeAt(i);
  return diff === 0;
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function sessionCookie(requestUrl: string, token: string, maxAgeSeconds: number): string {
  const url = new URL(requestUrl);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  return [
    `${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`, local ? '' : 'Secure',
  ].filter(Boolean).join('; ');
}

/** State-changing requests must come from this site (CSRF defence with SameSite=Strict). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return request.headers.get('sec-fetch-site') === 'same-origin';
  return origin === new URL(request.url).origin;
}
