import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DayFacts, checkReport, usualRange } from '../src/shared/checks';
import { addDays } from '../src/shared/dates';
import { metricsOfItem, usualValue } from '../src/shared/overview';
import type { ItemDays, Metrics, PlanEntry, ReportChecks } from '../src/shared/types';
import { type Client, createHarness, lid, mid } from './harness';

describe('usual day', () => {
  const day = (i: number, extra: Partial<DayFacts> = {}): DayFacts => ({ id: `r${i}`, date: addDays('2026-12-01', i), noActivity: false, pieces: 1000 + i * 10, defect: 10, rawG: 800_000, ...extra });
  const past = Array.from({ length: 10 }, (_, i) => day(i));

  it('needs a week of working days, and one strange day does not widen it', () => {
    expect(usualRange([1, 2, 3, 4, 5, 6])).toBeNull();
    expect(usualRange([...Array(20).fill(100), 9000])).toEqual({ low: 100, high: 100 });
    const few = checkReport('production', day(20, { pieces: 1 }), past.slice(0, 6), null, []);
    expect(few).toMatchObject({ days: 6, enough: false, flags: 0 });
    expect(few.checks.every(c => c.state === 'unknown')).toBe(true);
    // Days without work are not «usual» days.
    expect(checkReport('production', day(20), [...past.slice(0, 6), day(7, { noActivity: true, pieces: null })], null, []).enough).toBe(false);
  });

  it('marks what is far from usual and says nothing about small differences', () => {
    const of = (extra: Partial<DayFacts>, other: number | null = null) => checkReport('production', day(12, extra), past, other, []);
    expect(of({}).flags).toBe(0);
    expect(of({ pieces: 950 }).checks[0].state).toBe('ok'); // a little less
    expect(of({ pieces: 500 }).checks[0].state).toBe('low');
    expect(of({ pieces: 10_500 }).checks[0].state).toBe('high'); // an extra zero
    expect(of({ defect: 65 }).checks[1].state).toBe('high');
    expect(of({ defect: 14 }).checks[1].state).toBe('ok'); // 1,2% instead of 1% is not a remark
    expect(of({ defect: 0 }).checks[1].state).toBe('ok'); // less defect is good news
    expect(of({}, 790_000).flags).toBe(0);
    expect(of({}, 720_000)).toMatchObject({ flags: 1, checks: [{}, {}, { otherG: 720_000 }] });
    expect(checkReport('production', day(12, { noActivity: true }), past, 720_000, [])).toMatchObject({ flags: 0, checks: [] });
  });

  it('does not compare a corrected day with its own earlier version', () => {
    expect(checkReport('production', day(3, { id: 'new' }), past.slice(0, 7), null, []).days).toBe(6);
  });

  it('takes the middle working day as the usual value', () => {
    const of = (...values: Array<number | null>) => values.map((value, i) => ({ date: addDays('2026-12-02', i), value }));
    expect(usualValue('2026-12-01', of(1, 2, 3, null, 0, 4, 5, 6))).toBeNull();
    expect(usualValue('2026-12-01', of(1, 2, 3, null, 0, 4, 5, 6, 7))).toBe(4);
    // The day itself does not count, and neither do days long ago when there are nearer ones.
    expect(usualValue('2026-12-02', of(1000, 1, 2, 3, 4, 5, 6, 7))).toBe(4);
    expect(usualValue('2027-02-15', of(...Array(40).fill(100), ...Array(30).fill(300)))).toBe(300);
  });
});

