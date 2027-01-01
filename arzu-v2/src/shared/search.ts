// What a person types into the search: words in any order, and days written the usual ways.
import { addDays, isIsoDate } from './dates';

const MONTH_STARTS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** Lower case, «ё» as «е», single spaces: the same for the query and for what it is compared with. */
export const plain = (text: string) => text.toLowerCase().replaceAll('ё', 'е').replace(/[«»"]/g, '').replace(/\s+/g, ' ').trim();

/**
 * How well a text fits: 0 — every word of the query starts a word of the text and the text begins with
 * the query, 1 — every word starts a word, 2 — they are somewhere inside, null — a word is missing.
 */
export function fits(query: string, text: string): number | null {
  const words = plain(query).split(' ').filter(Boolean);
  const t = plain(text);
  if (!words.length) return null;
  if (!words.every(w => t.includes(w))) return null;
  if (t.startsWith(words.join(' '))) return 0;
  const starts = t.split(/[\s·,.()/-]+/);
  return words.every(w => starts.some(s => s.startsWith(w))) ? 1 : 2;
}

/**
 * A day inside the query: «24 дек», «24 декабря 2026», «24.12», «сегодня», «вчера». Without a year it is
 * the last such day that has already come. `rest` is the query without the day.
 */
export function dayInQuery(query: string, today: string): { date: string; rest: string } | null {
  const q = plain(query);
  const found = (match: RegExpExecArray, date: string) => ({ date, rest: plain(q.slice(0, match.index) + ' ' + q.slice(match.index + match[0].length)) });
  const word = /(^|\s)(сегодня|вчера|позавчера)(?=\s|$)/.exec(q);
  if (word) return found(word, addDays(today, { сегодня: 0, вчера: -1, позавчера: -2 }[word[2]]!));
  const match = /(^|\s)(\d{1,2})(?:\s+([а-я]{3,})|[./](\d{1,2}))(?:\s*[./]?\s*(\d{4}|\d{2})(?=\s|$|г))?(?:\s*г\.?)?(?=\s|$)/.exec(q);
  if (!match) return null;
  const month = match[3] ? monthOf(match[3]) : Number(match[4]);
  if (!month) return null;
  const on = (year: number) => `${year}-${String(month).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
  const thisYear = Number(today.slice(0, 4));
  if (match[5]) {
    const date = on(match[5].length === 2 ? 2000 + Number(match[5]) : Number(match[5]));
    return isIsoDate(date) ? found(match, date) : null;
  }
  const date = isIsoDate(on(thisYear)) && on(thisYear) <= today ? on(thisYear) : on(thisYear - 1);
  return isIsoDate(date) ? found(match, date) : null;
}

/** «дек», «декабрь», «декабря» → 12; «мар…» comes before «ма…» (май, мая). */
function monthOf(word: string): number {
  return MONTH_STARTS.findIndex(m => (m === 'ма' ? /^ма[йяе]/.test(word) : word.startsWith(m))) + 1;
}
