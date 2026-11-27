(function () {
  "use strict";
  const e = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
  const number = (value, precision = 0) => typeof value === "number" && Number.isFinite(value) ?
    new Intl.NumberFormat("ru-RU", {maximumFractionDigits: precision}).format(value) : "—";
  const day = (value) => String(value).split("-").reverse().join(".");
  const options = (choices, current) => choices.map(([value, title]) => `<option value="${e(value)}" ${current === value ? "selected" : ""}>${e(title)}</option>`).join("");
  const activeProducts = (catalog = []) => catalog.filter(x => x.kind === "finished" && x.status === "active");
  const kinds = [["finished", "Готовая продукция"], ["material", "Сырьё и материалы"]];
  const materialUnits = ["кг", "г", "т", "л", "мл", "шт.", "ед.", "уп.", "кор.", "м"];
  const directions = [["receipt", "Поступление"], ["payment", "Выплата"]];
  const math = () => window.ARZUProductMath;
  function packageText(pack) {
    const p = math().packaging(pack);
    return `${p.inputUnit} · ${number(p.piecesPerUnit)} шт./ед. ввода · ${p.gramsPerPiece === null ? "масса неизвестна" : number(p.gramsPerPiece, 3) + " г/шт."}`;
  }
  const itemLabel = item => item.name + (item.code ? " · " + item.code : "") + (item.package ?
    " · " + (item.package.gramsPerPiece === null ? "вес не задан" : number(item.package.gramsPerPiece, 3) + " г/шт.") +
    (item.package.piecesPerUnit > 1 ? " · " + item.package.piecesPerUnit + " шт. в " + item.package.inputUnit : "") : "");
  const directionLabel = direction => direction === "receipt" ? "Поступление" : "Выплата";
  const approved = reports => reports.filter(r => r.status === "approved");
  const empty = text => `<p class="operations-empty">${e(text)}</p>`;
  const heading = (title, topic) => `<div class="block-title"><h2>${e(title)}</h2>${window.ARZUHelp?.button(topic) || ""}</div>`;
  const recordButton = (r, label = "Отчёт") => `<button type="button" class="btn text small" data-action="report" data-id="${e(r.id)}">${e(label)}</button>`;
  const table = (title, heads, body) => `<div class="table-container operations-table" tabindex="0" role="region" aria-label="${e(title)}"><table><thead><tr>${heads.map(x => `<th scope="col">${e(x)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;

  function formKind(dept, report, catalog, locked) {
    if (Array.isArray(report?.details?.products)) return "products";
    if (Array.isArray(report?.details?.cash)) return "cash";
    if (locked) return "";
    if (dept === "finance") return (report?.values?.receipts > 0 || report?.values?.payments > 0) ? "" : "cash";
    if (["production", "sales"].includes(dept) &&
      !(report?.values?.[dept === "production" ? "output" : "units"] > 0)) return "products";
    return "";
  }
  function derivedField(kind, dept, key) {
    return kind === "cash" ? ["receipts", "payments"].includes(key) :
      kind === "products" && key === (dept === "production" ? "output" : "units");
  }
  function input(label, key, value, attributes = "") {
    return `<label class="field"><span>${label}</span><input data-op="${key}" value="${e(value)}" ${attributes}></label>`;
  }
  function editorRow(kind, row, catalog, locked = false) {
    const remove = locked ? "" : '<button type="button" class="btn text small op-remove" data-action="remove-operation" aria-label="Удалить строку">Удалить</button>';
    if (kind === "products") {
      const list = activeProducts(catalog).sort((a, b) => a.name.localeCompare(b.name, "ru"));
      const selected = list.find(item => item.id === row.itemId);
      const historic = row.itemId && !selected ? [[row.itemId, (row.name || "Позиция") + " · архив"]] : [];
      const stored = row.itemId && Object.prototype.hasOwnProperty.call(row, "name");
      const pack = stored ? math().rowPackage(row) : math().packaging(selected?.package);
      return `<div class="operation-row product-row" data-operation="${e(row.id)}" data-package-item="${e(row.itemId || "")}" data-package="${e(JSON.stringify(pack))}"><label class="field"><span>Позиция продукции</span><select data-op="itemId" required>${options([["","Выберите продукцию"], ...list.map(item => [item.id, itemLabel(item)]), ...historic], row.itemId || "")}</select></label>${input('<span data-quantity-label>Количество, ' + e(pack.inputUnit) + '</span>', "quantity", row.quantity, 'type="number" inputmode="numeric" min="1" max="1000000000000" step="1" required')}${remove}<div class="product-conversion" aria-live="polite"></div><button type="button" class="btn text small product-create" data-action="catalog-inline">+ Новая продукция</button><button type="button" class="btn text small package-refresh" data-action="refresh-package" hidden>Применить актуальную фасовку</button></div>`;
    }
    return `<div class="operation-row cash-row" data-operation="${e(row.id)}"><label class="field"><span>Вид операции</span><select data-op="direction">${options(directions, row.direction || "receipt")}</select></label>${input("Сумма, ₸", "amount", row.amount, 'type="number" inputmode="decimal" min="0.01" max="1000000000000" step="0.01" required')}${input("Назначение", "purpose", row.purpose, 'maxlength="240" placeholder="Например, оплата продукции" required')}${input('<span data-party-label>' + (row.direction === "payment" ? "Получатель (необязательно)" : "Плательщик") + "</span>", "party", row.party, 'maxlength="140"' + (row.direction === "payment" ? "" : " required"))}${remove}</div>`;
  }
  function editor(kind, report, catalog) {
    if (!kind) return "";
    const cash = kind === "cash";
    const entries = report?.details?.[kind] || [];
    return `<fieldset class="operations-editor" data-operations-kind="${kind}" ${report?.noOperations ? "disabled" : ""}><legend>${cash ? "Денежные операции за день" : "Детализация по продукции"}</legend><p class="section-desc">${cash ? "Внесите каждое поступление и выплату отдельно. Итоги пересчитаются автоматически." : "Укажите количество в единицах ввода позиции: пачках, коробках или штуках. Итог в штуках и килограммах считается по её фасовке. Брак выше указывается в базовых единицах продукции."}</p><div class="operation-list">${entries.map(row => editorRow(kind, row, catalog)).join("")}</div><p class="operations-empty" data-operations-empty ${entries.length ? "hidden" : ""}>${cash ? "Операций пока нет." : "Позиции пока не добавлены. Если нужной продукции нет в справочнике, создайте её ниже."}</p><div class="operations-actions">${cash ? '<button type="button" class="btn small" data-action="add-operation" data-direction="receipt">+ Поступление</button><button type="button" class="btn small" data-action="add-operation" data-direction="payment">+ Выплата</button>' : '<button type="button" class="btn small" data-action="add-operation">+ Добавить позицию</button><button type="button" class="btn small" data-action="catalog-inline">+ Новая продукция</button>'}</div><div class="operation-total" data-product-total aria-live="polite"></div></fieldset>`;
  }
  function collect(form, noOperations) {
    const root = form.querySelector("[data-operations-kind]");
    if (!root) return undefined;
    const kind = root.dataset.operationsKind;
    if (noOperations) return {[kind]: []};
    const entries = [...root.querySelectorAll("[data-operation]")].map(row => {
      const read = key => row.querySelector(`[data-op="${key}"]`)?.value ?? "";
      const numeric = key => read(key) === "" ? null : Number(read(key));
      return kind === "products" ? {id: row.dataset.operation, itemId: read("itemId") || null, quantity: numeric("quantity"), package: JSON.parse(row.dataset.package)} :
        {id: row.dataset.operation, direction: read("direction"), amount: numeric("amount"), purpose: read("purpose"), party: read("party")};
    }).filter(row => kind === "products" ? row.itemId || row.quantity !== null : row.amount !== null || row.purpose.trim() || row.party.trim());
    return {[kind]: entries};
  }
  function updateEditor(form, dept, catalog = []) {
    const root = form.querySelector("[data-operations-kind]");
    if (!root) return;
    root.disabled = form.elements.namedItem("noOperations").checked;
    const emptyNote = root.querySelector("[data-operations-empty]");
    if (emptyNote) emptyNote.hidden = Boolean(root.querySelector("[data-operation]"));
    for (const row of root.querySelectorAll(".cash-row")) {
      const isReceipt = row.querySelector('[data-op="direction"]').value === "receipt";
      row.querySelector("[data-party-label]").textContent = isReceipt ? "Плательщик" : "Получатель (необязательно)";
      row.querySelector('[data-op="party"]').required = isReceipt;
    }
    for (const row of root.querySelectorAll(".product-row")) {
      const itemId = row.querySelector('[data-op="itemId"]').value;
      const item = catalog.find(item => item.id === itemId);
      if (row.dataset.packageItem !== itemId) {
        row.dataset.packageItem = itemId;
        row.dataset.package = JSON.stringify(math().packaging(item?.package));
      }
      const pack = JSON.parse(row.dataset.package);
      row.querySelector("[data-quantity-label]").textContent = "Количество, " + pack.inputUnit;
      const refresh = row.querySelector(".package-refresh");
      if (refresh) refresh.hidden = !item || JSON.stringify(math().packaging(item.package)) === JSON.stringify(pack);
      try {
        const val = row.querySelector('[data-op="quantity"]').value;
        const result = math().calculate(val === "" ? null : Number(val), pack);
        row.querySelector(".product-conversion").textContent = !itemId ? "Выберите продукцию для расчёта." :
          packageText(pack) + (result.baseUnits === null ? "" :
            " → " + number(result.baseUnits) + " шт.; " + (result.massMg === null ? "вес не рассчитан" : number(result.massMg / 1e6, 6) + " кг"));
      } catch (err) { row.querySelector(".product-conversion").textContent = err.message; }
    }
    const detail = collect(form, root.disabled);
    if (detail.products) {
      try {
        const totals = math().summarizeRows(detail.products);
        const incomplete = !root.disabled && (!detail.products.length || detail.products.some(row => row.quantity === null));
        form.elements.namedItem(dept === "production" ? "output" : "units").value = incomplete ? "" : totals.baseUnits;
        root.querySelector("[data-product-total]").textContent = (incomplete ? "По заполненным строкам: " : "Итого: ") + number(totals.baseUnits) + " базовых ед. продукции · " +
          (totals.kg === null ? "масса пока не рассчитана" : number(totals.kg, 6) + " кг" + (totals.completeMass ? "" : " — только по известной фасовке"));
      } catch (err) { root.querySelector("[data-product-total]").textContent = err.message; }
    } else {
      for (const [direction, field] of [["receipt", "receipts"], ["payment", "payments"]]) {
        form.elements.namedItem(field).value = detail.cash.reduce((sum, row) =>
          sum + (row.direction === direction ? Math.round((row.amount || 0) * 100) : 0), 0) / 100;
      }
    }
  }
  function reportDetails(report) {
    if (!report?.details) return "";
    const {products, cash} = report.details;
    if (products?.length) return `<section class="report-operations"><h3>Продукция по позициям</h3>${table("Позиции продукции", ["Наименование / фасовка", "Ввод", "Базовых ед.", "Вес, кг"], products.map(x => {
      const pack = math().rowPackage(x), val = math().rowValue(x);
      return `<tr><td><strong>${e(x.name || "Позиция не выбрана")}</strong>${x.code ? `<small>${e(x.code)}</small>` : ""}<small>${e(packageText(pack))}</small></td><td>${number(x.quantity)} ${e(pack.inputUnit)}</td><td>${number(val.baseUnits)}</td><td>${number(val.massMg === null ? null : val.massMg / 1e6, 6)}</td></tr>`;
    }).join(""))}<p class="local-note">Фасовка зафиксирована в отчёте. Изменение справочника не пересчитывает историю.</p></section>`;
    if (cash?.length) return `<section class="report-operations"><h3>Денежные операции</h3>${table("Поступления и выплаты", ["Операция", "Назначение / контрагент", "Сумма"], cash.map(x => `<tr><td>${directionLabel(x.direction)}</td><td><strong>${e(x.purpose || "—")}</strong>${x.party ? `<small>${e(x.party)}</small>` : ""}</td><td class="operations-number">${number(x.amount, 2)} ₸</td></tr>`).join(""))}</section>`;
    return "";
  }
  function catalogRows(items, kind, query, status) {
    const q = query.trim().toLocaleLowerCase("ru");
    return items.filter(item => item.kind === kind && (status === "all" || status === item.status) &&
      `${item.name} ${item.code}`.toLocaleLowerCase("ru").includes(q)).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }
  function catalogTable(items, kind, query, status, canEdit = true) {
    const list = catalogRows(items, kind, query, status);
    if (!list.length) return empty(query ? "По этому запросу ничего не найдено." : "В этой группе пока нет позиций.");
    return table("Справочник номенклатуры", ["Наименование", "Артикул", kind === "finished" ? "Фасовка" : "Ед.", "Статус", ...(canEdit ? [""] : [])], list.map(x => `<tr><td><strong>${e(x.name)}</strong></td><td>${e(x.code || "—")}</td><td>${e(kind === "finished" ? packageText(x.package) : x.unit)}</td><td><span class="badge ${x.status === "active" ? "approved" : "draft"}">${x.status === "active" ? "Активна" : "В архиве"}</span></td>${canEdit ? `<td><button type="button" class="btn text small" data-action="catalog-edit" data-id="${e(x.id)}" aria-label="Изменить: ${e(x.name)}">Изменить</button></td>` : ""}</tr>`).join(""));
  }
  function kindsForUser(user) {
    return user?.role !== "staff" ? kinds : kinds.filter(([kind]) => kind === (user.dept === "warehouse" ? "material" : "finished"));
  }
  function catalogForm(item, kind, revision, user) {
    const available = kindsForUser(user), group = item?.kind || (available.some(([value]) => value === kind) ? kind : available[0][0]);
    const pack = math().packaging(item?.package);
    return `<form id="catalog-form" data-base-revision="${revision}" data-id="${e(item?.id)}"><div class="field-grid"><label class="field"><span>Группа</span><select name="kind" ${item || available.length === 1 ? "disabled" : ""}>${options(available, group)}</select></label><label class="field" data-material-unit ${group === "finished" ? "hidden" : ""}><span>Единица измерения</span><select name="unit">${options(materialUnits.map(x => [x, x]), item?.unit || "кг")}</select></label><label class="field"><span>Наименование *</span><input name="name" value="${e(item?.name)}" maxlength="140" required placeholder="Например, Жайма"></label><label class="field"><span>Артикул</span><input name="code" value="${e(item?.code)}" maxlength="50"></label>${item ? `<label class="field"><span>Статус</span><select name="status">${options([["active","Активна"],["archived","В архиве"]], item.status)}</select></label>` : ""}</div><fieldset class="catalog-package" data-package-fields ${group !== "finished" ? "hidden disabled" : ""}><legend>Фасовка и пересчёт</legend><div class="field-grid"><label class="field"><span>Единица ввода</span><select name="inputUnit">${options(math().inputUnits.map(unit => [unit, unit]), pack.inputUnit)}</select></label><label class="field"><span>Штук продукции в единице ввода *</span><input type="number" name="piecesPerUnit" inputmode="numeric" min="1" max="1000000" step="1" value="${pack.piecesPerUnit}" required></label><label class="field"><span>Масса одной штуки нетто *</span><input type="number" name="weightValue" inputmode="decimal" min="0.001" max="1000000000" step="0.001" value="${pack.gramsPerPiece ?? ""}" required></label><label class="field"><span>Единица массы</span><select name="weightUnit">${options([["g","г"],["kg","кг"]], "g")}</select></label></div><label class="check-label"><input type="checkbox" name="weightUnknown" ${item && pack.gramsPerPiece === null ? "checked" : ""}><span>Масса одной штуки пока неизвестна</span></label><p class="section-desc">Для пачки или коробочки, которая сама является одной штукой продукции, укажите 1. Для транспортной коробки — число вложенных штук. Масса указывается без упаковки.</p><div class="package-example" role="status" aria-live="polite"></div></fieldset><p class="section-desc">Фасовка сохраняется в строках отчётов. Общие позиции изменяют руководитель и администратор; оператор добавляет новые и использует готовые.</p><div id="catalog-error" role="alert"></div><div class="form-actions"><button type="submit" class="btn primary">Сохранить позицию</button></div></form>`;
  }
  function readCatalogForm(form) {
    const data = Object.fromEntries(new FormData(form));
    data.kind ||= form.dataset.kind;
    if (data.kind === "finished") {
      const weight = form.elements.namedItem("weightValue").value;
      const unit = form.elements.namedItem("weightUnit").value;
      data.package = math().packaging({
        inputUnit: form.elements.namedItem("inputUnit").value,
        piecesPerUnit: Number(form.elements.namedItem("piecesPerUnit").value),
        gramsPerPiece: form.elements.namedItem("weightUnknown").checked ? null :
          weight.trim() === "" ? undefined : math().gramsFrom(Number(weight), unit),
      });
    }
    for (const field of ["inputUnit","piecesPerUnit","weightValue","weightUnit","weightUnknown"]) delete data[field];
    return data;
  }
  function updateCatalogForm(form) {
    const group = form.elements.namedItem("kind").value;
    form.dataset.kind = group;
    form.querySelector("[data-material-unit]").hidden = group === "finished";
    const fields = form.querySelector("[data-package-fields]");
    fields.hidden = fields.disabled = group !== "finished";
    const input = form.elements.namedItem("weightValue");
    const massUnit = form.elements.namedItem("weightUnit").value;
    const previousUnit = form.dataset.weightUnit || "g";
    if (previousUnit !== massUnit && input.value.trim() !== "") {
      input.value = String(Number((Number(input.value) * (massUnit === "kg" ? .001 : 1000)).toPrecision(15)));
    }
    form.dataset.weightUnit = massUnit;
    input.disabled = form.elements.namedItem("weightUnknown").checked;
    input.step = input.min = massUnit === "kg" ? "0.000001" : "0.001";
    input.max = massUnit === "kg" ? "1000000" : "1000000000";
    if (group !== "finished") return;
    const preview = form.querySelector(".package-example");
    try {
      const pack = readCatalogForm(form).package;
      const result = math().calculate(1, pack);
      preview.textContent = `1 ${pack.inputUnit} = ${number(pack.piecesPerUnit)} шт. продукции` +
        (result.massMg === null ? " · вес не рассчитан" : ` = ${number(result.massMg / 1e6, 6)} кг`);
    } catch (err) { preview.textContent = err.message; }
  }
  function refreshCatalogOptions(form, catalog) {
    const list = activeProducts(catalog).sort((a,b) => a.name.localeCompare(b.name, "ru"));
    for (const row of form.querySelectorAll(".product-row")) {
      const select = row.querySelector('[data-op="itemId"]'), value = select.value;
      const oldLabel = select.selectedOptions[0]?.textContent;
      select.innerHTML = options([["","Выберите продукцию"], ...list.map(item => [item.id, itemLabel(item)]),
        ...(value && !list.some(item => item.id === value) ? [[value, oldLabel || "Архивная позиция"]] : [])], value);
    }
  }
  const summaryFields = [
    ["production", "output", "Произведено, ед.", 0],
    ["sales", "units", "Продано, ед.", 0],
    ["finance", "receipts", "Поступило, ₸", 2],
    ["finance", "payments", "Выплачено, ₸", 2],
  ];
  function weightText(summary) {
    return summary.kg === null ? "масса неизвестна" : number(summary.kg, 6) + " кг" +
      (summary.completeMass ? "" : " · частичные данные");
  }
  function massOverview(reports, sections) {
    const groups = [["production", "Вес выпуска"], ["sales", "Вес продаж"]].filter(([dept]) => sections.includes(dept));
    if (!groups.length) return "";
    return `<section class="card operations-card mass-overview"><div class="card-head"><div>${heading("Вес готовой продукции", "productWeight")}<p>Пересчёт по фасовке, зафиксированной в принятых отчётах. Штуки и килограммы учитываются отдельно.</p></div></div><div class="mass-totals">${groups.map(([dept,title]) => {
      const result = math().summarizeReports(reports, dept);
      return `<div><span>${title}</span><strong>${result.kg === null ? "—" : number(result.kg, 6)} <small>кг</small></strong><small>${!result.reports ? "Нет принятых отчётов" : result.completeMass ? "Фасовка известна для всех строк" : "Часть строк без массы: " + (result.totalLines - result.knownLines) + ". Показан только известный вес."}</small></div>`;
    }).join("")}</div></section>`;
  }
  function dailySummary(reports, dates, sections) {
    const fields = summaryFields.filter(([dept]) => sections.includes(dept));
    if (!fields.length) return "";
    const index = new Map(approved(reports).map(r => [r.date + ":" + r.dept, r]));
    const rows = [...dates].reverse().map(date => `<tr><td><button type="button" class="btn text small" data-action="chart-day" data-date="${e(date)}" aria-label="Отчёты за ${day(date)}">${day(date)}</button></td>${fields.map(([dept, key, , precision]) => {
      const report = index.get(date + ":" + dept);
      return `<td class="operations-number">${number(report?.values?.[key], precision)}${report && dept !== "finance" ?
        `<small>${e(weightText(math().summarizeReports([report], dept)))}</small>` : ""}</td>`;
    }).join("")}</tr>`).join("");
    return `<section class="card operations-card"><div class="card-head"><div>${heading("Ежедневная сводка", "dailySummary")}<p>Принятые отчёты за выбранный период. «—» означает, что данных пока нет.</p></div></div>${rows ? table("Ежедневная сводка", ["Дата", ...fields.map(field => field[2])], rows) : empty("Выберите рабочий период.")}</section>`;
  }
  function productSummary(reports, sections) {
    const keys = [["production","Произведено, ед."], ["sales","Продано, ед."]].filter(([dept]) => sections.includes(dept));
    if (!keys.length) return "";
    const byItem = new Map();
    const source = approved(reports).filter(r => keys.some(([dept]) => dept === r.dept));
    const ordered = [...source].sort((a,b) => a.date.localeCompare(b.date));
    for (const r of ordered) for (const x of r.details?.products || []) {
      const row = byItem.get(x.itemId) || {entries: {}};
      row.name = x.name; row.code = x.code;
      (row.entries[r.dept] ||= []).push(x);
      byItem.set(x.itemId, row);
    }
    const undetailed = source.filter(r => !r.details?.products && !r.noOperations).length;
    const body = [...byItem.values()].sort((a,b) => a.name.localeCompare(b.name, "ru")).map(row => `<tr><td><strong>${e(row.name)}</strong>${row.code ? `<small>${e(row.code)}</small>` : ""}</td>${keys.map(([dept]) => {
      const result = row.entries[dept] ? math().summarizeRows(row.entries[dept]) : null;
      return `<td class="operations-number">${number(result?.baseUnits)}${result ? `<small>${e(weightText(result))}</small>` : ""}</td>`;
    }).join("")}</tr>`).join("");
    return `<section class="card operations-card"><div class="card-head"><div>${heading("Продукция по позициям", "productSummary")}<p>Данные из подтверждённых отчётов с детализацией.${undetailed ? ` Отчётов только с общим итогом: ${undetailed}.` : ""}</p></div></div>${body ? table("Итоги по продукции", ["Номенклатура", ...keys.map(key => key[1])], body) : empty("За выбранный период нет подтверждённых строк по продукции.")}</section>`;
  }
  function ledgerRows(reports, direction, query) {
    const q = query.trim().toLocaleLowerCase("ru");
    return approved(reports).filter(r => r.dept === "finance").sort((a, b) => b.date.localeCompare(a.date)).flatMap(report =>
      (report.details?.cash || []).filter(x => (direction === "all" || direction === x.direction) &&
        `${x.purpose} ${x.party}`.toLocaleLowerCase("ru").includes(q)).map(row => ({...row, report})));
  }
  function ledgerTable(reports, direction, query) {
    const rows = ledgerRows(reports, direction, query);
    if (!rows.length) return empty(query || direction !== "all" ? "Операций по этим фильтрам нет." : "За период нет подтверждённых операций с детализацией.");
    const total = type => rows.reduce((sum, x) => sum + (x.direction === type ? Math.round(x.amount * 100) : 0), 0) / 100;
    return `<div class="operations-ledger-totals"><span>Поступления <strong>${number(total("receipt"), 2)} ₸</strong></span><span>Выплаты <strong>${number(total("payment"), 2)} ₸</strong></span><span>Строк: ${rows.length}</span></div>${table("Журнал денежных операций", ["Дата", "Операция", "Назначение", "Плательщик / получатель", "Сумма", ""], rows.map(x => `<tr><td>${day(x.report.date)}</td><td>${directionLabel(x.direction)}</td><td>${e(x.purpose)}</td><td>${e(x.party || "—")}</td><td class="operations-number">${number(x.amount, 2)} ₸</td><td>${recordButton(x.report)}</td></tr>`).join(""))}`;
  }
  window.ARZUOperationsView = Object.freeze({options, kinds, kindsForUser, directions, directionLabel, formKind, derivedField,
    editor, editorRow, updateEditor, collect, reportDetails, catalogTable, catalogForm, readCatalogForm, updateCatalogForm,
    refreshCatalogOptions, packageText, massOverview, dailySummary, productSummary, ledgerRows, ledgerTable});
})();
