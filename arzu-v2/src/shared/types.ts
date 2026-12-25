import type { Dept, Grant } from './depts';

export type ReportStatus = 'draft' | 'submitted' | 'returned' | 'approved' | 'superseded';

export const STATUS_LABEL: Record<ReportStatus, string> = {
  draft: 'Черновик',
  submitted: 'На проверке',
  returned: 'Возвращён',
  approved: 'Подтверждён',
  superseded: 'Заменён исправлением',
};

export interface Me {
  id: string;
  login: string;
  name: string;
  /** Version of the profile photo (shown from /api/avatars/<id>?v=…), null when there is none. */
  avatar: string | null;
  grants: Grant[];
}

export interface ItemUnit {
  unit: string;
  piecesPerUnit: number;
}

export interface Item {
  id: string;
  kind: 'finished' | 'material';
  name: string;
  variant: string | null;
  sku: string | null;
  mgPerPiece: number | null;
  /** Raw materials only: minimum stock in grams. */
  minStockG: number | null;
  status: 'active' | 'archived';
  version: number;
  units: ItemUnit[];
  /** When the photo was last changed (also the cache key of its URL); null — no photo. */
  photo: string | null;
}

/** Line as stored: inputs plus the snapshot taken when the line was added. */
export interface ProductionLine {
  id: string;
  itemId: string;
  itemName: string;
  itemVariant: string | null;
  unit: string;
  piecesPerUnit: number | null;
  qty: number | null;
  pieces: number | null;
  mgPerPiece: number | null;
  weightMg: number | null;
}

/** Raw material movement for one day. Counted = physical count at day end (null = not counted). */
export interface WarehouseLine {
  id: string;
  itemId: string;
  itemName: string;
  itemVariant: string | null;
  receivedG: number | null;
  issuedG: number | null;
  countedG: number | null;
}

/** A sale: same packaging snapshot as production plus the amount of the line. */
export interface SalesLine extends ProductionLine {
  piecesPerUnit: number;
  amountTiyn: number | null;
  customer: string | null;
}

export interface CashOperation {
  id: string;
  direction: 'in' | 'out' | 'transfer';
  amountTiyn: number | null;
  purpose: string;
  counterparty: string | null;
  isOpex: boolean;
  /** Optional expense/income category; the accountant may classify it later. */
  articleId?: string | null;
}

export interface ProductionData {
  noActivity: boolean;
  note: string | null;
  defectPieces: number | null;
  rawUsedG: number | null;
  lines: Array<Pick<ProductionLine, 'id' | 'itemId' | 'unit' | 'qty'> & { piecesPerUnit?: number | null }>;
}

export interface FinanceData {
  noActivity: boolean;
  note: string | null;
  operations: CashOperation[];
}

export interface WarehouseData {
  noActivity: boolean;
  note: string | null;
  lines: Array<Pick<WarehouseLine, 'id' | 'itemId' | 'receivedG' | 'issuedG' | 'countedG'>>;
}

export interface SalesData {
  noActivity: boolean;
  note: string | null;
  lines: Array<Pick<SalesLine, 'id' | 'itemId' | 'unit' | 'qty' | 'amountTiyn' | 'customer'>>;
}

export type DraftData = ProductionData | FinanceData | WarehouseData | SalesData | AccountingData;

export interface ReportTotals {
  /** Production or sales pieces, depending on the department. */
  pieces: number | null;
  weightMg: number | null;
  piecesWithoutWeight: number;
  revenueTiyn: number;
  receivedG: number;
  issuedG: number;
  countedLines: number;
  expenseTiyn: number;
  otherIncomeTiyn: number;
  inflowTiyn: number;
  outflowTiyn: number;
  opexTiyn: number;
  transferTiyn: number;
}

export interface Report {
  id: string;
  dept: Dept;
  date: string;
  revisionNo: number;
  supersedesId: string | null;
  status: ReportStatus;
  version: number;
  lastClientMutation: string | null;
  noActivity: boolean;
  note: string | null;
  defectPieces: number | null;
  rawUsedG: number | null;
  correctionReason: string | null;
  returnReason: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  lines: ProductionLine[];
  operations: CashOperation[];
  warehouseLines: WarehouseLine[];
  salesLines: SalesLine[];
  accountingLines: AccountingLine[];
  totals: ReportTotals;
  /** Photos of documents (invoices, delivery notes) attached to this report. */
  photos: ReportPhoto[];
}

