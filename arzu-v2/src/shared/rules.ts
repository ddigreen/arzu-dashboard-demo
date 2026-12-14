import type { AccountingData, FinanceData, ProductionData, SalesData, WarehouseData } from './types';

/** Completeness rules checked on submit, on the phone and on the server alike. */
export function productionProblems(data: ProductionData, totalPieces: number | null): string[] {
  const problems: string[] = [];
  if (data.noActivity) {
    if (data.lines.length) problems.push('Отмечено «выпуска не было», но есть строки продукции. Удалите их или снимите отметку.');
    if (data.defectPieces) problems.push('В день без выпуска брак должен быть 0.');
    return problems;
  }
  if (!data.lines.length) problems.push('Добавьте хотя бы одну позицию или отметьте, что выпуска не было.');
  data.lines.forEach((line, i) => {
    if (line.qty === null) problems.push(`Строка ${i + 1}: укажите количество.`);
    if ((line.unit === 'кор.' || line.unit === 'гофр.') && line.piecesPerUnit !== undefined && (line.piecesPerUnit === null || line.piecesPerUnit < 1 || line.piecesPerUnit > 1_000_000)) {
      problems.push(`Строка ${i + 1}: укажите от 1 до 1 000 000 ${line.unit === 'гофр.' ? 'коробок в гофрокартоне' : 'штук в коробке'}.`);
    }
  });
  if (data.defectPieces === null) problems.push('Укажите брак (0, если брака не было).');
  if (data.rawUsedG === null) problems.push('Укажите расход сырья, кг (0, если не расходовали).');
  if (data.defectPieces !== null && totalPieces !== null && data.defectPieces > totalPieces) {
    problems.push('Брак не может быть больше выпуска.');
  }
  return problems;
}

export function financeProblems(data: FinanceData): string[] {
  const problems: string[] = [];
  if (data.noActivity) {
    if (data.operations.length) problems.push('Отмечено «движений денег не было», но есть операции. Удалите их или снимите отметку.');
    return problems;
  }
  if (!data.operations.length) problems.push('Добавьте хотя бы одну операцию или отметьте, что движений не было.');
  data.operations.forEach((op, i) => {
    const n = `Операция ${i + 1}`;
    if (op.amountTiyn === null) problems.push(`${n}: укажите сумму.`);
    if (!op.purpose.trim()) problems.push(`${n}: укажите назначение.`);
    if (op.direction === 'in' && !op.counterparty?.trim()) problems.push(`${n}: укажите плательщика.`);
    if (op.isOpex && op.direction !== 'out') problems.push(`${n}: операционным расходом может быть только выплата.`);
  });
  return problems;
}

export function warehouseProblems(data: WarehouseData): string[] {
  const problems: string[] = [];
  if (data.noActivity) {
    if (data.lines.length) problems.push('Отмечено «движений не было», но есть строки. Удалите их или снимите отметку.');
    return problems;
  }
  if (!data.lines.length) problems.push('Добавьте хотя бы один материал или отметьте, что движений не было.');
  const seen = new Set<string>();
  data.lines.forEach((l, i) => {
    if (!l.itemId) problems.push(`Строка ${i + 1}: выберите материал.`);
    else if (seen.has(l.itemId)) problems.push(`Строка ${i + 1}: материал уже указан выше — объедините строки.`);
    seen.add(l.itemId);
    if (l.receivedG === null && l.issuedG === null && l.countedG === null) {
      problems.push(`Строка ${i + 1}: укажите приход, выдачу или фактический остаток.`);
    }
  });
  return problems;
}

export function salesProblems(data: SalesData): string[] {
  const problems: string[] = [];
  if (data.noActivity) {
    if (data.lines.length) problems.push('Отмечено «продаж не было», но есть строки. Удалите их или снимите отметку.');
    return problems;
  }
  if (!data.lines.length) problems.push('Добавьте хотя бы одну продажу или отметьте, что продаж не было.');
  data.lines.forEach((l, i) => {
    if (l.qty === null) problems.push(`Строка ${i + 1}: укажите количество.`);
    if (l.amountTiyn === null) problems.push(`Строка ${i + 1}: укажите сумму продажи.`);
  });
  return problems;
}

export function accountingProblems(data: AccountingData): string[] {
  const problems: string[] = [];
  if (data.noActivity) {
    if (data.lines.length) problems.push('Отмечено «начислений не было», но есть строки. Удалите их или снимите отметку.');
    return problems;
  }
  if (!data.lines.length) problems.push('Добавьте хотя бы одну статью или отметьте, что начислений не было.');
  data.lines.forEach((l, i) => {
    if (!l.articleId) problems.push(`Строка ${i + 1}: выберите статью.`);
    if (l.amountTiyn === null) problems.push(`Строка ${i + 1}: укажите сумму.`);
  });
  return problems;
}
