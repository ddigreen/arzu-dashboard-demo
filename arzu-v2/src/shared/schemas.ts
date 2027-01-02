import { z } from 'zod';
import { DEPTS, type Dept } from './depts';
import { INPUT_UNITS } from './numbers';
export { accountingProblems, financeProblems, productionProblems, salesProblems, warehouseProblems } from './rules';

// Validation messages in Russian everywhere (phone and server).
z.config(z.locales.ru());

const MAX_LINES = 100;
const MAX_INT = Number.MAX_SAFE_INTEGER;

const lineId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'Некорректный идентификатор строки');
const note = z.string().trim().max(2000).nullable();

export const productionDataSchema = z.object({
  noActivity: z.boolean(),
  note,
  defectPieces: z.number().int().min(0).max(MAX_INT).nullable(),
  rawUsedG: z.number().int().min(0).max(MAX_INT).nullable(),
  lines: z.array(z.object({
    id: lineId,
    itemId: z.string().min(1).max(64),
    unit: z.string().min(1).max(16),
    qty: z.number().int().positive('Количество должно быть больше нуля').max(1_000_000_000).nullable(),
    piecesPerUnit: z.number().int().min(1, 'Количество в упаковке должно быть больше нуля').max(1_000_000).nullable().optional(),
  })).max(MAX_LINES, `Не больше ${MAX_LINES} строк`),
});

export const cashOperationSchema = z.object({
  id: lineId,
  direction: z.enum(['in', 'out', 'transfer']),
  amountTiyn: z.number().int().positive('Сумма должна быть больше нуля').max(MAX_INT).nullable(),
  purpose: z.string().trim().max(200),
  counterparty: z.string().trim().max(200).nullable(),
  isOpex: z.boolean(),
  articleId: z.string().min(1).max(64).nullable().optional(),
});

export const financeDataSchema = z.object({
  noActivity: z.boolean(),
  note,
  operations: z.array(cashOperationSchema).max(MAX_LINES, `Не больше ${MAX_LINES} операций`),
});

const grams = z.number().int().min(0).max(MAX_INT).nullable();

export const warehouseDataSchema = z.object({
  noActivity: z.boolean(),
  note,
  lines: z.array(z.object({
    id: lineId,
    itemId: z.string().min(1).max(64),
    receivedG: grams,
    issuedG: grams,
    countedG: grams,
  })).max(MAX_LINES, `Не больше ${MAX_LINES} строк`),
});

export const salesDataSchema = z.object({
  noActivity: z.boolean(),
  note,
  lines: z.array(z.object({
    id: lineId,
    itemId: z.string().min(1).max(64),
    unit: z.string().min(1).max(16),
    qty: z.number().int().positive('Количество должно быть больше нуля').max(1_000_000_000).nullable(),
    amountTiyn: z.number().int().positive('Сумма должна быть больше нуля').max(MAX_INT).nullable(),
    customer: z.string().trim().max(200).nullable(),
  })).max(MAX_LINES, `Не больше ${MAX_LINES} строк`),
});

export const accountingDataSchema = z.object({
  noActivity: z.boolean(),
  note,
  lines: z.array(z.object({
    id: lineId,
    articleId: z.string().min(1).max(64),
    amountTiyn: z.number().int().positive('Сумма должна быть больше нуля').max(MAX_INT).nullable(),
    comment: z.string().trim().max(300).nullable(),
  })).max(MAX_LINES, `Не больше ${MAX_LINES} строк`),
});

export function dataSchemaFor(dept: Dept) {
  if (dept === 'accounting') return accountingDataSchema;
  if (dept === 'production') return productionDataSchema;
  if (dept === 'finance') return financeDataSchema;
  if (dept === 'warehouse') return warehouseDataSchema;
  return salesDataSchema;
}

export const draftBodySchema = z.object({
  baseVersion: z.number().int().min(0),
  clientMutationId: z.string().min(8).max(64),
  data: z.unknown(),
});

export const versionBodySchema = z.object({ baseVersion: z.number().int().min(1) });
export const returnBodySchema = versionBodySchema.extend({
  reason: z.string().trim().min(3, 'Укажите причину возврата').max(500),
});
export const correctionBodySchema = z.object({
  reason: z.string().trim().min(3, 'Укажите причину исправления').max(500),
});

