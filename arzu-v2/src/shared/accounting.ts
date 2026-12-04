// Accounting views over approved data. One rule per figure, no double counting:
//  * Revenue = approved daily sales (what was sold, not what was paid).
//  * Expenses = the approved monthly accounting report (accrual basis), by article.
//  * Cash flow (ДДС) = approved daily finance operations, by article.
//  * Customer debt = opening debt + sales − payments, matched by customer name.
import { daysInRange } from './dates';
import type { PnlArticle, PnlMonth, Receivable } from './types';

export const monthOf = (date: string) => date.slice(0, 7);
export const monthStart = (month: string) => `${month}-01`;

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function monthsInRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** Normalised counterparty key: case, spaces and quotes do not matter ("ТОО «Магнум»" = "тоо магнум"). */
export function counterpartyKey(name: string): string {
  return name.toLowerCase().replace(/[«»"'“”„]/g, '').replace(/\s+/g, ' ').trim();
}

export interface SalesDayRow { date: string; revenueTiyn: number }
export interface AccrualRow { month: string; status: 'approved' | 'pending'; articleId: string; name: string; kind: 'expense' | 'income'; amountTiyn: number }

export function profitAndLoss(months: string[], today: string, sales: SalesDayRow[], accruals: AccrualRow[]): PnlMonth[] {
  return months.map(month => {
    const last = monthEnd(month) < today ? monthEnd(month) : today;
    const expected = monthStart(month) <= today ? daysInRange(monthStart(month), last).length : 0;
    const monthSales = sales.filter(s => monthOf(s.date) === month);
    const revenue = monthSales.length ? monthSales.reduce((s, r) => s + r.revenueTiyn, 0) : null;
    const lines = accruals.filter(a => a.month === month);
    const status = lines.length ? lines[0].status : 'missing';
    // Only an approved monthly report gives final expenses; a pending one is shown as a preview.
    const expenses = new Map<string, PnlArticle>();
    let otherIncome = 0;
    for (const l of lines) {
      if (l.kind === 'income') { otherIncome += l.amountTiyn; continue; }
      const e = expenses.get(l.articleId) ?? { articleId: l.articleId, name: l.name, amountTiyn: 0 };
      e.amountTiyn += l.amountTiyn;
      expenses.set(l.articleId, e);
    }
    const expensesTotal = lines.length ? [...expenses.values()].reduce((s, e) => s + e.amountTiyn, 0) : null;
    // Profit is final only when the month's expenses are approved AND every day of the
    // month has an approved sales report (a day without sales is an approved "no sales").
    const missingDays = expected - monthSales.length;
    const monthOver = monthEnd(month) < today;
    const incompleteReason = status === 'missing' ? 'Нет месячного отчёта бухгалтерии.'
      : status === 'pending' ? 'Месячный отчёт бухгалтерии ещё не подтверждён.'
        : !monthOver ? 'Месяц ещё не закончился.'
          : missingDays > 0 ? `Нет подтверждённых отчётов продаж за ${missingDays} дн.` : null;
    const profit = incompleteReason === null ? (revenue ?? 0) + otherIncome - (expensesTotal ?? 0) : null;
    return {
      month,
      revenueTiyn: revenue,
      revenueDays: { expected, approved: monthSales.length },
      otherIncomeTiyn: lines.length ? otherIncome : null,
      expensesTiyn: expensesTotal,
      expenses: [...expenses.values()].sort((a, b) => b.amountTiyn - a.amountTiyn),
      accrualStatus: status,
      profitTiyn: profit,
      marginPct: profit !== null && revenue ? Math.round((profit / revenue) * 1000) / 10 : null,
      incompleteReason,
    };
  });
}

export interface PartyMove { name: string; date: string; amountTiyn: number }
export interface PartyInfo { id: string; name: string; bin: string | null; openingDebtTiyn: number; openingDate: string | null }

/** Who owes the company: opening debt + approved sales − approved payments from that customer. */
export function receivables(asOf: string, sales: PartyMove[], payments: PartyMove[], parties: PartyInfo[]): Receivable[] {
  const rows = new Map<string, Receivable & { openingDate: string | null }>();
  const row = (name: string) => {
    const key = counterpartyKey(name);
    if (!rows.has(key)) {
      rows.set(key, {
        key, name, counterpartyId: null, bin: null, openingTiyn: 0, openingDate: null,
        salesTiyn: 0, paidTiyn: 0, debtTiyn: 0, lastSale: null, lastPayment: null,
      });
    }
    return rows.get(key)!;
  };
  for (const p of parties) {
    const r = row(p.name);
    Object.assign(r, { name: p.name, counterpartyId: p.id, bin: p.bin, openingTiyn: p.openingDebtTiyn, openingDate: p.openingDate });
  }
  const counts = (r: { openingDate: string | null }, date: string) => date <= asOf && (!r.openingDate || date >= r.openingDate);
  for (const s of sales) {
    const r = row(s.name);
    if (!counts(r, s.date)) continue;
    r.salesTiyn += s.amountTiyn;
    if (!r.lastSale || s.date > r.lastSale) r.lastSale = s.date;
  }
  for (const p of payments) {
    const r = row(p.name);
    if (!counts(r, p.date)) continue;
    r.paidTiyn += p.amountTiyn;
    if (!r.lastPayment || p.date > r.lastPayment) r.lastPayment = p.date;
  }
  return [...rows.values()]
    .map(({ openingDate: _openingDate, ...r }) => ({ ...r, debtTiyn: r.openingTiyn + r.salesTiyn - r.paidTiyn }))
    .filter(r => r.counterpartyId || r.salesTiyn || r.paidTiyn)
    .sort((a, b) => b.debtTiyn - a.debtTiyn);
}

/** CSV for Excel: UTF-8 with BOM, ";" separator, formula injection neutralised. */
export function toCsv(header: string[], rows: Array<Array<string | number | null>>): string {
  const cell = (v: string | number | null) => {
    if (v === null) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = "'" + s;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [header, ...rows].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
