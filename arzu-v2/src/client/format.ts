// How numbers and words are written. Kept apart from the charts, so that pages without charts stay light.
import { formatCount, formatGramsAsKg, formatTiyn } from '../shared/numbers';

export const tiyn = (v: number | null | undefined) => (v === null || v === undefined ? '—' : formatTiyn(v));
export const kg = (g: number | null | undefined) => (g === null || g === undefined ? '—' : formatGramsAsKg(g));
export const pieces = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${formatCount(n)} шт.`);
export const pct = (v: number) => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
export const signedKg = (g: number) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${formatGramsAsKg(Math.abs(g))}`;
/** Whole tenge / kilograms for headline figures; exact values stay in tooltips and tables. */
export const roundTiyn = (v: number | null | undefined) => (v === null || v === undefined ? '—' : formatTiyn(Math.round(v / 100) * 100));
export const roundKg = (g: number | null | undefined) => (g === null || g === undefined ? '—' : formatGramsAsKg(Math.round(g / 1000) * 1000));
/** Short sums for legends: 15,5 млн ₸. */
export const shortTiyn = (v: number | null) => {
  if (v === null) return '—';
  const t = v / 100;
  return Math.abs(t) >= 1e6 ? `${(t / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн ₸` : Math.abs(t) >= 1e3 ? `${Math.round(t / 1e3)} тыс. ₸` : formatTiyn(Math.round(t) * 100);
};
export const days = (n: number) => {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? 'день' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'дня' : 'дней'}`;
};
export const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};