export const itemBodySchema = z.object({
  kind: z.enum(['finished', 'material']),
  name: z.string().trim().min(1, 'Укажите название').max(120),
  variant: z.string().trim().max(40).nullable(),
  sku: z.string().trim().max(40).nullable(),
  mgPerPiece: z.number().int().positive().max(1_000_000_000_000).nullable(),
  minStockG: z.number().int().min(0).max(MAX_INT).nullable().default(null),
  units: z.array(z.object({
    unit: z.enum(INPUT_UNITS),
    piecesPerUnit: z.number().int().min(1).max(1_000_000),
  })).max(5),
});
export const itemUpdateSchema = itemBodySchema.extend({
  baseVersion: z.number().int().min(1),
  status: z.enum(['active', 'archived']),
});

const grantSchema = z.object({
  permission: z.enum(['enter', 'review', 'view', 'admin']),
  dept: z.enum([...DEPTS, '*']),
});
export const userCreateSchema = z.object({
  login: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Логин: 3–40 латинских букв, цифр, точек, дефисов'),
  name: z.string().trim().min(2).max(80),
  /** null: the person sets a password through a one-time link. */
  password: z.string().min(9, 'Пароль не короче 9 символов').max(200).nullable().default(null),
  grants: z.array(grantSchema).max(20),
});
const accessToken = z.string().regex(/^[a-f0-9]{64}$/, 'Ссылка повреждена. Откройте её целиком из сообщения.');
export const accessTokenSchema = z.object({ token: accessToken });
export const forgotSchema = z.object({ login: z.string().trim().min(1, 'Введите логин').max(64) });
export const profilePasswordSchema = z.object({
  current: z.string().min(1, 'Введите текущий пароль').max(200),
  password: z.string().min(9, 'Новый пароль не короче 9 символов').max(200),
});
export const accessPasswordSchema = z.object({
  token: accessToken,
  password: z.string().min(9, 'Пароль не короче 9 символов').max(200),
});
export const userUpdateSchema = z.object({
  baseVersion: z.number().int().min(1),
  login: userCreateSchema.shape.login,
  name: userCreateSchema.shape.name,
  status: z.enum(['active', 'disabled']),
  password: z.string().min(9, 'Пароль не короче 9 символов').max(200).nullable(),
  grants: z.array(grantSchema).max(20),
});

export const planBodySchema = z.object({
  effectiveFrom: z.string(),
  /** A total without products (older plans). Ignored when `lines` is given. */
  dailyPieces: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  /** Products and pieces per day; the total is their sum. An empty list — no plan from this date. */
  lines: z.array(z.object({
    itemId: z.string().min(1).max(80),
    dailyPieces: z.number().int().min(1).max(1_000_000_000),
  })).max(200).optional(),
});
export const openingBodySchema = z.object({
  date: z.string(),
  amountTiyn: z.number().int().min(-MAX_INT).max(MAX_INT),
});

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? issue.message : 'Проверьте данные.';
}

// ---------------- tasks ----------------

export const taskBodySchema = z.object({
  dept: z.enum(DEPTS),
  title: z.string().trim().min(2, 'Опишите задание').max(200),
  note: z.string().trim().max(2000).nullable(),
  startDate: z.string(),
  dueDate: z.string().nullable(),
  assigneeId: z.string().min(1).max(64).nullable(),
  lines: z.array(z.object({
    itemId: z.string().min(1).max(64),
    unit: z.string().min(1).max(16),
    qty: z.number().int().positive('Количество должно быть больше нуля').max(1_000_000_000),
  })).max(50),
  publish: z.boolean(),
});
export const taskUpdateSchema = taskBodySchema.extend({ baseVersion: z.number().int().min(1) });
export const taskStatusSchema = z.object({
  baseVersion: z.number().int().min(1),
  status: z.enum(['draft', 'published', 'done', 'cancelled']),
});

// ---------------- accounting ----------------

export const articleBodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['expense', 'income']),
  status: z.enum(['active', 'archived']),
});
export const articleUpdateSchema = articleBodySchema.extend({ baseVersion: z.number().int().min(1) });

export const counterpartyBodySchema = z.object({
  name: z.string().trim().min(2, 'Укажите название').max(200),
  bin: z.string().trim().regex(/^\d{12}$/, 'БИН/ИИН — 12 цифр').nullable(),
  kind: z.enum(['customer', 'supplier', 'both']),
  openingDebtTiyn: z.number().int().min(-MAX_INT).max(MAX_INT),
  openingDate: z.string().nullable(),
  status: z.enum(['active', 'archived']),
});
export const counterpartyUpdateSchema = counterpartyBodySchema.extend({ baseVersion: z.number().int().min(1) });

export const classifySchema = z.object({ articleId: z.string().min(1).max(64).nullable() });
