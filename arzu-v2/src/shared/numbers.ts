// Exact integer arithmetic for quantities, weight and money.
// Money is stored in tiyn (1 ₸ = 100 tiyn), weight in milligrams / grams.

export const INPUT_UNITS = ['шт.', 'уп.', 'кор.', 'меш.', 'ед.'] as const;
export type InputUnit = (typeof INPUT_UNITS)[number];

// Keep both stored codes readable. New production rows use the same box option.
export const PRODUCTION_BOX_UNIT = 'гофр.';
export const isProductionBoxUnit = (unit: string) => unit === PRODUCTION_BOX_UNIT || unit === 'кор.';

export class NumberError extends Error {}

/**
 * Parses a human-entered decimal ("1 234,5") into an integer scaled by 10^scale.
 * Returns null for an empty field (unknown value), throws on malformed input.
 */
export function parseScaled(text: string, scale: number, label = 'Значение'): number | null {
  const cleaned = text.replace(/[\s  ]/g, '').replace(',', '.');
  if (cleaned === '') return null;
  // A trailing separator ("45," while typing) is accepted as "45".
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) throw new NumberError(`${label}: введите неотрицательное число.`);
  const [, whole, fraction = ''] = match;
  if (fraction.length > scale) {
    throw new NumberError(`${label}: не больше ${scale} знаков после запятой.`);
  }
  const value = BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0') || '0');
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new NumberError(`${label}: слишком большое число.`);
  return Number(value);
}

export const parseMoneyToTiyn = (text: string) => parseScaled(text, 2, 'Сумма');
export const parseKgToGrams = (text: string) => parseScaled(text, 3, 'Масса');
export const parseGramsToMg = (text: string) => parseScaled(text, 3, 'Масса');
export const parseKgToMg = (text: string) => parseScaled(text, 6, 'Масса');

export function parseCount(text: string, label = 'Количество'): number | null {
  const cleaned = text.replace(/[\s  ]/g, '');
  if (cleaned === '') return null;
  if (!/^\d+$/.test(cleaned)) throw new NumberError(`${label}: введите целое число.`);
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value)) throw new NumberError(`${label}: слишком большое число.`);
  return value;
}

/** Base pieces = entered quantity × pieces in one input unit. */
export function piecesFor(qty: number, piecesPerUnit: number): number {
  const value = BigInt(qty) * BigInt(piecesPerUnit);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new NumberError('Количество слишком большое.');
  return Number(value);
}

/** Net weight in mg, or null when the weight of one piece is unknown. */
export function weightMgFor(pieces: number, mgPerPiece: number | null): number | null {
  if (mgPerPiece === null) return null;
  const value = BigInt(pieces) * BigInt(mgPerPiece);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new NumberError('Масса слишком большая.');
  return Number(value);
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

function formatScaled(value: number, scale: number, minFraction: number): string {
  const negative = value < 0;
  const abs = BigInt(Math.abs(value));
  const factor = 10n ** BigInt(scale);
  const whole = abs / factor;
  let fraction = (abs % factor).toString().padStart(scale, '0');
  while (fraction.length > minFraction && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  return (negative ? '−' : '') + group(whole.toString()) + (fraction ? ',' + fraction : '');
}

export const formatTiyn = (tiyn: number) => formatScaled(tiyn, 2, 0) + ' ₸';
export const formatCount = (n: number) => group(String(Math.trunc(n)));

const packagingPlural = new Intl.PluralRules('ru');
export function formatPackagingCount(count: number, unit: 'box' | 'pack'): string {
  const forms = unit === 'box' ? ['коробка', 'коробки', 'коробок'] : ['пачка', 'пачки', 'пачек'];
  const plural = packagingPlural.select(count);
  const label = plural === 'one' ? forms[0] : plural === 'few' ? forms[1] : forms[2];
  return `${formatCount(count)} ${label}`;
}
/** Milligrams → "30,5 кг" (up to 3 decimals). */
export function formatMgAsKg(mg: number): string {
  const grams = Math.round(mg / 1000);
  return formatScaled(grams, 3, 0) + ' кг';
}
export const formatGramsAsKg = (g: number) => formatScaled(g, 3, 0) + ' кг';
/** Value for an <input> (no grouping, comma decimal). */
export function scaledToInput(value: number | null, scale: number): string {
  if (value === null) return '';
  return formatScaled(value, scale, 0).replace(/ /g, '');
}
