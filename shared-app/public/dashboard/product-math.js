(function () {
  "use strict";
  // Shared immutable rules for Worker validation and browser previews.
  const inputUnits = ["ед.", "шт.", "уп.", "кор.", "меш."];
  const MAX_UNITS = 1e12;
  const MAX_MASS = Number.MAX_SAFE_INTEGER;
  const fail = message => { throw new Error(message); };
  const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
  function packaging(value, legacyUnit = "ед.") {
    if (value === undefined) return {inputUnit: inputUnits.includes(legacyUnit) ? legacyUnit : "ед.", piecesPerUnit: 1, gramsPerPiece: null};
    if (!plain(value) || !inputUnits.includes(value.inputUnit)) fail("Выберите единицу ввода продукции.");
    if (!Number.isSafeInteger(value.piecesPerUnit) || value.piecesPerUnit < 1 || value.piecesPerUnit > 1e6) {
      fail("Количество штук в единице ввода должно быть целым числом от 1 до 1 000 000.");
    }
    const grams = value.gramsPerPiece;
    if (grams !== null && (typeof grams !== "number" || !Number.isFinite(grams) || grams <= 0 ||
      grams > 1e9 || Math.round(grams * 1000) / 1000 !== grams)) {
      fail("Масса одной штуки должна быть больше нуля, не более трёх знаков после запятой в граммах. Для неизвестной массы включите отдельную отметку.");
    }
    return {inputUnit: value.inputUnit, piecesPerUnit: value.piecesPerUnit, gramsPerPiece: grams};
  }
  function calculate(quantity, pack) {
    const p = packaging(pack);
    if (quantity === null || quantity === undefined) return {baseUnits: null, massMg: null};
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > MAX_UNITS) fail("Укажите целое неотрицательное количество продукции.");
    const pieces = BigInt(quantity) * BigInt(p.piecesPerUnit);
    if (pieces > BigInt(MAX_UNITS)) fail("Итог продукции превышает допустимое количество.");
    const mass = p.gramsPerPiece === null ? null : pieces * BigInt(Math.round(p.gramsPerPiece * 1000));
    if (mass !== null && mass > BigInt(MAX_MASS)) fail("Итоговая масса слишком велика для точного расчёта. Проверьте количество и фасовку.");
    return {baseUnits: Number(pieces), massMg: pieces === 0n ? 0 : mass === null ? null : Number(mass)};
  }
  function gramsFrom(value, unit) {
    if (!["g", "kg"].includes(unit) || typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      fail("Укажите положительную массу в граммах или килограммах.");
    }
    const scale = unit === "kg" ? 1e6 : 1000;
    const mg = Math.round(value * scale);
    if (!Number.isSafeInteger(mg) || mg / scale !== value) fail("Масса должна быть точной до 0,001 г (0,000001 кг).");
    return packaging({inputUnit:"ед.", piecesPerUnit:1, gramsPerPiece:mg / 1000}).gramsPerPiece;
  }
  function rowPackage(row) { return packaging(row.package, row.unit); }
  function rowValue(row) { return calculate(row.quantity, rowPackage(row)); }
  function sum(items) {
    let pieces = 0n, mass = 0n, knownLines = 0, totalLines = 0;
    for (const item of items) {
      totalLines += 1;
      if (item.baseUnits !== null) pieces += BigInt(item.baseUnits);
      if (item.massMg !== null) { mass += BigInt(item.massMg); knownLines += 1; }
    }
    if (pieces > BigInt(Number.MAX_SAFE_INTEGER) || mass > BigInt(MAX_MASS)) fail("Объём периода слишком велик для точного расчёта. Сократите период.");
    return {baseUnits: Number(pieces), massMg: knownLines ? Number(mass) : null,
      kg: knownLines ? Number(mass) / 1e6 : null, knownLines, totalLines,
      completeMass: totalLines > 0 && knownLines === totalLines};
  }
  function summarizeRows(rows) { return sum(rows.map(rowValue)); }
  function summarizeReports(reports, dept) {
    const field = dept === "sales" ? "units" : "output";
    const entries = reports.filter(r => r.dept === dept && r.status === "approved");
    const values = entries.flatMap(report => {
      if (Array.isArray(report.details?.products) && report.details.products.length) return report.details.products.map(rowValue);
      const count = report.values?.[field];
      return [{baseUnits: typeof count === "number" ? count : null,
        massMg: report.noOperations || count === 0 ? 0 : null}];
    });
    return {...sum(values), reports: entries.length};
  }
  const root = typeof window === "object" ? window : globalThis;
  root.ARZUProductMath = Object.freeze({inputUnits: Object.freeze(inputUnits), packaging, calculate, gramsFrom, rowPackage, rowValue, summarizeRows, summarizeReports});
})();