export interface ReportPhoto {
  id: string;
  size: number;
  createdAt: string;
}

/** "Кто не сдал отчёт": how far each daily department got for one date. */
export interface DayStatus {
  date: string;
  depts: Array<{
    dept: Dept;
    status: 'missing' | 'draft' | 'submitted' | 'returned' | 'approved';
    noActivity: boolean;
    author: string | null;
    updatedAt: string | null;
    /** Active people who enter this department's report. */
    responsible: string[];
  }>;
}

/**
 * How far each daily department got on every day of a period: the director's «Отчёты по дням» and the
 * row of days in the employee's window. Only days that have a report are listed.
 */
export interface CalendarDay {
  date: string;
  status: 'draft' | 'submitted' | 'returned' | 'approved';
  noActivity: boolean;
  /** An unfinished correction next to the approved report. */
  correction: 'draft' | 'submitted' | 'returned' | null;
}

export interface ReportCalendar {
  from: string;
  to: string;
  depts: Array<{ dept: Dept; days: CalendarDay[] }>;
}

/** Hints for filling in one day: the plan in force and what the neighbouring department reported. */
export interface DayContext {
  plan: { dailyPieces: number; lines: PlanLine[] } | null;
  /** For production: raw material the warehouse says it issued to the shop floor that day. */
  issued: { grams: number; approved: boolean } | null;
  /** For the warehouse: raw material production says it used that day. */
  used: { grams: number; approved: boolean } | null;
}

/** What the daily form needs for one department and date. */
export interface DayView {
  dept: Dept;
  date: string;
  today: string;
  open: Report | null;
  approved: Report | null;
}

export interface ReportSummary {
  id: string;
  dept: Dept;
  date: string;
  revisionNo: number;
  status: ReportStatus;
  /** For approving from the list without opening the report. */
  version: number;
  noActivity: boolean;
  submittedByName: string | null;
  submittedAt: string | null;
  updatedAt: string;
  totals: ReportTotals;
}

/** One number of a waiting report next to what is usual for this department. */
export interface ReportCheck {
  key: string;
  label: string;
  /** pieces — штуки, pct — percent, kg — grams, money — tiyn. */
  kind: 'pieces' | 'pct' | 'kg' | 'money';
  value: number;
  /** The usual range; for stock `low` is the minimum set in the catalog. */
  low: number | null;
  high: number | null;
  /** unknown — too few approved days to compare with; min — stock below its minimum. */
  state: 'ok' | 'high' | 'low' | 'min' | 'unknown';
  /** Raw material by the neighbouring department's report for the same day, when the two differ noticeably. */
  otherG: number | null;
}

export interface ReportChecks {
  /** Report id. */
  id: string;
  /** Approved working days the usual level is taken from. */
  days: number;
  enough: boolean;
  checks: ReportCheck[];
  flags: number;
}

/** Output and sales per product and day (approved reports only), for «Сводка» of one product. */
export interface ItemDays {
  items: Array<{ itemId: string; label: string; photo: string | null }>;
  production: Array<{ date: string; itemId: string; pieces: number }>;
  /** Revenue is null when a line of that day has no sum of its own. */
  sales: Array<{ date: string; itemId: string; pieces: number; revenueTiyn: number | null }>;
}

export interface HistoryEvent {
  id: string;
  at: string;
  actorName: string | null;
  action: string;
  detail: string | null;
}

export interface Coverage {
  expected: number;
  approved: number;
  missingDates: string[];
}

export interface ProductionDay {
  date: string;
  reported: boolean;
  produced: number | null;
  defect: number | null;
  rawUsedG: number | null;
  weightMg: number | null;
  plan: number | null;
}

export interface ProductionMetrics {
  coverage: Coverage;
  produced: number | null;
  defect: number | null;
  defectRatePct: number | null;
  rawUsedG: number | null;
  weightKnownMg: number | null;
  piecesWithoutWeight: number;
  planAllDays: number | null;
  planReportedDays: number | null;
  planFactPct: number | null;
  /** Plan by product (only when the plan names products). */
  planByItem: PlanItemProgress[];
  days: ProductionDay[];
}

