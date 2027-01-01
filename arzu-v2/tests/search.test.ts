import { describe, expect, it } from 'vitest';
import { dateList, pendingReports } from '../src/shared/pending';
import { dayInQuery, fits, plain } from '../src/shared/search';

const TODAY = '2027-01-02';

describe('words of the search', () => {
  it('ignores case, «ё» and quotes', () => {
    expect(plain('  Отчёт «Та-Мак» ')).toBe('отчет та-мак');
  });
  it('takes the words in any order and puts the closest first', () => {
    expect(fits('рожки', 'Рожки · 400 г')).toBe(0);
    expect(fits('400 рожки', 'Рожки · 400 г')).toBe(1);
    expect(fits('ожки', 'Рожки · 400 г')).toBe(2);
    expect(fits('рожки 900', 'Рожки · 400 г')).toBeNull();
    expect(fits('  ', 'Рожки')).toBeNull();
  });
});

describe('a day inside the search', () => {
  const day = (q: string) => dayInQuery(q, TODAY)?.date ?? null;
  it('reads the usual ways to write a day', () => {
    expect(day('24 дек')).toBe('2026-12-24');
    expect(day('24 декабря')).toBe('2026-12-24');
    expect(day('24.12')).toBe('2026-12-24');
    expect(day('5/06/2026')).toBe('2026-06-05');
    expect(day('24.12.25')).toBe('2025-12-24');
    expect(day('24 декабря 2025 г.')).toBe('2025-12-24');
    expect(day('1 янв')).toBe('2027-01-01');
    expect(day('сегодня')).toBe(TODAY);
    expect(day('вчера')).toBe('2027-01-01');
  });
  it('tells March from May', () => {
    expect(day('8 марта')).toBe('2026-03-08');
    expect(day('9 мая')).toBe('2026-05-09');
    expect(day('9 май')).toBe('2026-05-09');
  });
  it('keeps the other words', () => {
    expect(dayInQuery('производство 24 дек', TODAY)).toEqual({ date: '2026-12-24', rest: 'производство' });
    expect(dayInQuery('вчера склад', TODAY)).toEqual({ date: '2027-01-01', rest: 'склад' });
  });
  it('does not take product numbers or impossible days for a date', () => {
    expect(day('рожки 400 г')).toBeNull();
    expect(day('мука 50 кг')).toBeNull();
    expect(day('31.02')).toBeNull();
    expect(day('12 пачек')).toBeNull();
    expect(day('рожки')).toBeNull();
  });
});

describe('why a period has no approved reports', () => {
  const row = (...days: Array<[string, 'draft' | 'submitted' | 'returned' | 'approved']>) => ({
    dept: 'production' as const, days: days.map(([date, status]) => ({ date, status, noActivity: false, correction: null })),
  });
  it('names the step closest to an approved report', () => {
    expect(pendingReports(row(['2026-12-12', 'draft'], ['2026-12-14', 'submitted']))).toEqual({ kind: 'submitted', dates: ['2026-12-14'] });
    expect(pendingReports(row(['2026-12-12', 'draft'], ['2026-12-14', 'draft']))).toEqual({ kind: 'draft', dates: ['2026-12-12', '2026-12-14'] });
    expect(pendingReports(row())).toEqual({ kind: 'none', dates: [] });
    expect(pendingReports(undefined)).toEqual({ kind: 'none', dates: [] });
  });
  it('writes the days shortly', () => {
    expect(dateList(['2026-12-12'])).toBe('12 дек');
    expect(dateList(['2026-12-12', '2026-12-14', '2026-12-16'])).toBe('12, 14 и 16 дек');
    expect(dateList(['2026-12-30', '2027-01-02'])).toBe('30 дек и 2 янв');
    expect(dateList(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])).toBe('1, 2, 3, 4 дек и ещё 2');
  });
});