describe('summary of one product', () => {
  it('keeps gaps, counts a reported day without the product as zero and takes the plan of that day', () => {
    const cov = { expected: 3, approved: 2, missingDates: ['2026-12-03'] };
    const m = {
      from: '2026-12-01', to: '2026-12-03', finance: null, warehouse: null, rawCheck: null,
      production: { coverage: cov, produced: 900, days: [
        { date: '2026-12-01', reported: true, produced: 500, plan: 600 }, { date: '2026-12-02', reported: true, produced: 400, plan: 600 }, { date: '2026-12-03', reported: false, produced: null, plan: 600 }] },
      sales: { coverage: cov, revenueTiyn: 5000, soldPieces: 50, byItem: [], days: [
        { date: '2026-12-01', reported: true, soldPieces: 30, revenueTiyn: 3000 }, { date: '2026-12-02', reported: true, soldPieces: 20, revenueTiyn: 2000 }, { date: '2026-12-03', reported: false, soldPieces: null, revenueTiyn: null }] },
    } as unknown as Metrics;
    const items: ItemDays = {
      items: [], production: [{ date: '2026-12-01', itemId: 'a', pieces: 200 }, { date: '2026-12-02', itemId: 'b', pieces: 400 }],
      sales: [{ date: '2026-12-01', itemId: 'a', pieces: 10, revenueTiyn: 1000 }],
    };
    const line = (dailyPieces: number) => [{ itemId: 'a', label: 'А', dailyPieces, mgPerPiece: null, photo: null }];
    const plans = [{ effectiveFrom: '2026-12-02', lines: line(300) }, { effectiveFrom: '2026-11-01', lines: line(100) }] as unknown as PlanEntry[];
    const one = metricsOfItem(m, items, 'a', plans);
    expect(one.production!.days.map(d => [d.produced, d.plan])).toEqual([[200, 100], [0, 300], [null, 300]]);
    expect(one.production).toMatchObject({ produced: 200, planFactPct: 50 });
    expect(one.sales!.days.map(d => d.revenueTiyn)).toEqual([1000, 0, null]);
    expect(one.sales).toMatchObject({ revenueTiyn: 1000, soldPieces: 10 });
    // A day whose sum was written for everything sold: the money of one product is unknown, not zero.
    items.sales[0].revenueTiyn = null;
    expect(metricsOfItem(m, items, 'a', plans).sales).toMatchObject({ revenueTiyn: null, soldPieces: 10 });
  });
});