export interface FinanceDay {
  date: string;
  reported: boolean;
  inflow: number | null;
  outflow: number | null;
  balance: number | null;
}

export interface CashBalance {
  valueTiyn: number | null;
  asOf: string;
  openingDate: string | null;
  reason: string | null;
  /** Last balance that is fully backed by approved reports (end of that day). */
  lastKnownTiyn: number | null;
  lastKnownDate: string | null;
}

export interface FinanceMetrics {
  coverage: Coverage;
  inflowTiyn: number | null;
  outflowTiyn: number | null;
  opexTiyn: number | null;
  transferTiyn: number | null;
  netTiyn: number | null;
  balance: CashBalance;
  days: FinanceDay[];
}

export interface SalesDay {
  date: string;
  reported: boolean;
  soldPieces: number | null;
  revenueTiyn: number | null;
}

export interface SalesByItem {
  itemId: string;
  label: string;
  pieces: number;
  weightMg: number | null;
  revenueTiyn: number;
  /** Pieces sold on lines without a sum (days moved from v17 with one revenue sum per day). */
  unpricedPieces: number;
  /** Average price per piece over lines that have both a quantity and a sum. */
  priceTiyn: number | null;
  /** Version of the product photo, null when there is none. */
  photo: string | null;
}

export interface SalesMetrics {
  coverage: Coverage;
  soldPieces: number | null;
  soldWeightMg: number | null;
  piecesWithoutWeight: number;
  revenueTiyn: number | null;
  days: SalesDay[];
  byItem: SalesByItem[];
}

export interface MaterialStock {
  itemId: string;
  label: string;
  stockG: number | null;
  lastKnownG: number | null;
  lastKnownDate: string | null;
  minStockG: number | null;
  belowMin: boolean | null;
  reason: string | null;
  /** Days the stock lasts at the pace of the last 30 days; only from /warehouse/stock, null while unknown. */
  daysLeft?: number | null;
}

export interface StockDiscrepancy {
  date: string;
  itemId: string;
  label: string;
  bookG: number;
  countedG: number;
  diffG: number;
}

export interface WarehouseDay {
  date: string;
  reported: boolean;
  receivedG: number | null;
  issuedG: number | null;
  stockG: number | null;
}

export interface WarehouseMetrics {
  coverage: Coverage;
  receivedG: number | null;
  issuedG: number | null;
  discrepancyG: number | null;
  discrepancies: StockDiscrepancy[];
  materials: MaterialStock[];
  totalStockG: number | null;
  days: WarehouseDay[];
}

/** Raw material issued by the warehouse vs used according to production, same days only. */
export interface RawCheck {
  days: number;
  issuedG: number;
  usedG: number;
  diffG: number;
}

export interface Metrics {
  from: string;
  to: string;
  production: ProductionMetrics | null;
  finance: FinanceMetrics | null;
  sales: SalesMetrics | null;
  warehouse: WarehouseMetrics | null;
  rawCheck: RawCheck | null;
}

export interface PlanLine {
  itemId: string;
  /** Current catalog name and pack size. */
  label: string;
  dailyPieces: number;
  mgPerPiece: number | null;
  photo: string | null;
}

export interface PlanEntry {
  effectiveFrom: string;
  /** The day's total: the sum of `lines`, or a total without products. Null — no plan. */
  dailyPieces: number | null;
  lines: PlanLine[];
  setByName: string | null;
  setAt: string;
}

/** One product of the plan over a period: planned on all days, on days with an approved report, and made. */
export interface PlanItemProgress {
  itemId: string;
  label: string;
  photo: string | null;
  plannedAllDays: number;
  plannedReportedDays: number;
  produced: number;
  pct: number | null;
}

export interface CashOpening {
  date: string;
  amountTiyn: number;
  setByName: string | null;
  setAt: string;
}

export interface UserRecord {
  id: string;
  login: string;
  name: string;
  status: 'active' | 'disabled';
  version: number;
  /** False for people moved from v17 without a password: the administrator sets one. */
  hasPassword: boolean;
  avatar: string | null;
  /** "Забыли пароль?": when the person asked for a new link, null if they did not. */
  resetRequestedAt: string | null;
  grants: Grant[];
}

