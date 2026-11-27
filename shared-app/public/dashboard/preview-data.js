(function () {
  "use strict";
  const key = "arzu:chart-preview:v1";
  const settings = Object.freeze({dailyPlan: 1500, defectLimit: 3, stockMin: 12000});
  const cache = new Map();
  function read() {
    try { return window.localStorage.getItem(key) !== "off"; } catch { return true; }
  }
  function write(enabled) {
    try { window.localStorage.setItem(key, enabled ? "on" : "off"); } catch { /* Optional display preference only. */ }
  }
  function reports(today) {
    if (cache.has(today)) return cache.get(today);
    const end = Date.parse(today + "T12:00:00Z");
    if (!Number.isFinite(end)) return [];
    const result = [], dayMs = 86400000;
    let stock = 18000;
    for (let i = 0; i < 62; i++) {
      const date = new Date(end - (61-i)*dayMs).toISOString().slice(0,10);
      const wave = Math.sin(i*.63), output = Math.round(1430 + wave*175 + i*2.7);
      const defects = Math.round(output * (.014 + (1+Math.sin(i*.37))*.005));
      const raw = Math.round(output*.46), received = i%3===0 ? 2300 + (i%4)*100 : 0;
      stock += received - raw;
      const units = Math.round(output*(.83 + .1*Math.cos(i*.41)));
      const revenue = units*(2050+(i%5)*30), cost = Math.round(revenue*.64);
      const receipts = Math.round((revenue*(.79+.17*Math.sin(i*.48))+240000)/1000)*1000;
      const payments = Math.round((1350000+270000*Math.sin(i*.32)+(i%7===2?670000:0))/1000)*1000;
      const values = {
        production: {output, defects, raw},
        warehouse: {stock, received, issued: raw},
        sales: {units, revenue, cost},
        finance: {receipts, payments, opex: Math.round(payments*.28), transfers: i%6===0?300000:0},
      };
      const byProduct = total => {
        const first = Math.round(total * .61);
        return Object.freeze([
          Object.freeze({id: "demo-a", itemId: "demo-a", name: "Демо · Жайма 300 г", code: "DEMO-A", unit: "ед.", quantity: first,
            package: Object.freeze({inputUnit:"ед.", piecesPerUnit:1, gramsPerPiece:300})}),
          Object.freeze({id: "demo-b", itemId: "demo-b", name: "Демо · Макароны 450 г", code: "DEMO-B", unit: "ед.", quantity: total - first,
            package: Object.freeze({inputUnit:"ед.", piecesPerUnit:1, gramsPerPiece:450})}),
        ]);
      };
      const details = {
        production: Object.freeze({products: byProduct(output)}),
        sales: Object.freeze({products: byProduct(units)}),
        finance: Object.freeze({cash: Object.freeze([
          Object.freeze({id: "demo-in", direction: "receipt", amount: receipts, purpose: "Демо · оплата продукции", party: "Демо · покупатель"}),
          Object.freeze({id: "demo-out", direction: "payment", amount: payments, purpose: "Демо · оплата поставки сырья", party: "Демо · поставщик"}),
        ])}),
      };
      for (const dept of Object.keys(values)) result.push(Object.freeze({
        id: `preview-${dept}-${date}`, demo: true, dept, date, status: "approved", version: 1,
        author: "Демонстрационный сотрудник", authorId: "preview", noOperations: false,
        comment: "Синтетическая запись для показа интерфейса. Не является отчётом компании и не хранится в рабочей базе.",
        values: Object.freeze(values[dept]), files: Object.freeze([]),
        ...(details[dept] ? {details: details[dept]} : {}),
        createdAt: date+"T13:00:00Z",
        history: Object.freeze([{action: "Демонстрационная запись для графиков", actor: "Деморежим", at: date+"T13:00:00Z"}]),
      }));
    }
    const frozen = Object.freeze(result); cache.set(today, frozen); return frozen;
  }
  window.ARZUPreview = Object.freeze({read, write, reports, settings});
})();
