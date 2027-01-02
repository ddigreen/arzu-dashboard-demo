import { describe, expect, it } from 'vitest';
import { addDays, daysInRange, todayIn } from '../src/shared/dates';
import { can } from '../src/shared/depts';
import { cashBalance, financeMetrics, planByItem, planOn, productionMetrics, rawMaterialCheck, salesMetrics, warehouseMetrics } from '../src/shared/metrics';
import {
  NumberError, formatMgAsKg, formatTiyn, parseCount, parseGramsToMg, parseKgToGrams, parseMoneyToTiyn, piecesFor, weightMgFor,
} from '../src/shared/numbers';
import { financeProblems, productionProblems, salesProblems, warehouseProblems } from '../src/shared/schemas';

describe('numbers', () => {
  it('parses money exactly into tiyn', () => {
    expect(parseMoneyToTiyn('1 234,56')).toBe(123456);
    expect(parseMoneyToTiyn('0.1')).toBe(10);
    expect(parseMoneyToTiyn('')).toBeNull();
    expect(() => parseMoneyToTiyn('1,234')).toThrow(NumberError);
    expect(() => parseMoneyToTiyn('-5')).toThrow(NumberError);
    expect(() => parseMoneyToTiyn('9999999999999999')).toThrow(NumberError);
  });

  it('parses weights and counts', () => {
    expect(parseKgToGrams('45,5')).toBe(45500);
    expect(parseGramsToMg('300')).toBe(300000);
    expect(parseGramsToMg('0,5')).toBe(500);
    expect(parseCount('12')).toBe(12);
    expect(() => parseCount('1,5')).toThrow(NumberError);
  });

  it('computes packaging: 5 boxes × 20 pcs × 300 g = 100 pcs, 30 kg', () => {
    const pieces = piecesFor(5, 20);
    expect(pieces).toBe(100);
    const mg = weightMgFor(pieces, 300_000);
    expect(mg).toBe(30_000_000);
    expect(formatMgAsKg(mg!)).toBe('30 кг');
    expect(weightMgFor(100, null)).toBeNull();
    expect(() => piecesFor(Number.MAX_SAFE_INTEGER, 2)).toThrow(NumberError);
  });

  it('formats money', () => {
    expect(formatTiyn(123456789)).toBe('1 234 567,89 ₸');
    expect(formatTiyn(100)).toBe('1 ₸');
    expect(formatTiyn(150)).toBe('1,5 ₸');
  });
});