/** One-time link to set a password; the token is shown once and only its hash is stored. */
export interface AccessLink {
  token: string;
  expiresAt: number;
  name: string;
  login: string;
}

export interface Reminder { dept: Dept; status: 'missing' | 'draft' | 'returned' }

export interface Pulse {
  queue: number;
  changedAt: string | null;
  /** "Забыли пароль?" requests waiting for the director or the administrator. */
  requests: number;
  /** The company's date now: a page left open overnight learns that a new day has begun. */
  today: string;
  /** The employee's own daily reports for today that are not sent yet or were returned. */
  reminders: Reminder[];
}

// ---------------- tasks ----------------

export type TaskStatus = 'draft' | 'published' | 'done' | 'cancelled';

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  draft: 'Черновик',
  published: 'В работе',
  done: 'Выполнено',
  cancelled: 'Отменено',
};

export interface TaskLine {
  id: string;
  itemId: string;
  itemName: string;
  itemVariant: string | null;
  unit: string;
  piecesPerUnit: number;
  qty: number;
  pieces: number;
  /** Output counted towards this line from approved reports. */
  doneApprovedPieces: number;
  /** Output from reports that are not approved yet. */
  donePendingPieces: number;
}

export interface Task {
  id: string;
  dept: Dept;
  title: string;
  note: string | null;
  startDate: string;
  dueDate: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  status: TaskStatus;
  version: number;
  createdByName: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  closedByName: string | null;
  lines: TaskLine[];
  overdue: boolean;
  /** All lines fully covered by approved output. */
  complete: boolean;
}

// ---------------- accounting ----------------

export interface Article {
  id: string;
  name: string;
  kind: 'expense' | 'income';
  status: 'active' | 'archived';
  position: number;
  version: number;
}

export interface AccountingLine {
  id: string;
  articleId: string;
  articleName: string;
  articleKind: 'expense' | 'income';
  amountTiyn: number | null;
  comment: string | null;
}

export interface AccountingData {
  noActivity: boolean;
  note: string | null;
  lines: Array<Pick<AccountingLine, 'id' | 'articleId' | 'amountTiyn' | 'comment'>>;
}

export interface Counterparty {
  id: string;
  name: string;
  bin: string | null;
  kind: 'customer' | 'supplier' | 'both';
  openingDebtTiyn: number;
  openingDate: string | null;
  status: 'active' | 'archived';
  version: number;
}

export interface PnlArticle { articleId: string; name: string; amountTiyn: number }

export interface PnlMonth {
  month: string;
  revenueTiyn: number | null;
  revenueDays: { expected: number; approved: number };
  otherIncomeTiyn: number | null;
  expensesTiyn: number | null;
  expenses: PnlArticle[];
  /** approved = expenses are final; pending = report not approved yet; missing = no report. */
  accrualStatus: 'approved' | 'pending' | 'missing';
  profitTiyn: number | null;
  marginPct: number | null;
  /** Why profit is not shown yet (missing sales days, monthly report not approved). */
  incompleteReason: string | null;
}

export interface CashflowArticle { articleId: string | null; name: string; inflowTiyn: number; outflowTiyn: number }

export interface CashflowOperation {
  reportId: string;
  opId: string;
  date: string;
  direction: 'in' | 'out' | 'transfer';
  amountTiyn: number;
  purpose: string;
  counterparty: string | null;
  articleId: string | null;
}

export interface Cashflow {
  month: string;
  openingTiyn: number | null;
  closingTiyn: number | null;
  balanceReason: string | null;
  inflowTiyn: number;
  outflowTiyn: number;
  daysApproved: number;
  daysExpected: number;
  byArticle: CashflowArticle[];
  operations: CashflowOperation[];
}

export interface Receivable {
  key: string;
  name: string;
  counterpartyId: string | null;
  bin: string | null;
  openingTiyn: number;
  salesTiyn: number;
  paidTiyn: number;
  debtTiyn: number;
  lastSale: string | null;
  lastPayment: string | null;
}
