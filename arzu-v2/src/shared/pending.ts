// Why a department has no approved numbers in a period: reports that were started, sent or returned.
import { formatDateShort } from './dates';
import type { ReportCalendar } from './types';

export type PendingKind = 'submitted' | 'returned' | 'draft' | 'none';
export interface Pending { kind: PendingKind; dates: string[] }

/** The step closest to an approved report: first what waits for a decision, then what was sent back or not sent. */
export function pendingReports(dept: ReportCalendar['depts'][number] | undefined): Pending {
  for (const kind of ['submitted', 'returned', 'draft'] as const) {
    const dates = dept?.days.filter(d => d.status === kind).map(d => d.date) ?? [];
    if (dates.length) return { kind, dates };
  }
  return { kind: 'none', dates: [] };
}

/** «12, 14 и 16 дек»; the month is written once when it is the same, a long list ends with «и ещё 5». */
export function dateList(dates: string[], most = 4): string {
  const shown = dates.slice(0, most);
  const rest = dates.length - shown.length;
  const texts = shown.map((d, i) => (i < shown.length - 1 && d.slice(0, 7) === shown[i + 1].slice(0, 7) ? String(Number(d.slice(8))) : formatDateShort(d)));
  if (rest > 0) return `${texts.join(', ')} и ещё ${rest}`;
  return texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')} и ${texts.at(-1)}`;
}