describe('dates', () => {
  it('builds inclusive ranges and uses the Almaty business day', () => {
    expect(daysInRange('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    // 20:30 UTC on 1 Dec is already 2 Dec in Almaty (UTC+5).
    expect(todayIn('Asia/Almaty', new Date('2026-12-01T20:30:00Z'))).toBe('2026-12-02');
  });
});

describe('permissions', () => {
  it('scopes permissions by department; review implies view', () => {
    const g = [{ permission: 'enter' as const, dept: 'production' as const }, { permission: 'review' as const, dept: 'finance' as const }];
    expect(can(g, 'enter', 'production')).toBe(true);
    expect(can(g, 'enter', 'finance')).toBe(false);
    expect(can(g, 'view', 'finance')).toBe(true);
    expect(can(g, 'view', 'production')).toBe(false);
    expect(can([{ permission: 'review', dept: '*' }], 'review', 'sales')).toBe(true);
  });
});

describe('metrics', () => {
  const row = (date: string, pieces: number, extra: Partial<{ noActivity: boolean; weightMg: number; pww: number; defect: number }> = {}) => ({
    date, noActivity: extra.noActivity ?? false, defectPieces: extra.defect ?? 0, rawUsedG: 1000, pieces,
    weightMg: extra.weightMg ?? 0, piecesWithoutWeight: extra.pww ?? 0,
  });

  it('treats missing days as unknown, not zero', () => {
    const m = productionMetrics('2026-11-01', '2026-11-03', [row('2026-11-02', 100)], []);
    expect(m.coverage).toEqual({ expected: 3, approved: 1, missingDates: ['2026-11-01', '2026-11-03'] });
    expect(m.produced).toBe(100);
    expect(m.days.map(d => d.produced)).toEqual([null, 100, null]);
  });

  it('returns null totals when nothing is approved, and a known zero for "no activity"', () => {
    expect(productionMetrics('2026-11-01', '2026-11-02', [], []).produced).toBeNull();
    const m = productionMetrics('2026-11-01', '2026-11-01', [row('2026-11-01', 0, { noActivity: true })], []);
    expect(m.produced).toBe(0);
    expect(m.coverage.approved).toBe(1);
  });

  it('applies dated plans and compares plan with fact only on reported days', () => {
    const plans = [{ effectiveFrom: '2026-11-01', dailyPieces: 100 }, { effectiveFrom: '2026-11-03', dailyPieces: 200 }];
    expect(planOn(plans, '2026-10-31')).toBeNull();
    expect(planOn(plans, '2026-11-02')).toBe(100);
    expect(planOn(plans, '2026-11-05')).toBe(200);
    const m = productionMetrics('2026-11-01', '2026-11-04', [row('2026-11-01', 90), row('2026-11-03', 210)], plans);
    expect(m.planAllDays).toBe(100 + 100 + 200 + 200);
    expect(m.planReportedDays).toBe(300);
    expect(m.planFactPct).toBe(100);
  });

  it('counts the plan by product: the version in force each day, fact only on reported days', () => {
    const plans = [{ effectiveFrom: '2026-11-01', dailyPieces: 100 }, { effectiveFrom: '2026-11-03', dailyPieces: 150 }];
    const lines = [
      { effectiveFrom: '2026-11-01', itemId: 'a', label: 'Жайма · 300 г', photo: null, dailyPieces: 60 },
      { effectiveFrom: '2026-11-01', itemId: 'b', label: 'Астау · 980 г', photo: null, dailyPieces: 40 },
      // From the 3rd: more of "a", "b" dropped, "c" added.
      { effectiveFrom: '2026-11-03', itemId: 'a', label: 'Жайма · 300 г', photo: null, dailyPieces: 100 },
      { effectiveFrom: '2026-11-03', itemId: 'c', label: 'Перья · 400 г', photo: null, dailyPieces: 50 },
    ];
    const reported = new Set(['2026-11-01', '2026-11-03']); // the 2nd and the 4th have no approved report
    const facts = [
      { date: '2026-11-01', itemId: 'a', pieces: 60 }, { date: '2026-11-01', itemId: 'b', pieces: 20 },
      { date: '2026-11-03', itemId: 'a', pieces: 80 }, { date: '2026-11-03', itemId: 'c', pieces: 50 },
      { date: '2026-11-02', itemId: 'a', pieces: 999 }, // not a reported day: ignored
    ];
    const byId = new Map(planByItem('2026-11-01', '2026-11-04', plans, lines, reported, facts).map(r => [r.itemId, r]));
    expect(byId.get('a')).toMatchObject({ plannedAllDays: 60 + 60 + 100 + 100, plannedReportedDays: 160, produced: 140, pct: 87.5 });
    expect(byId.get('b')).toMatchObject({ plannedAllDays: 80, plannedReportedDays: 40, produced: 20, pct: 50 });
    expect(byId.get('c')).toMatchObject({ plannedAllDays: 100, plannedReportedDays: 50, produced: 50, pct: 100 });
    // A plan that is only a total has no products to show.
    expect(planByItem('2026-11-01', '2026-11-04', [{ effectiveFrom: '2026-11-01', dailyPieces: 100 }], [], reported, facts)).toEqual([]);
  });

  it('reports how much of the output has a known weight', () => {
    const m = productionMetrics('2026-11-01', '2026-11-01', [row('2026-11-01', 150, { weightMg: 30_000_000, pww: 50 })], []);
    expect(m.weightKnownMg).toBe(30_000_000);
    expect(m.piecesWithoutWeight).toBe(50);
  });

  const fin = (date: string, inflow: number, outflow: number, transfer = 0) => ({
    date, noActivity: false, inflowTiyn: inflow, outflowTiyn: outflow, opexTiyn: 0, transferTiyn: transfer,
  });

  it('carries the cash balance forward from a dated opening and never sums balances', () => {
    const openings = [{ date: '2026-11-01', amountTiyn: 1_000_00 }];
    const rows = [fin('2026-11-01', 500_00, 200_00, 999_00), fin('2026-11-02', 0, 100_00)];
    const { balance, byDate } = cashBalance('2026-11-02', rows, openings);
    expect(balance.valueTiyn).toBe(1_000_00 + 300_00 - 100_00);
    expect(byDate.get('2026-11-01')).toBe(1_300_00);
  });

  it('makes the balance unknown when a day after the opening is missing', () => {
    const openings = [{ date: '2026-11-01', amountTiyn: 1_000_00 }];
    const { balance } = cashBalance('2026-11-03', [fin('2026-11-01', 1, 0), fin('2026-11-03', 1, 0)], openings);
    expect(balance.valueTiyn).toBeNull();
    expect(balance.reason).toMatch(/1 дн/);
    // The last fully backed balance is still shown, with its date.
    expect(balance.lastKnownDate).toBe('2026-11-01');
    expect(balance.lastKnownTiyn).toBe(1_000_00 + 1);
    expect(cashBalance('2026-11-03', [], []).balance.reason).toMatch(/начальный остаток/);
  });

  it('keeps internal transfers out of inflow and outflow', () => {
    const m = financeMetrics('2026-11-01', '2026-11-01', [fin('2026-11-01', 100, 40, 999)], []);
    expect(m.inflowTiyn).toBe(100);
    expect(m.outflowTiyn).toBe(40);
    expect(m.transferTiyn).toBe(999);
    expect(m.netTiyn).toBe(60);
  });
});

describe('submit rules', () => {
  it('requires complete production data', () => {
    const base = { noActivity: false, note: null, defectPieces: null, rawUsedG: null, lines: [] };
    expect(productionProblems(base, null).length).toBeGreaterThan(0);
    const ok = { ...base, defectPieces: 2, rawUsedG: 45000, lines: [{ id: 'a', itemId: 'i', unit: 'кор.', qty: 5 }] };
    expect(productionProblems(ok, 100)).toEqual([]);
    expect(productionProblems({ ...ok, defectPieces: 101 }, 100)).toContain('Брак не может быть больше выпуска.');
  });

  it('requires payer for inflows and allows opex only on outflows', () => {
    const op = { id: 'a', direction: 'in' as const, amountTiyn: 100, purpose: 'Оплата', counterparty: null, isOpex: true };
    const problems = financeProblems({ noActivity: false, note: null, operations: [op] });
    expect(problems.join(' ')).toMatch(/плательщика/);
    expect(problems.join(' ')).toMatch(/только выплата/);
  });
});

describe('warehouse ledger', () => {
  const flour = { itemId: 'flour', label: 'Мука', minStockG: 500_000 };
  const sugar = { itemId: 'sugar', label: 'Сахар', minStockG: null };
  const mv = (date: string, itemId: string | null, receivedG: number | null, issuedG: number | null, countedG: number | null = null) =>
    ({ date, itemId, receivedG, issuedG, countedG });

  it('is unknown until the first physical count', () => {
    const m = warehouseMetrics('2026-11-01', '2026-11-01', '2026-11-01', [mv('2026-11-01', 'flour', 100_000, 0)], [flour]);
    expect(m.materials[0].stockG).toBeNull();
    expect(m.materials[0].reason).toMatch(/пересчёта/);
    expect(m.receivedG).toBe(100_000);
  });

  it('derives book stock from the count plus movements and reports count discrepancies', () => {
    const moves = [
      mv('2026-11-01', 'flour', null, null, 1_000_000),     // count: 1000 kg
      mv('2026-11-02', 'flour', 200_000, 300_000),           // book 900 kg
      mv('2026-11-03', 'flour', 0, 100_000, 790_000),        // book 800, counted 790 → −10 kg
    ];
    const m = warehouseMetrics('2026-11-01', '2026-11-03', '2026-11-01', moves, [flour]);
    expect(m.materials[0].stockG).toBe(790_000);
    expect(m.discrepancies).toEqual([{ date: '2026-11-03', itemId: 'flour', label: 'Мука', bookG: 800_000, countedG: 790_000, diffG: -10_000 }]);
    expect(m.discrepancyG).toBe(-10_000);
    expect(m.days.map(d => d.stockG)).toEqual([1_000_000, 900_000, 790_000]);
    expect(m.materials[0].belowMin).toBe(false);
  });

  it('loses the book after a day without an approved report, until the next count', () => {
    const moves = [
      mv('2026-11-01', 'flour', null, null, 1_000_000),
      mv('2026-11-03', 'flour', 0, 100_000),
      mv('2026-11-04', 'flour', null, null, 400_000),
    ];
    const m = warehouseMetrics('2026-11-01', '2026-11-04', '2026-11-01', moves, [flour]);
    expect(m.days.map(d => d.stockG)).toEqual([1_000_000, null, null, 400_000]);
    expect(m.discrepancies).toEqual([]); // the count on 4 Nov has no book value to compare with
    expect(m.materials[0].belowMin).toBe(true);
    expect(m.coverage.missingDates).toEqual(['2026-11-02']);
  });

  it('keeps the last known value and the reason when the period ends after a gap', () => {
    const moves = [mv('2026-11-01', 'flour', null, null, 1_000_000), mv('2026-11-01', 'sugar', null, null, 50_000)];
    const m = warehouseMetrics('2026-11-02', '2026-11-02', '2026-11-01', moves, [flour, sugar]);
    expect(m.totalStockG).toBeNull();
    const f = m.materials.find(x => x.itemId === 'flour')!;
    expect(f).toMatchObject({ stockG: null, lastKnownG: 1_000_000, lastKnownDate: '2026-11-01' });
    expect(f.reason).toMatch(/1 дн/);
  });

  it('treats a "no activity" day as a reported day with no movement', () => {
    const moves = [mv('2026-11-01', 'flour', null, null, 1_000_000), mv('2026-11-02', null, null, null)];
    const m = warehouseMetrics('2026-11-01', '2026-11-02', '2026-11-01', moves, [flour]);
    expect(m.materials[0].stockG).toBe(1_000_000);
    expect(m.totalStockG).toBe(1_000_000);
  });

  it('compares raw material issued with what production used on the same days', () => {
    const production = [
      { date: '2026-11-01', reported: true, produced: 1, defect: 0, rawUsedG: 90_000, weightMg: 0, plan: null },
      { date: '2026-11-02', reported: true, produced: 1, defect: 0, rawUsedG: 50_000, weightMg: 0, plan: null },
    ];
    const warehouse = [
      { date: '2026-11-01', reported: true, receivedG: 0, issuedG: 100_000, stockG: null },
      { date: '2026-11-02', reported: false, receivedG: null, issuedG: null, stockG: null },
    ];
    expect(rawMaterialCheck(production, warehouse)).toEqual({ days: 1, issuedG: 100_000, usedG: 90_000, diffG: 10_000 });
  });
});

describe('sales', () => {
  it('separates revenue from cash and keeps missing days unknown', () => {
    const rows = [{ date: '2026-11-02', noActivity: false, pieces: 300, weightMg: 90_000_000, piecesWithoutWeight: 0, revenueTiyn: 450_000_00 }];
    const m = salesMetrics('2026-11-01', '2026-11-02', rows, []);
    expect(m.revenueTiyn).toBe(450_000_00);
    expect(m.soldPieces).toBe(300);
    expect(m.days.map(d => d.revenueTiyn)).toEqual([null, 450_000_00]);
    expect(salesMetrics('2026-11-01', '2026-11-01', [], []).revenueTiyn).toBeNull();
  });

  it('requires quantity and amount on every sale before submitting', () => {
    const problems = salesProblems({ noActivity: false, note: null, lines: [{ id: 'a', itemId: 'i', unit: 'кор.', qty: 2, amountTiyn: null, customer: null }] });
    expect(problems.join(' ')).toMatch(/сумму продажи/);
    expect(warehouseProblems({ noActivity: false, note: null, lines: [
      { id: 'a', itemId: 'm', receivedG: 1, issuedG: null, countedG: null },
      { id: 'b', itemId: 'm', receivedG: null, issuedG: null, countedG: null },
    ] }).join(' ')).toMatch(/уже указан выше/);
  });
});
