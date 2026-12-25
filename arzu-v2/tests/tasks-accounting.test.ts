import { describe, expect, it } from 'vitest';
import { counterpartyKey, monthsInRange, profitAndLoss, receivables, toCsv } from '../src/shared/accounting';
import { allocateOutput } from '../src/shared/tasks';

describe('task progress allocation', () => {
  const line = (key: string, itemId: string, pieces: number, start: string, due: string | null, order = 0, end: string | null = null) =>
    ({ key, itemId, pieces, start, end, due, order });
  const out = (date: string, itemId: string, pieces: number, approved = true) => ({ date, itemId, pieces, approved });

  it('fills tasks from ordinary reports, earliest deadline first, and keeps the rest outside', () => {
    const r = allocateOutput(
      [line('late', 'cookie', 100, '2026-12-01', '2026-12-10', 1), line('early', 'cookie', 50, '2026-12-01', '2026-12-05', 2)],
      [out('2026-12-02', 'cookie', 120), out('2026-12-03', 'cookie', 60)],
    );
    expect(r.byLine.get('early')).toEqual({ approved: 50, pending: 0 });
    expect(r.byLine.get('late')).toEqual({ approved: 100, pending: 0 });
    expect(r.outside).toEqual({ approved: 30, pending: 0 });
  });

  it('ignores output before a task starts, after it was closed, and of other items', () => {
    const r = allocateOutput(
      [line('t', 'cookie', 100, '2026-12-05', null, 0, '2026-12-07')],
      [out('2026-12-04', 'cookie', 10), out('2026-12-06', 'cookie', 20), out('2026-12-08', 'cookie', 30), out('2026-12-06', 'cake', 40)],
    );
    expect(r.byLine.get('t')).toEqual({ approved: 20, pending: 0 });
    expect(r.outside.approved).toBe(80);
  });

  it('separates confirmed output from output that is not approved yet', () => {
    const r = allocateOutput([line('t', 'cookie', 100, '2026-12-01', null)], [out('2026-12-01', 'cookie', 30, false), out('2026-12-01', 'cookie', 50)]);
    expect(r.byLine.get('t')).toEqual({ approved: 50, pending: 30 });
  });
});

describe('accounting', () => {
  it('lists months across a year boundary', () => {
    expect(monthsInRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('computes profit only from approved monthly expenses and approved sales, without double counting cash', () => {
    // October: every day has an approved sales report (most of them "no sales").
    const october = Array.from({ length: 31 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, revenueTiyn: i === 4 ? 1_000_000_00 : 0 }));
    const rows = profitAndLoss(['2026-10', '2026-11'], '2026-12-03',
      [...october, { date: '2026-11-02', revenueTiyn: 500_000_00 }],
      [
        { month: '2026-10', status: 'approved', articleId: 'raw', name: 'Сырьё', kind: 'expense', amountTiyn: 400_000_00 },
        { month: '2026-10', status: 'approved', articleId: 'sal', name: 'Зарплата', kind: 'expense', amountTiyn: 300_000_00 },
        { month: '2026-10', status: 'approved', articleId: 'oth', name: 'Прочие доходы', kind: 'income', amountTiyn: 50_000_00 },
        { month: '2026-11', status: 'pending', articleId: 'raw', name: 'Сырьё', kind: 'expense', amountTiyn: 100_000_00 },
      ]);
    expect(rows[0]).toMatchObject({ revenueTiyn: 1_000_000_00, expensesTiyn: 700_000_00, otherIncomeTiyn: 50_000_00, profitTiyn: 350_000_00, marginPct: 35, accrualStatus: 'approved' });
    expect(rows[0].revenueDays).toEqual({ expected: 31, approved: 31 });
    expect(rows[0].incompleteReason).toBeNull();
    // November: the monthly report is not approved yet, so profit is not final.
    expect(rows[1]).toMatchObject({ accrualStatus: 'pending', expensesTiyn: 100_000_00, profitTiyn: null });
    expect(rows[1].incompleteReason).toMatch(/не подтверждён/);
  });

  it('does not show profit while sales days are missing — a missing day is not zero revenue', () => {
    const [row] = profitAndLoss(['2026-10'], '2026-12-03', [{ date: '2026-10-05', revenueTiyn: 1_000_000_00 }],
      [{ month: '2026-10', status: 'approved', articleId: 'raw', name: 'Сырьё', kind: 'expense', amountTiyn: 400_000_00 }]);
    expect(row.profitTiyn).toBeNull();
    expect(row.incompleteReason).toBe('Нет подтверждённых отчётов продаж за 30 дн.');
  });

  it('matches customers by name regardless of case, spaces and quotes, from the opening debt date', () => {
    expect(counterpartyKey('  ТОО  «Магнум» ')).toBe(counterpartyKey('тоо магнум'));
    const rows = receivables('2026-12-03',
      [{ name: 'ТОО Магнум', date: '2026-11-01', amountTiyn: 900 }, { name: 'ТОО «Магнум»', date: '2026-11-20', amountTiyn: 500 },
        { name: 'ИП Сауле', date: '2026-11-21', amountTiyn: 300 }],
      [{ name: 'тоо магнум', date: '2026-11-25', amountTiyn: 200 }],
      [{ id: 'cp1', name: 'ТОО «Магнум»', bin: null, openingDebtTiyn: 1000, openingDate: '2026-11-10' }]);
    const magnum = rows.find(r => r.counterpartyId === 'cp1')!;
    // The 1 Nov sale is before the opening date and is already inside the opening debt.
    expect(magnum).toMatchObject({ openingTiyn: 1000, salesTiyn: 500, paidTiyn: 200, debtTiyn: 1300 });
    expect(rows.find(r => r.name === 'ИП Сауле')!.debtTiyn).toBe(300);
  });

  it('writes Excel-friendly CSV and neutralises formulas', () => {
    const csv = toCsv(['A', 'B'], [['=1+1', 'x;y'], [null, 5]]);
    expect(csv.startsWith('﻿A;B')).toBe(true);
    expect(csv).toContain("'=1+1");
    expect(csv).toContain('"x;y"');
  });
});