describe('review on «Сводка»', () => {
  let h: Awaited<ReturnType<typeof createHarness>>;
  beforeEach(async () => { h = await createHarness(); });
  afterEach(async () => { await h.dispose(); });

  async function team() {
    const director = await h.user('yernar', [{ permission: 'review', dept: '*' }], 'Ернар Отаров');
    const chief = await h.user('chief', [{ permission: 'review', dept: 'production' }], 'Начальник цеха');
    const worker = await h.user('worker', [{ permission: 'enter', dept: 'production' }], 'Асан');
    const sklad = await h.user('sklad', [{ permission: 'enter', dept: 'warehouse' }], 'Бауыржан');
    const sales = await h.user('sales', [{ permission: 'enter', dept: 'sales' }], 'Дана');
    const buh = await h.user('buh', [{ permission: 'view', dept: 'sales' }], 'Гульнара');
    const today: string = (await worker.get('/me')).body.today;
    const item = (await director.post('/items', { kind: 'finished', name: 'Arzu Жайма', variant: '300 г', sku: null, mgPerPiece: 300_000, units: [{ unit: 'кор.', piecesPerUnit: 20 }] })).body;
    const flour = (await director.post('/items', { kind: 'material', name: 'Мука', variant: null, sku: null, mgPerPiece: null, minStockG: 2_000_000, units: [] })).body;
    return { director, chief, worker, sklad, sales, buh, today, item, flour };
  }
  async function send(c: Client, dept: string, date: string, data: unknown) {
    const d = await c.put(`/days/${dept}/${date}/draft`, { baseVersion: 0, clientMutationId: mid(), data });
    expect(d.status).toBe(200);
    const s = await c.post(`/reports/${d.body.id}/submit`, { baseVersion: d.body.version });
    expect(s.status).toBe(200);
    return s.body as { id: string; version: number };
  }
  const made = (itemId: string, qty: number, rawUsedG = 700_000, defectPieces = 10) => ({ noActivity: false, note: null, defectPieces, rawUsedG, lines: [{ id: lid(), itemId, unit: 'кор.', qty }] });
  const moved = (itemId: string, issuedG: number | null, countedG: number | null = null) => ({ noActivity: false, note: null, lines: [{ id: lid(), itemId, receivedG: null, issuedG, countedG }] });

  it('compares waiting reports with approved days, the neighbouring department and the minimum stock', async () => {
    const t = await team();
    for (let i = 9; i >= 2; i--) {
      const date = addDays(t.today, -i);
      const p = await send(t.worker, 'production', date, made(t.item.id, 50));
      const w = await send(t.sklad, 'warehouse', date, moved(t.flour.id, 700_000, i === 9 ? 8_000_000 : null));
      for (const r of [p, w]) expect((await t.director.post(`/reports/${r.id}/approve`, { baseVersion: r.version })).status).toBe(200);
    }
    const y = addDays(t.today, -1);
    const p = await send(t.worker, 'production', y, made(t.item.id, 50, 800_000, 60));
    const w = await send(t.sklad, 'warehouse', y, moved(t.flour.id, 700_000));
    const get = async (c: Client) => (await c.get<ReportChecks[]>('/review-queue/checks')).body;
    const all = await get(t.director);
    const prod = all.find(r => r.id === p.id)!;
    expect(prod).toMatchObject({ days: 8, enough: true, flags: 2 });
    expect(prod.checks.map(c => [c.key, c.state, c.otherG])).toEqual([['pieces', 'ok', null], ['defect', 'high', null], ['raw', 'ok', 700_000]]);
    // 8 000 − 7 × 700 = 3 100 kg on the last approved day, minus this report's 700.
    const stock = all.find(r => r.id === w.id)!;
    expect(stock.checks.map(c => [c.key, c.state, c.otherG])).toEqual([['issued', 'ok', 800_000]]);
    // 3 100 kg at about 700 kg a day.
    expect((await t.director.get(`/warehouse/stock?date=${y}`)).body.materials[0]).toMatchObject({ stockG: 3_100_000, daysLeft: 4 });

    expect((await get(t.chief)).map(r => r.id)).toEqual([p.id]); // only the department this person reviews
    expect(await get(t.worker)).toEqual([]);

    // Issue more than usual: below the minimum if approved.
    await t.director.post(`/reports/${w.id}/return`, { baseVersion: w.version, reason: 'Проверьте выдачу' });
    const day = (await t.sklad.get(`/days/warehouse/${y}`)).body.open;
    const again = await t.sklad.put(`/days/warehouse/${y}/draft`, { baseVersion: day.version, clientMutationId: mid(), data: moved(t.flour.id, 1_200_000) });
    await t.sklad.post(`/reports/${w.id}/submit`, { baseVersion: again.body.version });
    const low = (await get(t.director)).find(r => r.id === w.id)!;
    expect(low.checks.map(c => [c.label, c.state, c.value])).toEqual([['Выдано в цех', 'high', 1_200_000], ['Остаток: Мука', 'min', 1_900_000]]);
  });

  it('takes a fresh decision back, also when it replaced an approved revision', async () => {
    const t = await team();
    const day = addDays(t.today, -1);
    const produced = async () => (await t.director.get(`/metrics?from=${day}&to=${day}`)).body.production.produced;
    const first = await send(t.worker, 'production', day, made(t.item.id, 5));
    const ok = (await t.director.post(`/reports/${first.id}/approve`, { baseVersion: first.version })).body;
    expect(await produced()).toBe(100);
    expect((await t.chief.post(`/reports/${first.id}/undo-review`, { baseVersion: ok.version })).status).toBe(403); // someone else's decision
    expect((await t.worker.post(`/reports/${first.id}/undo-review`, { baseVersion: ok.version })).status).toBe(403);
    expect((await t.director.post(`/reports/${first.id}/undo-review`, { baseVersion: first.version })).status).toBe(409);
    const back = await t.director.post(`/reports/${first.id}/undo-review`, { baseVersion: ok.version });
    expect(back.body).toMatchObject({ status: 'submitted', reviewedByName: null });
    expect(await produced()).toBeNull();
    expect((await t.director.post(`/reports/${first.id}/undo-review`, { baseVersion: back.body.version })).status).toBe(409);
    const ok2 = (await t.director.post(`/reports/${first.id}/approve`, { baseVersion: back.body.version })).body;

    // A correction: undoing its approval brings the previous revision back into the numbers.
    const c = (await t.worker.post(`/days/production/${day}/correction`, { reason: 'Ошиблись в коробках' })).body;
    expect((await t.director.post(`/reports/${first.id}/undo-review`, { baseVersion: ok2.version })).status).toBe(409); // work has begun
    const d2 = (await t.worker.put(`/days/production/${day}/draft`, { baseVersion: c.version, clientMutationId: mid(), data: { ...made(t.item.id, 7), lines: [{ ...c.lines[0], qty: 7 }].map(l => ({ id: l.id, itemId: l.itemId, unit: l.unit, qty: l.qty })) } })).body;
    const s2 = (await t.worker.post(`/reports/${d2.id}/submit`, { baseVersion: d2.version })).body;
    const a2 = (await t.director.post(`/reports/${d2.id}/approve`, { baseVersion: s2.version })).body;
    expect(await produced()).toBe(140);
    expect((await t.director.post(`/reports/${d2.id}/undo-review`, { baseVersion: a2.version })).status).toBe(200);
    expect(await produced()).toBe(100);
    expect((await t.director.get(`/days/production/${day}`)).body).toMatchObject({ approved: { id: first.id }, open: { id: d2.id, status: 'submitted' } });

    // A return can be taken back too, but only for a short time.
    const s3 = (await t.director.get(`/reports/${d2.id}`)).body;
    const r = (await t.director.post(`/reports/${d2.id}/return`, { baseVersion: s3.version, reason: 'Не то количество' })).body;
    await h.db.prepare('UPDATE reports SET reviewed_at = ? WHERE id = ?').bind(new Date(Date.now() - 5 * 60_000).toISOString(), d2.id).run();
    expect((await t.director.post(`/reports/${d2.id}/undo-review`, { baseVersion: r.version })).status).toBe(409);
    await h.db.prepare('UPDATE reports SET reviewed_at = ? WHERE id = ?').bind(new Date().toISOString(), d2.id).run();
    expect((await t.director.post(`/reports/${d2.id}/undo-review`, { baseVersion: r.version })).body).toMatchObject({ status: 'submitted', returnReason: null });
    const log = (await t.director.get(`/days/production/${day}/history`)).body.map((e: { action: string }) => e.action);
    expect(log).toContain('Подтверждение отменено, отчёт снова на проверке');
    expect(log.at(-1)).toBe('Возврат отменён, отчёт снова на проверке');
  });

  it('gives output and sales per product and day only to people who see those numbers', async () => {
    const t = await team();
    const day = addDays(t.today, -1);
    const p = await send(t.worker, 'production', day, made(t.item.id, 5));
    const s = await send(t.sales, 'sales', day, { noActivity: false, note: null, lines: [
      { id: lid(), itemId: t.item.id, unit: 'кор.', qty: 1, amountTiyn: 580_000, customer: 'Магазин' }, { id: lid(), itemId: t.item.id, unit: 'шт.', qty: 5, amountTiyn: 150_000, customer: null }] });
    const url = `/metrics/items?from=${day}&to=${t.today}`;
    expect((await t.director.get(url)).body).toEqual({ items: [], production: [], sales: [] }); // nothing approved yet
    for (const r of [p, s]) await t.director.post(`/reports/${r.id}/approve`, { baseVersion: r.version });
    const items = [{ itemId: t.item.id, label: 'Arzu Жайма · 300 г', photo: null }];
    const sales = [{ date: day, itemId: t.item.id, pieces: 25, revenueTiyn: 730_000 }];
    expect((await t.director.get(url)).body).toEqual({ items, production: [{ date: day, itemId: t.item.id, pieces: 100 }], sales });
    expect((await t.buh.get(url)).body).toEqual({ items, production: [], sales });
    expect((await t.worker.get(url)).status).toBe(403);
    expect((await h.anonymous().get(url)).status).toBe(401);
  });
});
