(async () => {
  "use strict";
  const remote = window.ARZURemote;
  document.getElementById("app").innerHTML = '<main class="boot-state" role="status">Подключаемся к общей базе ARZU…</main>';
  try { await remote.ready; }
  catch (error) {
    const main = document.createElement("main"); main.className = "boot-state";
    const title = document.createElement("h1"); title.textContent = "Не удалось подключиться";
    const message = document.createElement("p"); message.textContent = error.message;
    const retry = document.createElement("button"); retry.className = "btn primary"; retry.textContent = "Повторить подключение"; retry.onclick = () => location.reload();
    main.append(title, message, retry); document.getElementById("app").replaceChildren(main); return;
  }
  let TODAY = remote.today;
  const monthStart = () => TODAY.slice(0, 8) + "01";
  const shiftedDay = (offset) => new Date(Date.parse(TODAY + "T12:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
  const D = window.ARZUData,
    S = window.ARZUStore,
    A = window.ARZUAuth,
    T = window.ARZUTheme,
    C = window.ARZUCharts,
    H = window.ARZUHelp,
    O = window.ARZUOperationsView;
  const app = document.getElementById("app"),
    overlay = document.getElementById("overlay-root");
  const departmentMotion = window.ARZUViewMotion?.create({
    stage: () => document.querySelector("[data-department-stage]"),
  });
  const sectionMotion = window.ARZUViewMotion?.create({
    stage: () => document.querySelector("[data-section-stage]"),
    content: stage => stage?.querySelector(".section-content"),
  });
  let db = S.load(),
    userId = null,
    loginError = "";
  try {
    userId = A.getSession(db.users);
  } catch (error) {
    loginError = error.message;
  }
  let view = "overview",
    from = monthStart(),
    to = TODAY,
    dept = "all",
    search = "",
    statusFilter = "all",
    sort = "desc",
    seriesOn = { revenue: true, receipts: true, payments: false },
    chartType = "area",
    formFiles = [],
    formDirty = false,
    draftTimer = null,
    uploadBusy = false,
    modalReturnFocus = null,
    submitBusy = false,
    conflictPaused = false,
    inputVersion = 0,
    helpLayer = null,
    dialogExit = null,
    guide = null,
    pendingRefresh = false,
    navigationIntent = 0,
    catalogKind = "finished",
    catalogStatus = "all",
    catalogQuery = "",
    ledgerDirection = "all",
    ledgerQuery = "",
    previewEnabled = window.ARZUPreview?.read() ?? false,
    draftQueue = Promise.resolve();
  const DEPTS = {
    production: "Производство",
    warehouse: "Склад",
    sales: "Продажи",
    finance: "Финансы",
  };
  const ROLES = {
    director: "Руководитель",
    admin: "Администратор",
    staff: "Сотрудник",
  };
  const STATUS = {
    approved: "Подтверждён",
    submitted: "На проверке",
    returned: "На уточнении",
    draft: "Черновик",
    active: "Активен",
    invited: "Доступ не настроен",
    disabled: "Отключён",
  };
  const FIELDS = {
    production: [
      ["output", "Выпуск продукции", "ед."],
      ["defects", "Брак", "ед."],
      ["raw", "Сырьё в производство", "кг"],
    ],
    warehouse: [
      ["stock", "Фактический остаток сырья", "кг"],
      ["received", "Поступление сырья", "кг"],
      ["issued", "Выдача в производство", "кг"],
    ],
    sales: [
      ["units", "Реализовано продукции", "ед."],
      ["revenue", "Выручка от продаж", "₸"],
      ["cost", "Себестоимость проданного", "₸"],
    ],
    finance: [
      ["receipts", "Внешние поступления", "₸"],
      ["payments", "Внешние выплаты", "₸"],
      ["opex", "В том числе операционные расходы", "₸"],
      ["transfers", "Внутренние переводы", "₸"],
    ],
  };
  const paths = {
    moon: "M20.8 13a9 9 0 1 1-9.8-9.8 7 7 0 0 0 9.8 9.8z",
    sun: "M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    chart: "M4 19V5 M4 19h16 M8 15l4-5 4 2 4-7",
    factory: "M3 21V10l6 3V8l6 3V3h5v18H3 M7 17h1 M12 17h1 M17 17h1",
    camera: "M3 7h4l2-3h6l2 3h4v14H3V7 M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    box: "M3 7l9-4 9 4v10l-9 4-9-4V7 M3 7l9 4 9-4 M12 11v10 M8 5l9 4",
    wallet: "M20 8V5H4a2 2 0 0 0 0 4h16v11H4a2 2 0 0 1-2-2V7 M16 12h6v5h-6z",
    file: "M14 2H5v20h14V7l-5-5z M14 2v6h5 M8 12h8 M8 16h6",
    users:
      "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87",
    clock: "M12 8v4l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    help: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    chevron: "M9 5l7 7-7 7",
    down: "M6 9l6 6 6-6",
    search: "M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
    calendar: "M8 2v4 M16 2v4 M3 10h18 M3 4h18v17H3z",
    download: "M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5",
    upload: "M12 16V4 M7 9l5-5 5 5 M4 16v5h16v-5",
    arrow: "M4 12h16 M14 6l6 6-6 6",
    switch: "M4 7h16l-4-4 M20 17H4l4 4",
    close: "M6 6l12 12 M6 18L18 6",
    check: "M5 12l4 4L19 6",
    alert: "M12 3L2 21h20L12 3z M12 9v5 M12 18h.01",
    info: "M12 11v6 M12 7h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    plus: "M12 4v16 M4 12h16",
    shield: "M12 2l9 4v6c0 6-9 10-9 10S3 18 3 12V6l9-4z M8 12l3 3 5-6",
    settings: "M4 7h16 M4 17h16 M8 4v6 M16 14v6",
    menu: "M4 6h16 M4 12h16 M4 18h16",
    logout: "M9 4H4v16h5 M10 12h11 M17 8l4 4-4 4",
    sort: "M8 3v18 M4 7l4-4 4 4 M16 21V3 M12 17l4 4 4-4",
    refresh: "M20 7V3l-3 3A9 9 0 1 0 3 16 M20 3h-5",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    paperclip: "M8 13l7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l9-9",
    save: "M19 21H5a2 2 0 0 1-2-2V3h15l3 3v13a2 2 0 0 1-2 2 M7 3v6h10V3 M7 21v-8h10v8",
  };
  const I = (name, cls = "") =>
    `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name] || paths.file}"/></svg>`;
  const E = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const num = (n, d = 0) =>
    n === null || n === undefined
      ? "—"
      : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: d }).format(n);
  const money = (n) => `${num(n, 2)} ₸`,
    compact = (n, precision = 0) =>
      n === null ? "—" : n >= 1e6 ? num(n / 1e6, 2) + " млн" : num(n, precision);
  const date = (d) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "long",
    });
  const dateShort = (d) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  const time = (at) =>
    new Date(at).toLocaleString("ru-RU", {
      timeZone: "Asia/Almaty",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  const actorName = (name, id) =>
    id === "u-dir" || name === "Руслан Есенов"
      ? db.users.find((x) => x.id === "u-dir")?.name || name
      : name;
  const initials = (n) =>
    n
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("");
  const badge = (status) =>
    `<span class="badge ${E(status)}">${E(STATUS[status] || status)}</span>`;
  const reportBadge = report => report.demo ? '<span class="badge draft">Демо · пример</span>' : badge(report.status);
  const u = () =>
    db.users.find((x) => x.id === userId && x.status === "active");
  const previewActive = () => previewEnabled && u()?.role === "director" && !!window.ARZUPreview;
  const readReports = () => previewActive() ? window.ARZUPreview.reports(TODAY) : db.reports;
  const displaySettings = () => previewActive() ? {...db.settings, ...window.ARZUPreview.settings} : db.settings;
  function previewBanner() {
    if (u()?.role !== "director") return "";
    return `<aside class="preview-banner ${previewActive() ? "preview-on" : ""}"><div><strong>${previewActive() ? "Демонстрационные данные" : "Рабочие данные компании"}</strong><span>${previewActive() ? "Синтетические отчёты и пример плана. Графики, таблицы и детализация используют один набор. Рабочие отчёты не изменяются." : "Показатели по подтверждённым отчётам сотрудников."}</span></div><button type="button" class="btn small" data-action="toggle-preview">${previewActive() ? "Показать реальные данные" : "Показать демоданные"}</button></aside>`;
  }
  const deptIcon = (d) =>
    I(
      {
        production: "factory",
        warehouse: "box",
        sales: "chart",
        finance: "wallet",
      }[d],
    );
  const deptName = (d) =>
    `<span class="department"><span class="dept-icon ${d}">${deptIcon(d)}</span>${DEPTS[d]}</span>`;
  const btn = (text, action, icon = "", cls = "", attrs = "") => {
    const button = `<button class="btn ${cls}" data-action="${action}" ${attrs}>${icon ? I(icon) : ""}${text}</button>`;
    return ["compare", "export"].includes(action)
      ? `<span class="action-with-help">${button}${H.button(action)}</span>`
      : button;
  };
  function helpTitle(title, key, tag = "h2", cls = "") {
    return `<div class="block-title"><${tag} class="${cls}">${title}</${tag}>${H.button(key)}</div>`;
  }
  const empty = (title, text = "Попробуйте изменить фильтры.") =>
    `<div class="empty">${I("file")}<strong>${title}</strong>${text}</div>`;
  function toast(message) {
    let t = document.getElementById("toast");
    t.textContent = message;
    t.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove("show"), 3600);
  }
  function refresh() {
    db = S.get();
    render();
  }
  async function run(fn) {
    try {
      return await fn();
    } catch (err) {
      toast(err.message);
      return null;
    }
  }
  function pendingReports() {
    return db.reports.filter((report) => report.status === "submitted")
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  }
  function pendingBadge(extra = "") {
    const count = u()?.role === "director" ? pendingReports().length : 0;
    return count ? `<span class="pending-count ${extra}" title="Отчётов на проверке: ${count}">${num(count)}</span>` : "";
  }
  function setReportScope(rows) {
    const dates = rows.map((report) => report.date).filter(Boolean).sort();
    from = dates[0] || monthStart();
    to = dates.at(-1) || TODAY;
    dept = "all";
    search = "";
  }
  function openPendingReports() {
    if (previewActive()) { previewEnabled = false; window.ARZUPreview.write(false); }
    setReportScope(pendingReports());
    view = "reports";
    statusFilter = "submitted";
    closeModal();
    render();
  }
  function reviewQueue() {
    const rows = pendingReports();
    if (!rows.length) return `<section data-tour="review" class="review-queue review-queue-empty" aria-label="Проверка отчётов">${I("check")}<div><strong>Нет отчётов на проверке</strong><span>Рабочая база: новые отправленные отчёты появятся здесь.</span></div>${H.button("review")}</section>`;
    return `<section data-tour="review" class="review-queue" aria-labelledby="review-queue-heading"><div class="review-queue-head"><div><div class="review-queue-title"><h2 id="review-queue-heading">Отчёты на проверке</h2>${H.button("review")}<span class="pending-count-slot">${pendingBadge()}</span></div><p>Рабочая база · ожидают вашего решения · все подразделения</p></div>${btn("Открыть все ожидающие", "pending-reports", "arrow", "review-queue-all")}</div><div class="review-queue-list">${rows.slice(0, 3).map((report) => `<article class="review-queue-item"><div><span class="review-queue-dept">${DEPTS[report.dept]}</span><strong>${dateShort(report.date)}</strong><span class="review-queue-author">${E(report.author)}</span></div>${btn("Открыть", "pending-report", "arrow", "small", `data-id="${E(report.id)}" aria-label="Открыть отчёт ${DEPTS[report.dept]} за ${dateShort(report.date)}"`)}</article>`).join("")}</div></section>`;
  }
  function syncPendingIndicators() {
    if (u()?.role !== "director") return;
    document.querySelectorAll(".pending-count-slot").forEach((slot) => { slot.innerHTML = pendingBadge(slot.dataset.context === "nav" ? "count" : ""); });
    const bell = document.querySelector('[data-action="notifications"]');
    if (bell) {
      const count = pendingReports().length;
      bell.innerHTML = I("bell") + (count ? `<span class="notification-count">${count > 99 ? "99+" : count}</span>` : "");
      bell.setAttribute("aria-label", count ? `Уведомления: отчётов на проверке ${count}` : "Уведомления");
    }
  }
  function currentReports() {
    const selected = window.ARZUScope.selected(view, dept);
    return readReports().filter(
      (r) =>
        r.date >= from && r.date <= to && selected.includes(r.dept),
    );
  }
  function agg() {
    return aggregateScope(from, to);
  }
  function aggregateScope(start, end) {
    const selected = window.ARZUScope.selected(view, dept);
    const source = readReports().filter(r => selected.includes(r.dept));
    const a = D.aggregate(source, start, end, dept, displaySettings());
    a.expectedCount = D.rangeDays(start, end).length * selected.length;
    a.coverage = a.expectedCount ? Math.round(a.approvedCount / a.expectedCount * 1000) / 10 : 0;
    const approved = source.filter(r => r.status === "approved" && r.date >= start && r.date <= end);
    const stockReports = approved.filter(r => r.dept === "warehouse");
    const units = new Map(approved.filter(r => r.dept === "sales" && Number.isFinite(r.values.units)).map(r => [r.date, r.values.units]));
    a.units = units.size ? [...units.values()].reduce((sum, value) => sum + value, 0) : null;
    for (const row of a.series) row.units = units.get(row.date) ?? null;
    a.received = stockReports.length ? stockReports.reduce((sum, r) => sum + r.values.received, 0) : null;
    a.issued = stockReports.length ? stockReports.reduce((sum, r) => sum + r.values.issued, 0) : null;
    return a;
  }
  function normalizeDepartment() {
    const next = window.ARZUScope.normalize(view, dept);
    if (next !== dept) seriesOn = window.ARZUScope.defaultSeries(next);
    dept = next;
  }
  function available(d) {
    return (
      (dept === "all" || dept === d) &&
      currentReports().some((r) => r.dept === d && r.status === "approved")
    );
  }
  function stats() {
    const a = agg();
    return {
      ...a,
      revenue: available("sales") ? a.revenue : null,
      receipts: available("finance") ? a.receipts : null,
      payments: available("finance") ? a.payments : null,
      output: available("production") ? a.output : null,
    };
  }
  function brandWordmark(extraClass = "") {
    return `<span class="brand-wordmark ${extraClass}">ARZU</span>`;
  }
  function brand() {
    return `<div class="brand">${brandWordmark()}<small>УПРАВЛЕНИЕ ПРОИЗВОДСТВОМ</small></div>`;
  }
  function themeButton(extra = "") {
    const dark = T.get() === "dark",
      label = dark ? "Включить светлую тему" : "Включить тёмную тему";
    return `<button type="button" class="icon-button theme-button ${extra}" data-action="toggle-theme" aria-label="${label}" title="${label}" aria-pressed="${dark}">${I(dark ? "sun" : "moon")}</button>`;
  }
  function updateThemeButtons() {
    document
      .querySelectorAll('[data-action="toggle-theme"]')
      .forEach((button) => {
        const dark = T.get() === "dark",
          label = dark ? "Включить светлую тему" : "Включить тёмную тему";
        button.innerHTML = I(dark ? "sun" : "moon");
        button.setAttribute("aria-label", label);
        button.setAttribute("title", label);
        button.setAttribute("aria-pressed", String(dark));
      });
  }
  window.addEventListener("arzu:theme", updateThemeButtons);
  function login() {
    window.scrollTo(0, 0);
    app.innerHTML = `<main class="login-page"><section class="login-left">${brand()}<div class="login-content"><div class="eyebrow">ПРОИЗВОДСТВЕННАЯ КОМПАНИЯ ТА-МАК</div><h1>Всё производство.<br><span>В одном пространстве.</span></h1><p>Ежедневные данные команды — основа для точных решений руководителя.</p><ol class="login-process"><li><span>01</span><div><strong>Команда вносит данные</strong><small>Показатели участка и подтверждающие документы</small></div></li><li><span>02</span><div><strong>Руководитель проверяет</strong><small>Отчёты, уточнения и история изменений</small></div></li><li><span>03</span><div><strong>Сводка обновляется</strong><small>Подтверждённые данные в общей картине</small></div></li></ol></div><div class="login-left-footer"><span>ТА-МАК / АРЗУ</span><span>Общая база компании</span></div></section><section class="login-right">${themeButton("login-theme-toggle")}<div class="login-form"><div class="eyebrow">ВХОД В РАБОЧЕЕ ПРОСТРАНСТВО</div><h2>Добро пожаловать</h2><p>Войдите в свою учётную запись, чтобы продолжить работу.</p><form id="login-form" novalidate><label class="field login-field"><span>Логин</span><input id="login-name" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Введите логин" required maxlength="40"></label><label class="field login-field"><span>Пароль</span><div class="password-control"><input id="login-password" type="password" name="password" aria-label="Пароль" autocomplete="current-password" placeholder="Введите пароль" required maxlength="128"><button class="password-toggle" type="button" data-action="toggle-password" data-target="login-password" aria-label="Показать пароль" aria-pressed="false">${I("eye")}</button></div></label><div id="login-error" role="alert" aria-live="polite">${loginError ? `<div class="error-text">${E(loginError)}</div>` : ""}</div><button class="btn primary login-submit" type="submit">Войти в систему ${I("arrow")}</button></form><div class="login-help"><span>${I("shield")} Защищённый вход</span><button type="button" data-action="login-help">Как получить доступ</button></div><div class="login-footer">Одна учётная запись для телефона и компьютера.<br>Доступ выдаёт администратор компании.</div></div></section></main>`;
    document
      .getElementById("login-form")
      .addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget,
          button = form.querySelector('[type="submit"]'),
          error = document.getElementById("login-error"),
          fields = new FormData(form);
        if (button.disabled) return;
        error.innerHTML = "";
        if (!fields.get("login")?.trim() || !fields.get("password")) {
          error.innerHTML =
            '<div class="error-text">Введите логин и пароль.</div>';
          return;
        }
        button.disabled = true;
        button.textContent = "Входим…";
        try {
          db = S.get();
          userId = await A.signIn(
            fields.get("login"),
            fields.get("password"),
            db.users,
          );
          db = S.get();
          TODAY = remote.today;
          loginError = "";
          view =
            u().role === "director"
              ? "overview"
              : u().role === "admin"
                ? "team"
                : "daily";
          from = monthStart();
          to = TODAY;
          dept = "all";
          daily.date = TODAY;
          search = "";
          statusFilter = "all";
          render();
        } catch (err) {
          error.innerHTML = `<div class="error-text">${E(err.message)}</div>`;
          button.disabled = false;
          button.innerHTML = "Войти в систему " + I("arrow");
        }
      });
  }
  function loginHelp() {
    modal("Доступ к ARZU", "<p>Учётные записи создаёт администратор компании. Получите у него персональный логин и пароль. Одна учётная запись работает с телефона и компьютера.</p><p>После входа сотрудник видит свои отчёты, руководитель — общую сводку и очередь проверки.</p>", btn("Понятно", "close", "check", "primary"), true);
  }
  function credentialModal(id) {
    const target = db.users.find((x) => x.id === id);
    if (!target || u()?.role !== "admin") {
      toast("Настроить вход может только администратор.");
      return;
    }
    let currentLogin;
    try {
      currentLogin = A.getLogin(id);
    } catch (error) {
      toast(error.message);
      return;
    }
    modal(
      "Логин и пароль",
      `<p>${E(target.name)} · ${ROLES[target.role]}</p><form id="credential-form" data-id="${target.id}" data-base-revision="${db.revision}"><label class="field"><span>Логин</span><input name="login" value="${E(currentLogin)}" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Например, worker2" required minlength="3" maxlength="40"><small>От 3 до 40 латинских букв, цифр или символов . _ -</small></label><label class="field"><span>${currentLogin ? "Новый пароль" : "Пароль"}</span><div class="password-control"><input type="password" id="credential-password" name="password" autocomplete="new-password" minlength="9" maxlength="128" ${currentLogin ? 'placeholder="Оставьте пустым, чтобы сохранить текущий"' : 'placeholder="Не менее 9 символов" required'}><button type="button" class="password-toggle" data-action="toggle-password" data-target="credential-password" aria-label="Показать пароль" aria-pressed="false">${I("eye")}</button></div><small>Передайте сотруднику персональный логин и пароль безопасным способом. Письмо не отправляется.</small></label><div class="info-box">Доступ проверяется сервером и работает на всех устройствах. Для входа статус сотрудника должен быть «Активен».</div><div id="credential-error" role="alert"></div><div class="modal-actions">${btn("Отмена", "close")}<button class="btn primary" type="submit">Сохранить доступ</button></div></form>`,
    );
    document
      .getElementById("credential-form")
      .addEventListener("submit", async (event) => {
        event.preventDefault();
        if (dialogIsClosing()) return;
        const form = event.currentTarget,
          values = new FormData(form),
          button = form.querySelector('[type="submit"]'),
          error = document.getElementById("credential-error");
        if (button.disabled) return;
        remote.clearConflict();
        button.disabled = true;
        button.textContent = "Сохраняем…";
        try {
          await A.upsertCredential(
            form.dataset.id,
            values.get("login"),
            values.get("password"),
            u(),
            db.users,
            {baseRevision: Number(form.dataset.baseRevision)},
          );
          db = S.get();
          userId = A.getSession(db.users);
          closeModal();
          render();
          toast(
            userId
              ? "Логин и пароль сохранены на сервере"
              : "Данные входа изменены. Войдите снова.",
          );
        } catch (err) {
          error.innerHTML = formError(err, "credential-form");
          button.disabled = false;
          button.textContent = "Сохранить доступ";
        }
      });
  }
  function nav() {
    const me = u(),
      n =
        me.role === "director"
          ? [
              ["overview", "Обзор компании", "grid"],
              ["finance", "Финансы", "wallet"],
              ["production", "Производство", "factory"],
              ["settings", "План производства", "settings"],
              ["warehouse", "Склад и сырьё", "box"],
              ["catalog", "Номенклатура", "box"],
              ["reports", "Отчёты", "file"],
            ]
          : me.role === "admin"
            ? [
                ["team", "Сотрудники", "users"],
                ["access", "Роли и доступы", "shield"],
                ["catalog", "Номенклатура", "box"],
                ["settings", "Настройки", "settings"],
              ]
            : [
                ["daily", "Мой рабочий день", "grid"],
                ["reports", "Мои отчёты", "file"],
                ...(["production", "sales", "warehouse"].includes(me.dept) ? [["catalog", "Номенклатура", "box"]] : []),
              ];
    return n
      .map(
        ([id, label, ic]) =>
          `<button class="nav-link ${view === id ? "active" : ""}" data-action="nav" data-view="${id}">${I(ic)}${label}${id === "reports" ? me.role === "director" ? `<span class="pending-count-slot" data-context="nav">${pendingBadge("count")}</span>` : pendingReports().length ? `<span class="count">${pendingReports().length}</span>` : "" : ""}</button>`,
      )
      .join("");
  }
  function render(options = {}) {
    if (!options.keepDepartmentMotion) departmentMotion?.cancel();
    if (!options.keepSectionMotion) {
      sectionMotion?.cancel();
      navigationIntent++;
    }
    pendingRefresh = false;
    document.querySelector(".tooltip")?.remove();
    if (!u()) {
      guide?.stop({restore: false, remember: false});
      render.signature = null;
      login();
      return;
    }
    const me = u();
    app.innerHTML = `<div class="app-layout ${me.role === "staff" ? "staff-mode" : ""}"><div class="mobile-backdrop" data-action="toggle-menu"></div><aside class="sidebar" id="sidebar">${brand()}<div class="workspace"><span class="company">ТМ</span><div><strong>Та-мак</strong><small>Производственная компания</small></div></div><p class="nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</p><nav aria-label="Основная навигация" data-tour="navigation">${nav()}</nav><div class="nav-secondary"><p class="nav-label">УПРАВЛЕНИЕ</p>${me.role !== "staff" ? `<button class="nav-link ${view === "journal" ? "active" : ""}" data-action="nav" data-view="journal">${I("clock")}Журнал действий</button>` : ""}<button type="button" class="nav-link" data-action="start-tour">${I("info")}Пошаговое обучение</button><button class="nav-link" data-action="help">${I("help")}Помощь и инструкции</button></div><div class="sidebar-bottom"><div class="demo-info"><strong>ОБЩАЯ БАЗА КОМПАНИИ</strong><p class="connection-status" role="status">${connectionText()}</p></div><button class="profile" data-action="logout" aria-label="Выйти из аккаунта" title="Выйти из аккаунта"><span class="avatar">${initials(me.name)}</span><span><strong>${E(me.name)}</strong><small>${ROLES[me.role]}</small></span>${I("logout")}</button></div></aside><div class="main-wrap"><header class="topbar"><button class="icon-button mobile-menu" data-action="toggle-menu" aria-label="Открыть меню" aria-controls="sidebar" aria-expanded="false">${I("menu")}</button>${brandWordmark("mobile-brand")}<div class="breadcrumb">Рабочее пространство<span>/</span><strong>${ROLES[me.role]}</strong></div><div class="top-actions"><button type="button" class="btn tour-launch" data-action="start-tour" data-tour="training" title="Показать пошаговое обучение">${I("info")}Обучение</button>${themeButton()}<button class="search-button" data-action="global-search">${I("search")}<span>Найти отчёт...</span><span class="key">⌘ K</span></button><button class="icon-button" data-action="notifications" aria-label="Уведомления">${I("bell")}${me.role === "director" && pendingReports().length ? `<span class="notification-count">${pendingReports().length > 99 ? "99+" : pendingReports().length}</span>` : ""}</button><span class="top-divider"></span><span class="avatar top-avatar">${initials(me.name)}</span></div></header><main class="page" id="main-content"><div class="connection-banner" role="status" ${remote.status === "online" ? "hidden" : ""}>Нет связи с сервером. Изменения не сохранены; повторите сохранение после восстановления связи.</div>${previewBanner()}<div class="section-stage" data-section-stage><div class="section-content">${content()}</div></div><footer class="page-footer"><span>© ${TODAY.slice(0,4)} Та-мак / ARZU</span><button class="footer-link" data-action="about">Общая база · Статус подключения ${I("info")}</button></footer></main></div></div>`;
    bindPage();
    syncSidebar();
    syncPendingIndicators();
    if (options.animateChart && !guide?.active) {
      document.querySelector('[data-tour="finance-chart"] .chart-wrap')?.classList.add("chart-enter");
    }
    if (options.keepDepartmentMotion) {
      document.getElementById("dept-filter")?.focus({preventScroll: true});
    }
    if (options.keepSectionMotion) {
      const target = window.matchMedia("(max-width: 700px)").matches ? ".mobile-menu" : ".nav-link.active";
      document.querySelector(target)?.focus({preventScroll: true});
    }
    const signature = userId + "|" + view;
    // Section navigation and explicit department changes animate independently of background sync.
    if (render.signature && render.signature !== signature &&
        render.signature.startsWith(userId + "|") && !guide?.active && !options.keepSectionMotion) {
      document.getElementById("main-content")?.classList.add("section-enter");
    }
    if (render.signature !== signature) window.scrollTo(0, 0);
    render.signature = signature;
    guide?.maybeStart(me);
  }
  function syncSidebar() {
    const sidebar = document.querySelector(".sidebar");
    if (!sidebar) return;
    const open = sidebar.classList.contains("open");
    const mobile = window.matchMedia("(max-width: 700px)").matches;
    sidebar.inert = mobile && !open;
    document.querySelector('nav[aria-label="Основная навигация"]')?.setAttribute("data-tour", mobile ? "sidebar-navigation" : "navigation");
    document.querySelector(".mobile-menu")?.setAttribute("data-tour", mobile ? "navigation" : "mobile-menu");
    document
      .querySelector(".mobile-menu")
      ?.setAttribute("aria-expanded", String(open));
  }
  window.addEventListener("resize", syncSidebar);
  function heading(title, desc, actions = "") {
    const headingHelp = {"Сотрудники": "team", "Роли и доступы": "access", "Журнал действий": "journal"}[title];
    return `<div class="page-heading" data-tour="welcome"><div><div class="eyebrow">${u().role === "director" ? "ОПЕРАЦИОННЫЙ КОНТРОЛЬ" : u().role === "admin" ? "АДМИНИСТРИРОВАНИЕ" : "ЕЖЕДНЕВНАЯ ОТЧЁТНОСТЬ"}</div>${headingHelp ? helpTitle(title, headingHelp, "h1") : `<h1>${title}</h1>`}<p>${desc}</p></div>${actions ? `<div class="heading-actions" data-tour="page-actions">${actions}</div>` : ""}</div>`;
  }
  function filters() {
    const month = monthStart(), week = shiftedDay(-6), yesterday = shiftedDay(-1);
    const selected = from === TODAY && to === TODAY ? "today" : from === month && to === TODAY ? "month" : from === week && to === TODAY ? "week" : from === yesterday && to === yesterday ? "yesterday" : "custom";
    const sections = window.ARZUScope.options(view);
    return `<div class="filters" data-tour="filters"><label class="filter-control">${I("calendar")}<select id="period-filter" aria-label="Период"><option value="today" ${selected === "today" ? "selected" : ""}>Сегодня</option><option value="month" ${selected === "month" ? "selected" : ""}>Текущий месяц</option><option value="week" ${selected === "week" ? "selected" : ""}>Последние 7 дней</option><option value="yesterday" ${selected === "yesterday" ? "selected" : ""}>Вчера</option><option value="custom" ${selected === "custom" ? "selected" : ""}>Выбрать период...</option></select></label>${u().role === "director" ? `<label class="filter-control">${I("factory")}<select id="dept-filter" aria-label="Подразделение">${sections.length > 1 ? `<option value="all" ${dept === "all" ? "selected" : ""}>${view === "finance" ? "Продажи и финансы" : "Все подразделения"}</option>` : ""}${sections.map(v => `<option value="${v}" ${dept === v ? "selected" : ""}>${DEPTS[v]}</option>`).join("")}</select></label>` : `<span class="filter-control">${deptIcon(u().dept)} ${DEPTS[u().dept]}</span>`}${H.button("filters")}<span class="period-label">${date(from)} — ${date(to)}</span><span class="live-badge"><i class="dot"></i><span class="connection-status">${connectionText()}</span></span></div>`;
  }
  function coverage(a) {
    return `<div class="coverage-strip" data-tour="coverage">${I("info")}<span><strong>${a.approvedCount} из ${a.expectedCount} ${previewActive() ? "демозаписей доступны" : "отчётов подтверждены"}</strong> · ${a.coverage < 100 ? "Показатели предварительные: есть непроверенные или отсутствующие данные." : "Данные выбранного периода полные."}</span>${H.button("coverage")}<div class="coverage-track"><i style="width:${a.coverage}%"></i></div><button data-action="pending-reports">Проверить ${I("arrow")}</button></div>`;
  }
  function spark(key) {
    const rows = agg()
      .series.filter((r) => Number.isFinite(r[key]))
      .map((r) => r[key]);
    if (!rows.length) return "";
    const min = Math.min(...rows) * 0.9,
      max = Math.max(...rows);
    return `<svg class="spark" viewBox="0 0 70 24" aria-hidden="true"><polyline points="${rows.map((v, i) => `${(i / Math.max(1, rows.length - 1)) * 70},${22 - ((v - min) / (max - min || 1)) * 19}`).join(" ")}" fill="none" stroke="var(--chart-primary)" stroke-width="1.5"/></svg>`;
  }
  function kpi(label, value, unit, key, icon, note, helpKey = key) {
    return `<section class="card kpi"><button type="button" class="kpi-main" data-action="${helpKey === "stockMin" ? "block-help" : "metric"}" data-key="${key}" data-help="${helpKey}"><span class="kpi-label">${label}${I(icon)}</span><span class="kpi-value">${compact(value, unit === "₸" ? 2 : 0)}<small>${unit}</small></span><span class="kpi-bottom"><span class="kpi-tag">${note}</span><span>${key === "balance" ? "на конец периода" : helpKey === "stockMin" ? "настройка" : "подтв. данные"}</span>${spark(key)}</span></button>${H.button(helpKey)}</section>`;
  }
  function overview() {
    const a = stats();
    const selected = window.ARZUScope.selected(view, dept), source = currentReports();
    const days = O?.dailySummary(source, D.rangeDays(from, to), selected) || "";
    const products = O?.productSummary(source, selected) || "";
    const mass = O?.massOverview(source, selected) || "";
    let body;
    if (dept === "production") {
      body = departmentKpis([kpi("Выпуск продукции", a.output, "ед.", "output", "factory", "Производство")]) +
        days + mass + `<div class="analytics-grid">${productionCard(a)}${productionDailyChart(a)}</div>` + products;
    } else if (dept === "sales") {
      body = departmentKpis([kpi("Продано продукции", a.units, "ед.", "units", "chart", "Продажи"),
        kpi("Выручка от продаж", a.revenue, "₸", "revenue", "chart", "Продажи")]) +
        days + mass + `<div class="analytics-single">${financeChart(a)}</div>` + products;
    } else if (dept === "finance") {
      body = departmentKpis([
        kpi("Поступления денег", a.receipts, "₸", "receipts", "wallet", "Внешние платежи"),
        kpi("Внешние выплаты", a.payments, "₸", "payments", "wallet", "По отчётам"),
        kpi("Деньги компании", a.balance, "₸", "balance", "wallet", "Остаток"),
      ]) + days + `<div class="analytics-grid">${financeChart(a)}${paymentBreakdown()}</div>`;
    } else if (dept === "warehouse") {
      body = warehouseKpis(a) + warehouseMovement();
    } else {
      body = `<section data-tour="kpis" class="kpi-grid" aria-label="Ключевые показатели">${kpi("Произведено продукции", a.output, "ед.", "output", "factory", "Производство")}${kpi("Продано продукции", a.units, "ед.", "units", "chart", "Продажи")}${kpi("Поступило денег", a.receipts, "₸", "receipts", "download", "Внешние платежи")}${kpi("Выплачено денег", a.payments, "₸", "payments", "upload", "Внешние платежи")}</section>` +
        days + mass + `<div class="analytics-grid">${financeChart(a)}${productionCard(a)}</div><div class="analytics-grid secondary-analytics">${productionDailyChart(a)}${paymentBreakdown()}</div>` + products;
    }
    return heading(
      "Обзор компании", `${date(TODAY)} · Каждый показатель начинается с данных.`,
      btn(`Отчёты<span class="pending-count-slot">${pendingBadge()}</span>`, "all-reports", "file", "primary overview-reports", 'data-all-dates="true"') +
        btn("Сравнить", "compare", "switch") + btn("Экспорт", "export", "download"),
    ) + reviewQueue() + filters() + departmentContent(coverage(a) + `<div class="department-overview">${body}</div>` +
      `<div class="bottom-grid"><section class="card" data-tour="latest-reports">${reportsPreview()}</section>${attention(a)}</div>`);
  }
  function departmentKpis(cards) {
    return `<section data-tour="kpis" class="kpi-grid department-kpis" style="--department-kpi-columns:${cards.length}" aria-label="Ключевые показатели подразделения">${cards.join("")}</section>`;
  }
  function departmentContent(html) {
    return `<div class="department-stage" data-department-stage><div class="department-content">${html}</div></div>`;
  }

  function financeSeriesKeys() {
    return window.ARZUScope.financeSeries(dept);
  }
  function financeChart(a) {
    if (!["all", "sales", "finance"].includes(dept)) return "";
    const series = {
      revenue: ["Выручка", "Выручка от продаж", "var(--chart-primary)"],
      receipts: ["Поступления", "Поступления", "var(--chart-secondary)"],
      payments: ["Выплаты", "Выплаты", "var(--chart-tertiary)"],
    };
    const keys = financeSeriesKeys();
    const visible = {revenue: false, receipts: false, payments: false};
    keys.forEach((key) => { visible[key] = seriesOn[key] === true; });
    const title = dept === "sales" ? "Динамика выручки" : dept === "finance" ? "Движение денег" : "Финансовая динамика";
    const description = dept === "sales" ? "Выручка от продаж" : dept === "finance" ? "Внешние поступления и выплаты" : "Выручка и движение денег";
    return `<section data-tour="finance-chart" class="card"><div class="card-head"><div>${helpTitle(title, "finance")}<p>${description} · ${date(from)} — ${date(to)}</p></div><div class="segmented" aria-label="Вид графика"><button class="${chartType === "area" ? "active" : ""}" data-action="chart-type" data-type="area">Области</button><button class="${chartType === "line" ? "active" : ""}" data-action="chart-type" data-type="line">Линии</button><button class="${chartType === "bar" ? "active" : ""}" data-action="chart-type" data-type="bar">Столбцы</button></div></div><div class="chart-summary">${keys.map((key) => `<div><div class="small-label">${series[key][1].toLocaleUpperCase("ru-RU")}</div><strong>${compact(a[key], 2)} <small>₸</small></strong></div>`).join("")}</div><div class="chart-wrap">${C.financeSVG(a.series, {type: chartType, seriesOn: visible, allowedSeries: keys})}</div><div class="chart-legend">${keys.map((key) => `<button class="legend-item ${visible[key] ? "" : "off"}" data-action="toggle-series" data-key="${key}" aria-pressed="${visible[key]}"><span class="legend-dot" style="background:${series[key][2]}"></span>${series[key][0]}</button>`).join("")}</div></section>`;
  }

  function productionDailyChart(a) {
    return C.productionCard(a.series, {
      dailyPlan: displaySettings().dailyPlan,
      from,
      to,
    });
  }
  function paymentBreakdown() {
    return C.paymentsCard(currentReports(), { from, to });
  }
  function productionCard(a) {
    let count = currentReports().filter(
        (r) => r.dept === "production" && r.status === "approved",
      ).length,
      plan = Number.isFinite(displaySettings().dailyPlan) ? D.rangeDays(from, to).length * displaySettings().dailyPlan : null,
      ratio = plan && a.output !== null ? (a.output / plan) * 100 : null,
      defect = a.output ? (a.defects / a.output) * 100 : null,
      miniScale = displaySettings().dailyPlan > 0 ? displaySettings().dailyPlan : Math.max(1, ...a.series.map((r) => r.output || 0));
    return `<section data-tour="production-plan" class="card production-card"><div class="card-head"><div>${helpTitle("Выполнение плана", "plan")}<p>Выпуск продукции · Подтверждено дней: ${count}</p></div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="subtle-tag">План / факт</span>${btn(Number.isFinite(displaySettings().dailyPlan) ? "Изменить план" : "Задать план", "nav", "settings", "small", 'data-view="settings"')}</div></div><div class="production-ring-wrap"><div class="ring"><svg viewBox="0 0 130 130" aria-hidden="true"><circle cx="65" cy="65" r="55" stroke="var(--chart-track)" stroke-width="10" fill="none"/><circle cx="65" cy="65" r="55" stroke="var(--chart-primary)" stroke-width="10" fill="none" ${ratio === null ? 'visibility="hidden"' : ""} stroke-dasharray="${Math.min(ratio || 0, 100) * 3.456} 345.6" stroke-linecap="round"/></svg><div class="ring-value"><strong>${ratio === null ? "—" : num(ratio, 1) + "%"}</strong><small>${plan === null ? "План не задан" : "от плана периода"}</small></div></div><div class="production-numbers"><div><span>Фактический выпуск</span><strong>${num(a.output)} <small>ед.</small></strong></div><div><span>План на период</span><strong>${plan === null ? "План не задан" : num(plan) + " <small>ед.</small>"}</strong></div></div></div><div class="production-foot"><div><span>Доля брака</span><strong>${num(defect, 2)} <small>%</small></strong></div><div><span>Расход сырья</span><strong>${available("production") ? num(a.raw / 1000, 1) : "—"} <small>т</small></strong></div><div><span>Порог брака</span><strong>${Number.isFinite(displaySettings().defectLimit) ? num(displaySettings().defectLimit) + " <small>%</small>" : "Порог не задан"}</strong></div></div><div class="production-mini" aria-hidden="true">${a.series.map((r) => `<i style="height:${r.output === null ? 2 : Math.max(4, (r.output / miniScale) * 24)}px;${r.output === null ? "background:var(--line)" : ""}"></i>`).join("")}</div></section>`;
  }
  function reportsPreview() {
    let rows = Object.keys(DEPTS)
      .filter((d) => dept === "all" || dept === d)
      .map(
        (d) =>
          currentReports()
            .filter((r) => r.dept === d)
            .sort((a, b) => b.date.localeCompare(a.date))[0],
      )
      .filter(Boolean);
    return `<div class="card-head table-head"><div>${helpTitle(dept === "all" ? "Отчёты подразделений" : `Последний отчёт · ${DEPTS[dept]}`, "reportsPreview")}<p>${dept === "all" ? "Последние данные по каждому участку" : "Последняя запись выбранного подразделения"}</p></div>${btn("Все отчёты", "all-reports", "arrow", "text small")}</div>${rows.length ? `<div class="table-container"><table><thead><tr><th>Подразделение</th><th>Дата</th><th>Ответственный</th><th>Статус</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr class="clickable" data-action="report" data-id="${r.id}"><td>${deptName(r.dept)}</td><td class="muted">${dateShort(r.date)}</td><td class="muted">${E(r.author.split(" ")[0])}</td><td>${reportBadge(r)}</td><td><button class="btn text small" data-action="report" data-id="${r.id}" aria-label="Открыть отчёт ${DEPTS[r.dept]}">${I("chevron")}</button></td></tr>`).join("")}</tbody></table></div>` : empty("В этом периоде отчётов нет")}`;
  }
  function attention(a) {
    let pending = pendingReports().length,
      returned = currentReports().filter((r) => r.status === "returned").length;
    return `<section data-tour="attention" class="card"><div class="card-head">${helpTitle("Требует внимания", "attention")}<span class="subtle-tag">${(pending ? 1 : 0) + (returned ? 1 : 0) + (a.coverage < 100 ? 1 : 0)} задачи</span></div><div class="attention-list">${pending ? `<button class="attention-item" data-action="pending-reports"><span class="attention-icon">${I("clock")}</span><span><strong>Ожидают проверки: ${pending}</strong><small>Проверьте данные перед включением в сводку</small></span>${I("chevron")}</button>` : ""}${returned ? `<button class="attention-item" data-action="returned-reports"><span class="attention-icon red">${I("refresh")}</span><span><strong>Есть отчёты на уточнении</strong><small>Ответственным переданы замечания</small></span>${I("chevron")}</button>` : ""}<button class="attention-item" data-action="coverage"><span class="attention-icon blue">${I("file")}</span><span><strong>${a.coverage < 100 ? "Данные периода неполные" : "Все данные подтверждены"}</strong><small>${a.approvedCount} / ${a.expectedCount} отчётов · открыть контроль полноты</small></span>${I("chevron")}</button></div></section>`;
  }
  function reportRows() {
    const me = u();
    return currentReports()
      .filter(
        (r) =>
          (me.role !== "staff" || r.dept === me.dept) &&
          (statusFilter === "all" || r.status === statusFilter) &&
          (!search ||
            [DEPTS[r.dept], r.author, dateShort(r.date), r.id, r.comment]
              .join(" ")
              .toLowerCase()
              .includes(search.toLowerCase())),
      )
      .sort((a, b) =>
        sort === "desc"
          ? b.date.localeCompare(a.date)
          : a.date.localeCompare(b.date),
      );
  }
  function reportTable(rows) {
    return rows.length
      ? `<div class="table-container"><table><thead><tr><th>Отчёт / участок</th><th><button class="sort-button" data-action="sort">Рабочая дата ${I("sort")}</button></th><th>Ответственный</th><th>Показатель</th><th>Статус</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr class="clickable" data-action="report" data-id="${r.id}"><td>${deptName(r.dept)}</td><td>${dateShort(r.date)}</td><td class="muted">${E(r.author)}</td><td>${r.noOperations ? "Без операций" : r.values[FIELDS[r.dept][0][0]] === null ? "—" : num(r.values[FIELDS[r.dept][0][0]]) + " " + FIELDS[r.dept][0][2]}</td><td>${reportBadge(r)}</td><td><button class="btn text small" data-action="report" data-id="${r.id}" aria-label="Открыть отчёт">${I("chevron")}</button></td></tr>`).join("")}</tbody></table></div>`
      : empty("Отчёты не найдены");
  }
  function reports() {
    const rows = reportRows(),
      me = u();
    return (
      heading(
        me.role === "staff" ? "Мои отчёты" : "Реестр отчётов",
        "От черновика до подтверждённых данных. Все изменения сохраняются в истории.",
        me.role === "staff"
          ? btn("Заполнить отчёт", "new-report", "plus", "primary")
          : btn("Экспорт CSV", "export", "download"),
      ) +
      filters() +
      departmentContent(`<section class="card"><div data-tour="report-registry"><div class="card-head table-head">${helpTitle("Список отчётов", "reports")}</div><div class="table-tools"><label class="input-search">${I("search")}<input id="report-search" value="${E(search)}" placeholder="Участок, автор или дата..." aria-label="Поиск отчётов"></label><select class="select" id="status-filter" aria-label="Статус отчёта"><option value="all">Все статусы</option>${["submitted", "approved", "returned", "draft"].map((s) => `<option value="${s}" ${statusFilter === s ? "selected" : ""}>${STATUS[s]}</option>`).join("")}</select><span class="muted" id="report-count" style="font-size:10px">Найдено: ${rows.length}</span></div></div><div id="report-results">${reportTable(rows)}</div><div class="table-caption">Общая база компании · Отсутствующий отчёт не означает ноль операций</div></section>`)
    );
  }
  function finances() {
    const header = heading("Финансы", "Продажи и движение денег по принятым отчётам.", btn("Сравнить периоды", "compare", "switch") + btn("Экспорт CSV", "export", "download")) + filters();
    if (!["all", "sales", "finance"].includes(dept)) return header + empty("Выберите продажи или финансы", "Этот раздел показывает только выручку и движение денег.");
    const a = stats(), cards = [];
    if (dept !== "finance") cards.push(kpi("Продано продукции", a.units, "ед.", "units", "chart", "Продажи"), kpi("Выручка", a.revenue, "₸", "revenue", "chart", "Продажи"));
    if (dept !== "sales") cards.push(kpi("Поступления", a.receipts, "₸", "receipts", "wallet", "Внешние"), kpi("Выплаты", a.payments, "₸", "payments", "wallet", "Внешние"), kpi("Остаток денег", a.balance, "₸", "balance", "wallet", "На дату"));
    const note = dept === "sales" ? "Выручка не равна поступлениям денег. Количество реализованной продукции и себестоимость доступны в исходных отчётах. Прибыль и дебиторская задолженность пока не рассчитываются." : "Прибыль не рассчитывается: методика себестоимости и финансового результата требует согласования. Внутренние переводы не входят во внешние поступления и выплаты. Учёт дебиторской задолженности пока не подключён. Начальный остаток денег не задан, поэтому остаток компании не рассчитывается.";
    const selected = window.ARZUScope.selected(view, dept), source = currentReports();
    return header + departmentContent(coverage(a) + departmentKpis(cards) + `<div class="${dept === "sales" ? "analytics-single" : "analytics-grid"}">${financeChart(a)}${dept === "sales" ? "" : paymentBreakdown()}</div><div class="info-box">${I("info")} ${note}</div>` +
      (O?.massOverview(source, selected) || "") + (O?.productSummary(source, selected) || "") + (dept === "sales" ? "" : cashLedger(source)));
  }

  function cashLedger(source) {
    if (!O) return "";
    const legacy = source.filter(r => r.dept === "finance" && r.status === "approved" && !r.details?.cash && !r.noOperations).length;
    return `<section class="card operations-card"><div class="card-head"><div>${helpTitle("Журнал денежных операций", "cashLedger")}<p>Поступления и выплаты из подтверждённых отчётов.${legacy ? ` Отчётов только с общими суммами: ${legacy}.` : ""}</p></div>${btn("Выгрузить журнал CSV", "export-ledger", "download", "small")}</div><div class="operations-filters"><label class="field"><span>Вид операции</span><select id="ledger-direction">${O.options([["all","Все операции"], ...O.directions], ledgerDirection)}</select></label><label class="field"><span>Назначение или контрагент</span><input id="ledger-query" type="search" maxlength="140" value="${E(ledgerQuery)}" placeholder="Поиск по журналу"></label></div><div id="ledger-results">${O.ledgerTable(source, ledgerDirection, ledgerQuery)}</div></section>`;
  }
  function catalog() {
    const groups = O.kindsForUser(u());
    if (!groups.some(([kind]) => kind === catalogKind)) catalogKind = groups[0][0];
    const canEdit = u().role !== "staff";
    return heading("Номенклатура", "Единый справочник готовой продукции, сырья и материалов.",
      btn("Добавить позицию", "catalog-edit", "plus", "primary")) +
      `<section class="card operations-card"><div class="card-head"><div>${helpTitle("Позиции справочника", "catalog")}<p>Готовая продукция доступна в отчётах выпуска и продаж. Сырьё и материалы заведены отдельно для следующего этапа учёта.</p></div></div><div class="operations-filters"><label class="field"><span>Группа</span><select id="catalog-kind">${O.options(groups, catalogKind)}</select></label><label class="field"><span>Статус</span><select id="catalog-status">${O.options([["all","Все позиции"],["active","Активные"],["archived","Архив"]], catalogStatus)}</select></label><label class="field"><span>Наименование или артикул</span><input id="catalog-query" type="search" maxlength="140" value="${E(catalogQuery)}" placeholder="Поиск по справочнику"></label></div><div id="catalog-results">${O.catalogTable(db.catalog || [], catalogKind, catalogQuery, catalogStatus, canEdit)}</div></section>`;
  }
  function catalogModal(id, inlineContext) {
    if (!u() || u().role === "staff" && (!["production", "sales", "warehouse"].includes(u().dept) || id)) return;
    const item = id ? (db.catalog || []).find(x => x.id === id) : null;
    if (id && !item) { toast("Позиция не найдена. Обновите справочник."); return; }
    const kind = inlineContext ? "finished" : catalogKind;
    modal(item ? "Изменить позицию" : "Добавить позицию", O.catalogForm(item, kind, db.revision, u()));
    const form = overlay.querySelector("#catalog-form");
    form.originContext = inlineContext;
    form.dataset.kind = item?.kind || O.kindsForUser(u()).find(([group]) => group === kind)?.[0] || O.kindsForUser(u())[0][0];
    form.addEventListener("input", () => O.updateCatalogForm(form));
    O.updateCatalogForm(form);
  }

  function production() {
    if (!["all", "production"].includes(dept)) return heading("Производство", "Выпуск, расход сырья и качество продукции.") + filters() + empty("Выберите производство", "Производственные показатели доступны для соответствующего подразделения.");
    const a = stats(),
      rows = currentReports().filter((r) => r.dept === "production");
    return (
      heading(
        "Производство",
        "Выпуск, расход сырья и качество продукции.",
        btn("Экспорт CSV", "export", "download"),
      ) +
      filters() +
      coverage(a) + (O?.massOverview(rows, ["production"]) || "") +
      `<div class="analytics-grid">${productionCard(a)}<section data-tour="quality" class="card full-card">${helpTitle("Контроль качества", "quality", "h2", "section-title")}<p class="section-desc">Доля брака по подтверждённым дням. Пороги задаёт администратор.</p>${
        a.series
          .filter((r) => r.hasProduction)
          .slice(-6)
          .map((r) => {
            const pct = r.output ? (r.defects / r.output) * 100 : null;
            return `<button class="stat-row" style="width:100%;background:transparent;text-align:left" data-action="chart-day" data-date="${r.date}"><span>${date(r.date)}</span><span style="flex:1;margin:0 18px"><span class="mini-progress"><i style="width:${Math.min(((pct || 0) / 4) * 100, 100)}%;${Number.isFinite(displaySettings().defectLimit) && pct > displaySettings().defectLimit ? "background:var(--amber)" : ""}"></i></span></span><strong class="${Number.isFinite(displaySettings().defectLimit) && pct > displaySettings().defectLimit ? "metric-warning" : ""}">${num(pct, 2)} %</strong></button>`;
          })
          .join("") || empty("Нет подтверждённых данных")
      }</section></div><div class="section-gap">${productionDailyChart(a)}</div>${O?.productSummary(rows, ["production"]) || ""}<section class="card"><div class="card-head table-head">${helpTitle("Исходные отчёты производства", "productionReports")}<span class="subtle-tag">${rows.length} записей</span></div>${reportTable(rows.sort((a, b) => b.date.localeCompare(a.date)))}</section>`
    );
  }
  function warehouseKpis(a) {
    const rows = currentReports().filter((r) => r.dept === "warehouse" && r.status === "approved");
    const last = readReports().filter((r) => r.dept === "warehouse" && r.status === "approved" && r.date <= to).sort((a,b) => b.date.localeCompare(a.date))[0];
    return departmentKpis([
      kpi("Остаток сырья", a.stock, "кг", "stock", "box", last ? date(last.date) : "Нет среза"),
      kpi("Поступило за период", rows.length ? rows.reduce((sum,r) => sum + r.values.received,0) : null, "кг", "received", "download", "По отчётам"),
      kpi("Выдано в производство", rows.length ? rows.reduce((sum,r) => sum + r.values.issued,0) : null, "кг", "issued", "upload", "По отчётам"),
      kpi("Минимальный запас", displaySettings().stockMin, "кг", "stock", "alert", Number.isFinite(displaySettings().stockMin) ? "Контрольный порог" : "Порог не задан", "stockMin"),
    ]) + `<div class="info-box ${a.stock !== null && Number.isFinite(displaySettings().stockMin) && a.stock < displaySettings().stockMin ? "amber" : ""}">${I("info")} Остаток — последний подтверждённый фактический срез ${last ? "за " + date(last.date) : ""}. Остатки разных дней не складываются. Поступления и выдача — потоки за выбранный период.</div>`;
  }
  function warehouseMovement() {
    const rows = currentReports().filter((r) => r.dept === "warehouse").sort((a,b) => b.date.localeCompare(a.date));
    return `<section data-tour="warehouse-movement" class="card"><div class="card-head table-head">${helpTitle("Движение сырья", "warehouseMovement")}<span class="subtle-tag">Сырьё · кг</span></div><div class="table-container"><table><thead><tr><th>Дата</th><th>Поступление, кг</th><th>Выдача, кг</th><th>Остаток, кг</th><th>Статус</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr class="clickable" data-action="report" data-id="${r.id}"><td>${dateShort(r.date)}</td><td>${num(r.values.received)}</td><td>${num(r.values.issued)}</td><td><strong>${num(r.values.stock)}</strong></td><td>${reportBadge(r)}</td><td>${btn("Открыть", "report", "chevron", "text small", `data-id="${r.id}"`)}</td></tr>`).join("")}</tbody></table>${rows.length ? "" : empty("Нет складских отчётов")}</div></section>`;
  }
  function warehouse() {
    const header = heading("Склад и сырьё", "Фактические остатки и движение материалов.", btn("Экспорт CSV", "export", "download")) + filters();
    if (!["all", "warehouse"].includes(dept)) return header + empty("Выберите склад", "Складские показатели доступны для соответствующего подразделения.");
    return header + warehouseKpis(agg()) + warehouseMovement();
  }

  function daily() {
    const me = u(),
      r = db.reports.find(
        (x) => x.dept === me.dept && x.date === (daily.date || TODAY),
      ),
      locked =
        r &&
        (["submitted", "approved"].includes(r.status) ||
          (r.authorId ? r.authorId !== me.id : r.author !== me.name));
    formFiles = r?.files ? [...r.files] : [];
    const operationKind = O?.formKind(me.dept, r, db.catalog, locked) || "";
    formDirty = false;
    return (
      heading(
        "Мой рабочий день",
        `${E(me.name)} · ${DEPTS[me.dept]}`,
        btn("Мои отчёты", "all-reports", "file"),
      ) +
      `<div class="form-grid"><section class="card full-card daily-card"><div class="form-meta"><div>${helpTitle("Ежедневный отчёт", {production:"dailyProduction",warehouse:"dailyWarehouse",sales:"dailySales",finance:"dailyFinance"}[me.dept], "h2", "section-title")}<span class="muted" style="font-size:10px">${DEPTS[me.dept]} · ${FIELDS[me.dept].length} показателя</span></div>${r ? badge(r.status) : '<span class="badge draft">Новый отчёт</span>'}</div>${r?.status === "returned" ? `<div class="info-box amber"><strong>Отчёт возвращён на уточнение</strong><br>${E(r.history.at(-1).action)}</div>` : ""}${locked ? `<div class="info-box">${(r.authorId ? r.authorId !== me.id : r.author !== me.name) ? "Отчёт этого участка за выбранный день создан другим ответственным. Его редактирование недоступно." : r.status === "approved" ? "Отчёт подтверждён и включён в показатели. Его изменение заблокировано." : "Отчёт отправлен руководителю. Дождитесь проверки."}</div>` : ""}<form id="daily-form" data-locked="${!!locked}" data-report-status="${r?.status || "new"}" data-base-version="${r?.version || 0}" data-report-id="${E(r?.id || "")}" novalidate><label class="field" data-tour="work-date" style="max-width:240px;margin-bottom:24px"><span>Рабочая дата</span><input type="date" id="work-date" name="date" value="${daily.date || TODAY}" min="2000-01-01" max="${TODAY}" required></label><div class="field-grid" data-tour="report-fields">${FIELDS[me.dept].map(([k, n, unit]) => `<label class="field"><span>${n} <span class="muted">*</span></span><div class="field-unit"><input type="number" inputmode="decimal" name="${k}" min="0" step="${unit === "ед." ? "1" : "0.01"}" max="1000000000000" placeholder="0" value="${r?.values?.[k] ?? (operationKind === "cash" && ["opex", "transfers"].includes(k) ? 0 : "")}" ${O?.derivedField(operationKind, me.dept, k) ? 'readonly title="Итог строк детализации"' : ""} ${locked ? "disabled" : ""} ${r?.noOperations && k !== "stock" ? "disabled" : ""} required><em>${unit}</em></div></label>`).join("")}</div><label class="check-label" data-tour="no-operations"><input type="checkbox" name="noOperations" ${r?.noOperations ? "checked" : ""} ${locked ? "disabled" : ""}><span>Операций за день не было<br><small class="muted">${me.dept === "warehouse" ? "Движения не было; фактический остаток укажите выше" : "Явное подтверждение, что нулевые значения корректны"}</small></span></label>${locked ? O?.reportDetails(r) || "" : O?.editor(operationKind, r, db.catalog) || ""}${!locked && ["production", "sales"].includes(me.dept) && !operationKind ? '<p class="local-note">Сводный ввод. Для новых отчётов детализация станет доступна после заполнения справочника готовой продукции.</p>' : ""}${me.dept === "finance" ? '<div class="info-box">Выплаты включают операционные расходы. Внутренние переводы указываются отдельно и не влияют на остаток денег компании.</div>' : ""}<hr class="form-divider"><label class="field" data-tour="report-comment"><span>Комментарий</span><textarea name="comment" placeholder="Особенности дня, причины отклонений..." maxlength="2000" ${locked ? "disabled" : ""}>${E(r?.comment || "")}</textarea></label>${r?.status === "returned" ? '<label class="field" style="margin-top:18px"><span>Причина исправления *</span><textarea name="reason" placeholder="Что изменено и почему" required></textarea></label>' : ""}<hr class="form-divider"><div data-tour="attachments">${helpTitle("Подтверждающие документы", "attachments", "h3")}${locked ? "" : `<div class="upload-options"><label class="upload-choice">${I("camera")}<strong>Сфотографировать</strong><small>Документ или показания</small><input type="file" id="camera-attachment" accept="image/*" capture="environment"></label><label class="upload-choice">${I("paperclip")}<strong>Выбрать файл</strong><small>Фото, Excel, CSV или PDF</small><input type="file" id="attachments" accept=".xlsx,.xls,.csv,.pdf,image/*" multiple></label></div><div class="upload-hint">До 10 МБ на файл · не более 20 вложений</div>`}<div id="file-list">${filesHTML(formFiles, !locked)}</div><div class="local-note">${I("info")} Файлы сохраняются на сервере вместе с отчётом и доступны руководителю. Автоимпорт из Excel не подключён.</div></div><div id="form-error" role="alert"></div><div class="form-actions" data-tour="report-actions"><span class="auto-save" id="save-state">${I("save")}${locked ? "Отчёт доступен для просмотра" : r?.status === "draft" ? "Черновик сохранён" : "Автосохранение черновика"}</span>${locked ? btn("Открыть отчёт", "report", "eye", "", `data-id="${r.id}"`) : `<button type="button" class="btn" data-action="save-draft">${I("save")}Сохранить черновик</button><button type="submit" class="btn primary">${I("arrow")}Отправить на проверку</button>`}</div></form></section><aside><section class="card full-card section-gap">${helpTitle("Как это работает", {production:"dailyProduction",warehouse:"dailyWarehouse",sales:"dailySales",finance:"dailyFinance"}[me.dept], "h2", "section-title")}<p class="section-desc">Один отчёт — один рабочий день.</p><ol class="timeline"><li><strong>Заполните показатели участка</strong><small>Неизвестные значения оставьте в черновике.</small></li><li><strong>Добавьте пояснения и файлы</strong><small>Для отклонений укажите причину.</small></li><li><strong>Отправьте руководителю</strong><small>После подтверждения данные попадут в сводку.</small></li></ol></section><section data-tour="staff-recent" class="card full-card">${helpTitle("Последние отчёты", "reports", "h2", "section-title")}${db.reports
        .filter((x) => x.dept === me.dept)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 4)
        .map(
          (r) =>
            `<button class="stat-row" style="width:100%;background:transparent;text-align:left" data-action="report" data-id="${r.id}"><span>${date(r.date)}</span>${reportBadge(r)}</button>`,
        )
        .join("")}</section></aside></div>`
    );
  }
  function filesHTML(files, editable = false) {
    return files
      .map(
        (f) =>
          `${isPhoto(f) ? `<figure class="attachment-photo"><button type="button" class="photo-open" data-action="view-photo" data-id="${E(f.id)}" data-name="${E(f.name)}" aria-label="Увеличить фото ${E(f.name)}"><img src="${photoURL(f.id)}" alt="${E(f.name)}" loading="lazy" decoding="async"></button><p class="photo-status" role="status">Загружаем фотографию…</p>` : ""}<div class="file-item">${I("paperclip")}<span>${E(f.name)} <small class="muted">${f.size ? num(f.size / 1024, 1) + " КБ" : ""}</small></span><button type="button" data-action="download-file" data-id="${E(f.id)}" data-name="${E(f.name)}" aria-label="Скачать ${E(f.name)}">${I("download")}</button>${editable ? `<button type="button" data-action="remove-file" data-id="${E(f.id)}" aria-label="Убрать файл">${I("close")}</button>` : ""}</div>${isPhoto(f) ? '</figure>' : ''}`,
      )
      .join("");
  }
  const photoURL = id => `/api/files/${encodeURIComponent(id)}?preview=1`;
  const isPhoto = file => /^image\/(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(file.type || "") || ((!file.type || file.type === "application/octet-stream") && /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(file.name || ""));
  function bindPhotos(root = document) {
    root.querySelectorAll(".attachment-photo img").forEach(img => {
      const status = img.closest(".attachment-photo")?.querySelector(".photo-status");
      const loaded = () => { if (status) status.hidden = true; };
      const failed = () => { if (status) { status.hidden = false; status.textContent = "Не удалось показать фотографию. Проверьте соединение или скачайте файл. Формат HEIC может не поддерживаться браузером."; } };
      img.addEventListener("load", loaded); img.addEventListener("error", failed);
      if (img.complete) { if (img.naturalWidth) loaded(); else failed(); }
    });
  }
  function showPhoto(id, name) {
    if (helpLayer) return;
    const trigger = document.activeElement;
    transitionDialog(() => {
      const content = document.createDocumentFragment(), previousReturnFocus = modalReturnFocus;
      while (overlay.firstChild) content.appendChild(overlay.firstChild);
      modal("Просмотр фотографии", `<figure class="attachment-photo photo-large"><img src="${photoURL(id)}" alt="${E(name)}"><p class="photo-status" role="status">Загружаем фотографию…</p></figure>`, btn("Скачать оригинал", "download-file", "download", "", `data-id="${E(id)}" data-name="${E(name)}"`), true);
      helpLayer = {content, trigger, previousReturnFocus};
      bindPhotos(overlay);
    });
  }
  function team() {
    return (
      heading(
        "Сотрудники",
        "Команда и распределение ответственности по участкам.",
        btn("Добавить сотрудника", "add-user", "plus", "primary", 'data-tour="team-create"'),
      ) +
      `<div class="info-box">${I("shield")} Учётные записи хранятся в общей базе. Логин и пароль настраиваются кнопкой «Доступ». Приглашения по почте не отправляются.</div><section data-tour="team-list" class="card"><div class="table-tools"><label class="input-search">${I("search")}<input id="team-search" placeholder="Найти сотрудника..." aria-label="Поиск сотрудников"></label><span class="muted" style="font-size:10px">${db.users.length} пользователей</span></div><div class="table-container"><table><thead><tr><th>Сотрудник</th><th>Роль</th><th>Участок</th><th>Статус</th><th></th></tr></thead><tbody id="team-results">${teamRows(db.users)}</tbody></table></div></section>`
    );
  }
  function teamRows(users) {
    return users
      .map(
        (x) =>
          `<tr><td><div style="display:flex;align-items:center;gap:10px"><span class="avatar">${initials(x.name)}</span><div><strong>${E(x.name)}</strong><br><small class="muted">${E(x.email)}</small></div></div></td><td>${ROLES[x.role]}<br><small class="muted">Логин: ${E(A.getLogin(x.id) || "не настроен")}</small></td><td class="muted">${DEPTS[x.dept] || (x.role === "director" ? "Все участки" : "Управление доступом")}</td><td>${badge(x.status)}</td><td>${btn("Изменить", "edit-user", "settings", "text small", `data-id="${x.id}"`)} ${btn("Доступ", "credentials", "shield", "text small", `data-id="${x.id}"`)}</td></tr>`,
      )
      .join("");
  }
  function access() {
    return (
      heading(
        "Роли и доступы",
        "Права привязаны к роли и участку сотрудника.",
      ) +
      `<div class="info-box">${I("info")} Вход и права доступа проверяются сервером. Сотрудники видят только свои отчёты; руководитель — производственные и финансовые данные; администратор управляет доступами.</div><section data-tour="access-matrix" class="card section-gap"><div class="card-head table-head"><h2>Матрица доступа</h2><span class="subtle-tag">3 роли</span></div><div class="table-container"><table class="permissions"><thead><tr><th>Действие</th><th>Руководитель</th><th>Администратор</th><th>Сотрудник</th></tr></thead><tbody>${[
        ["Просмотр финансов и общей сводки", 1, 0, 0],
        ["Ввод отчёта своего участка", 0, 0, 1],
        ["Исправление возвращённого отчёта", 0, 0, 1],
        ["Подтверждение и возврат отчётов", 1, 0, 0],
        ["Управление сотрудниками и ролями", 0, 1, 0],
        ["План выпуска продукции", 1, 1, 0],
        ["Редактирование номенклатуры", 1, 1, 0],
        ["Пороги брака и запаса сырья", 0, 1, 0],
        ["Журнал системных событий", 1, 1, 0],
      ]
        .map(
          ([n, ...v]) =>
            `<tr><td>${n}</td>${v.map((x) => `<td class="${x ? "permission-check" : "permission-cross"}">${I(x ? "check" : "close")}</td>`).join("")}</tr>`,
        )
        .join(
          "",
        )}</tbody></table></div></section><section class="card full-card"><h2 class="section-title">Назначение доступа</h2><p class="section-desc">У каждого сотрудника один ответственный участок. Измените роль или участок в карточке сотрудника.</p>${btn("Перейти к сотрудникам", "nav", "users", "", 'data-view="team"')}</section>`
    );
  }
  function settings() {
    if (previewActive()) return heading("План производства", "Пример плана для демонстрации графиков.") + `<section class="card full-card"><h2>Демонстрационный план: 1 500 ед. в день</h2><p class="section-desc">Это пример, а не утверждённый план компании. Для настройки рабочего плана перейдите к реальным данным.</p>${btn("Перейти к рабочему плану", "toggle-preview", "arrow", "primary")}</section>`;
    const director = u().role === "director";
    const extraFields = director ? "" : `<label class="field" style="margin-bottom:18px"><span>Порог доли брака, %</span><input type="number" name="defectLimit" min="0" max="100" step="0.01" value="${displaySettings().defectLimit ?? ""}" placeholder="Порог не задан"></label><label class="field"><span>Минимальный запас сырья, кг</span><input type="number" name="stockMin" min="0" step="1" value="${displaySettings().stockMin ?? ""}" placeholder="Порог не задан"></label>`;
    return heading(director ? "План производства" : "Настройки платформы", director ? "Единый дневной план выпуска для производственных графиков." : "Планы и контрольные ориентиры компании.") +
      `<div class="two-col"><section class="card full-card">${helpTitle(director ? "Дневной план выпуска" : "Планы и контрольные пороги", director ? "planSettings" : "settings", "h2", "section-title")}<p class="section-desc">${director ? "Укажите согласованный план выпуска в единицах за день. Он сохранится в общей базе и будет доступен администратору." : "Укажите согласованные планы и допуски компании."} Пустое поле отключает план${director ? "" : " или порог"}; ноль — заданное значение.</p><form id="settings-form" data-tour="${director ? "plan-settings" : "platform-settings"}" data-base-revision="${db.revision}"><label class="field" style="margin-bottom:18px"><span>План выпуска в день, ед.</span><input type="number" name="dailyPlan" min="0" step="1" value="${displaySettings().dailyPlan ?? ""}" placeholder="План не задан"></label>${extraFields}<div class="info-box">${I("info")} План периода = дневной план × календарные дни. Рабочий календарь пока не настроен; изменение плана применяется также к прошлым периодам.</div><div id="settings-error" role="alert"></div><div class="form-actions"><button class="btn primary" type="submit">${I("save")}${director ? "Сохранить план" : "Сохранить настройки"}</button></div></form></section><aside>${director ? `<section class="card full-card section-gap"><h2 class="section-title">Как план появится на графиках</h2><ol class="timeline"><li><strong>Сохраните дневной план</strong><small>План задаётся руководителем или администратором.</small></li><li><strong>Примите производственные отчёты</strong><small>Только подтверждённый выпуск входит в факт.</small></li><li><strong>Откройте производство</strong><small>План и процент выполнения пересчитаются для выбранного периода.</small></li></ol>${btn("Открыть производство", "nav", "factory", "", 'data-view="production"')}</section><section class="card full-card"><h2 class="section-title">Контрольные пороги</h2><p class="section-desc">Порог доли брака и минимальный запас сырья по-прежнему настраивает администратор.</p></section>` : `<section class="card full-card section-gap"><h2 class="section-title">Источники данных</h2><div class="stat-row"><span>Ежедневные формы</span><strong>Общая база</strong></div><div class="stat-row"><span>Excel / CSV</span><strong>Вложения к отчётам</strong></div><div class="stat-row"><span>Обмен с 1С</span><strong class="muted">Не подключён</strong></div><p class="section-desc" style="margin-top:17px;margin-bottom:0">Формат обмена и версия 1С пока неизвестны. Подключение не имитируется.</p></section><section class="card full-card"><h2 class="section-title">Общая база</h2><p class="section-desc">Руководитель и администратор могут задавать план выпуска. Пороги брака и запасов доступны администратору. Все изменения сохраняются в журнале.</p></section>`}</aside></div>`;
  }
  function journal() {
    return (
      heading(
        "Журнал действий",
        "Кто, когда и что изменил · время Алматы (UTC+5).",
      ) +
      `<section data-tour="journal-list" class="card full-card">${
        db.events
          .slice()
          .sort((a, b) => b.at.localeCompare(a.at))
          .map(
            (ev) =>
              `<div class="journal-item"><span class="dept-icon ${ev.type === "returned" ? "warehouse" : ""}">${I(ev.type === "approved" ? "check" : ev.type === "returned" ? "refresh" : "clock")}</span><div><strong>${E(ev.action)}</strong><p>${E(ev.detail || "")}</p><small>${E(actorName(ev.actor, ev.actorId))} · ${time(ev.at)}</small></div>${ev.reportId && u().role === "director" ? btn("Отчёт", "report", "chevron", "text small", `data-id="${ev.reportId}"`) : ""}</div>`,
          )
          .join("") || empty("Журнал пока пуст")
      }</section>`
    );
  }
  function content() {
    const map = {
      overview,
      finance: finances,
      production,
      warehouse,
      reports,
      daily,
      team,
      access,
      settings,
      journal,
      catalog,
    };
    const allowed =
      u().role === "director"
        ? [
            "overview",
            "finance",
            "production",
            "warehouse",
            "catalog",
            "settings",
            "reports",
            "journal",
          ]
        : u().role === "admin"
          ? ["team", "access", "catalog", "settings", "journal"]
          : ["daily", "reports", ...(["production", "sales", "warehouse"].includes(u().dept) ? ["catalog"] : [])];
    if (!allowed.includes(view)) view = allowed[0];
    normalizeDepartment();
    return map[view]();
  }
  function dialogIsClosing() {
    return overlay.firstChild?.classList?.contains("motion-closing") || false;
  }
  function transitionDialog(commit) {
    const original = overlay.firstChild, originalUser = userId;
    if (!original) { commit(); return; }
    if (dialogIsClosing()) return;
    let reduced = true;
    try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (_) { /* Close immediately without motion support. */ }
    if (reduced) { commit(); return; }
    // Reverse from the current painted frame when dismissal interrupts entrance.
    try {
      [original, original.querySelector(".modal,.drawer")].filter(Boolean).forEach((node) => {
        const painted = window.getComputedStyle(node);
        node.style.opacity = painted.opacity;
        node.style.transform = painted.transform;
      });
    } catch (_) { /* Dismissal still succeeds if computed styles are unavailable. */ }
    original.classList.add("motion-closing");
    const exit = {original, user: originalUser, timer: null};
    dialogExit = exit;
    exit.timer = setTimeout(() => {
      if (dialogExit !== exit) return;
      dialogExit = null;
      if (overlay.firstChild === original && userId === originalUser) commit();
    }, 220);
  }
  function dismissModal() {
    transitionDialog(() => closeModal());
  }
  function cancelDialogExit() {
    if (dialogExit) clearTimeout(dialogExit.timer);
    dialogExit = null;
  }
  function resetDialog(frame) {
    if (!frame) return;
    frame.classList.remove("motion-closing");
    [frame, frame.querySelector(".modal,.drawer")].filter(Boolean).forEach(node => {
      node.style.opacity = ""; node.style.transform = "";
    });
  }
  function closeModal(all = false) {
    cancelDialogExit();
    if (helpLayer && !all) {
      const previous = helpLayer;
      helpLayer = null;
      overlay.replaceChildren(previous.content);
      resetDialog(overlay.firstChild);
      modalReturnFocus = previous.previousReturnFocus;
      document.body.style.overflow = overlay.firstChild ? "hidden" : "";
      previous.trigger?.focus?.();
      return;
    }
    helpLayer = null;
    overlay.innerHTML = "";
    document.querySelector(".tooltip")?.remove();
    document.body.style.overflow = "";
    modalReturnFocus?.focus?.();
  }
  function showBlockHelp(key) {
    if (!Object.prototype.hasOwnProperty.call(H.topics, key) || helpLayer) return;
    const topic = H.topics[key], trigger = document.activeElement;
    transitionDialog(() => openBlockHelp(key, topic, trigger));
  }
  function openBlockHelp(key, topic, trigger) {
    const content = document.createDocumentFragment();
    const previousReturnFocus = modalReturnFocus;
    while (overlay.firstChild) content.appendChild(overlay.firstChild);
    modal(topic.title, H.render(key, {
      from, to, dept, days: D.rangeDays(from, to).length, departments: window.ARZUScope.selected(view, dept),
    }), btn("Понятно", "close", "", "primary"));
    helpLayer = { content, trigger, previousReturnFocus };
    overlay.querySelector(".modal").classList.add("block-help-modal");
  }
  function modal(title, body, actions = "", wide = false) {
    cancelDialogExit();
    if (helpLayer) closeModal(true);
    modalReturnFocus = document.activeElement;
    overlay.innerHTML = `<div class="overlay"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${E(title)}"><div class="modal-heading"><h2>${title}</h2><button class="icon-button" data-action="close" aria-label="Закрыть">${I("close")}</button></div>${body}${actions ? `<div class="modal-actions">${actions}</div>` : ""}</section></div>`;
    document.body.style.overflow = "hidden";
    setTimeout(
      () => overlay.querySelector("input,select,textarea,button")?.focus(),
      0,
    );
  }
  function showReport(id) {
    cancelDialogExit();
    const r = readReports().find((x) => x.id === id) || db.reports.find((x) => x.id === id),
      me = u();
    if (
      !r ||
      me.role === "admin" ||
      (me.role === "staff" && r.dept !== me.dept)
    ) {
      toast("Этот отчёт недоступен для выбранной роли.");
      return;
    }
    if (helpLayer) closeModal(true);
    modalReturnFocus = document.activeElement;
    overlay.innerHTML = `<div class="overlay drawer-overlay"><section class="drawer" id="report-review" data-report-id="${E(r.id)}" role="dialog" aria-modal="true" aria-label="Детали отчёта"><div class="modal-heading"><div><div class="eyebrow">ИСХОДНЫЕ ДАННЫЕ</div><h2>${DEPTS[r.dept]}</h2><p>Отчёт за ${dateShort(r.date)}</p></div><button class="icon-button" data-action="close" aria-label="Закрыть">${I("close")}</button></div><div style="display:flex;justify-content:space-between;align-items:center">${reportBadge(r)}<span class="report-id">${E(r.id)}</span></div><div id="review-error" role="alert"></div><div class="detail-values">${FIELDS[r.dept].map(([k, n, un]) => `<div class="stat-row"><span>${n}</span><strong>${num(r.values[k], un === "₸" ? 2 : 0)} ${un}</strong></div>`).join("")}</div>${O?.reportDetails(r) || ""}${r.noOperations ? '<div class="info-box">Ответственный подтвердил: операций за день не было.</div>' : ""}<div class="stat-row"><span>Ответственный</span><strong>${E(r.author)}</strong></div>${r.comment ? `<div style="margin:20px 0"><div class="eyebrow">КОММЕНТАРИЙ</div><p style="font-size:11px;color:var(--muted);line-height:1.8">${E(r.comment)}</p></div>` : ""}${r.returnReason ? `<div class="info-box amber"><strong>Причина возврата</strong><br>${E(r.returnReason)}</div>` : ""}${r.files.length ? `${helpTitle("Вложения", "attachments", "h3")}${filesHTML(r.files)}` : ""}${me.role === "director" && r.status === "submitted" ? `<div class="drawer-actions">${btn("Вернуть на уточнение", "return", "refresh", "", `data-id="${r.id}" data-base-revision="${db.revision}"`)}${btn("Принять отчёт", "approve", "check", "primary", `data-id="${r.id}" data-base-revision="${db.revision}"`)}</div>` : ""}${me.role === "staff" && ["draft", "returned"].includes(r.status) && (r.authorId ? r.authorId === me.id : r.author === me.name) ? `<div class="drawer-actions">${btn(r.status === "returned" ? "Исправить отчёт" : "Продолжить заполнение", "edit-report", "file", "primary", `data-date="${r.date}"`)}</div>` : ""}<hr class="form-divider">${helpTitle("История отчёта", "history", "h3")}<ol class="timeline">${r.history
      .slice()
      .reverse()
      .map(
        (h) =>
          `<li><strong>${E(h.action)}</strong><small>${E(actorName(h.actor, h.actorId))} · ${time(h.at)}</small>${h.reason ? `<div class="history-change">Причина: ${E(h.reason)}</div>` : ""}${
            h.oldValues && h.newValues
              ? FIELDS[r.dept]
                  .filter(([k]) => h.oldValues[k] !== h.newValues[k])
                  .map(
                    ([k, n, un]) =>
                      `<div class="history-change">${n}: ${num(h.oldValues[k])} → ${num(h.newValues[k])} ${un}</div>`,
                  )
                  .join("")
              : ""
          }${h.detailChanges?.length ? operationHistory(h.detailChanges) : ""}</li>`,
      )
      .join("")}</ol></section></div>`;
    document.body.style.overflow = "hidden";
    overlay.querySelector("button")?.focus();
    bindPhotos(overlay);
  }
  function operationHistory(changes) {
    const describe = (row) => {
      if (!row) return "—";
      if ("itemId" in row) return [row.name || "Позиция не выбрана", num(row.quantity) + " " + row.unit,
        O.packageText(row.package)].join(" · ");
      return [O?.directionLabel(row.direction), num(row.amount, 2) + " ₸", row.purpose, row.party].filter(Boolean).join(" · ");
    };
    return `<details class="history-change"><summary>Детализация: строк изменено — ${changes.length}</summary>${changes.map(change =>
      `<div>${E(describe(change.old))} → ${E(describe(change.new))}</div>`).join("")}</details>`;
  }
  function dayDetails(d) {
    const rows = readReports().filter(
      (r) => r.date === d && window.ARZUScope.selected(view, dept).includes(r.dept),
    );
    modal(
      `${date(d)} · исходные записи`,
      `<p>Непроверенные записи не включены в показатели.</p>${rows.map((r) => `<button class="stat-row" style="width:100%;background:transparent;text-align:left;gap:10px" data-action="report" data-id="${r.id}"><span style="color:var(--ink)">${DEPTS[r.dept]}<small style="display:block;color:var(--muted);margin-top:5px">${FIELDS[r.dept].map(([k, n, un]) => `${n}: ${num(r.values[k], un === "₸" ? 2 : 0)} ${un}`).join(" · ")}</small></span>${reportBadge(r)}</button>`).join("") || empty("За этот день отчётов нет", "Пропуск не считается нулём.")}`,
      btn("Закрыть", "close"),
    );
  }
  function metricDetails(key) {
    const maps = {
        revenue: ["Выручка от продаж", "sales", "revenue", "₸"],
        receipts: ["Поступления денег", "finance", "receipts", "₸"],
        payments: ["Внешние выплаты", "finance", "payments", "₸"],
        output: ["Выпуск продукции", "production", "output", "ед."],
        units: ["Продано продукции", "sales", "units", "ед."],
        balance: ["Остаток денег", "finance", null, "₸"],
        stock: ["Остаток сырья", "warehouse", "stock", "кг"],
        received: ["Поступление сырья", "warehouse", "received", "кг"],
        issued: ["Выдача сырья", "warehouse", "issued", "кг"],
      },
      [title, d, field, unit] = maps[key] || maps.revenue;
    let rows = readReports()
      .filter(
        (r) =>
          r.dept === d &&
          r.status === "approved" &&
          r.date <= to &&
          (["balance", "stock"].includes(key) || r.date >= from) &&
          (dept === "all" || dept === d || ["balance", "stock"].includes(key)),
      )
      .sort((a, b) => b.date.localeCompare(a.date));
    if (key === "stock") rows = rows.slice(0, 1);
    const value =
      key === "balance"
        ? agg().balance
        : key === "stock"
          ? agg().stock
          : rows.length
            ? rows.reduce((s, r) => s + (r.values[field] || 0), 0)
            : null;
    modal(
      title,
      `<div class="compare-box"><div><small>${key === "balance" || key === "stock" ? "Срез на " + date(to) : date(from) + " — " + date(to)}</small><strong>${num(value, unit === "₸" ? 2 : 0)} ${unit}</strong></div><div><small>Источник</small><strong style="font-size:15px">${DEPTS[d]}</strong></div></div><div class="info-box">${key === "balance" ? "Начальный остаток денег не задан. Остаток не рассчитывается, пока начальный баланс и дата среза не согласованы. Внешние поступления и выплаты показаны отдельно; внутренние переводы исключены." : key === "stock" ? "Последний подтверждённый фактический остаток. Ежедневные остатки не суммируются." : "Сумма показателя только из подтверждённых отчётов выбранного периода."}</div><div style="max-height:350px;overflow:auto">${rows.map((r) => `<button class="stat-row" style="width:100%;background:transparent;text-align:left" data-action="report" data-id="${r.id}"><span>${date(r.date)}<small style="display:block;color:var(--muted);margin-top:4px">${E(r.author)}</small></span><strong>${key === "balance" ? `${money(r.values.receipts)} / ${money(r.values.payments)}` : num(r.values[field], unit === "₸" ? 2 : 0) + " " + unit} ${I("chevron")}</strong></button>`).join("") || empty("Нет подтверждённых данных")}</div>`,
      btn("Закрыть", "close"),
    );
  }
  function compare() {
    modal(
      "Сравнение периодов",
      `<p>Сравнение учитывает выбранное подразделение и подтверждённые отчёты. При неполных данных процент изменения скрыт.</p><div class="field-grid"><label class="field"><span>Период A: начало</span><input type="date" id="a-from" value="${shiftedDay(-13)}" max="${TODAY}"></label><label class="field"><span>Период A: конец</span><input type="date" id="a-to" value="${shiftedDay(-7)}" max="${TODAY}"></label><label class="field"><span>Период B: начало</span><input type="date" id="b-from" value="${shiftedDay(-6)}" max="${TODAY}"></label><label class="field"><span>Период B: конец</span><input type="date" id="b-to" value="${TODAY}" max="${TODAY}"></label></div><div id="comparison-result"></div>`,
      btn("Пересчитать", "compare-calc", "refresh", "primary"),
      true,
    );
    calculateCompare();
  }
  function calculateCompare() {
    const el = overlay.querySelector("#comparison-result");
    if (!el) return;
    const val = (id) => overlay.querySelector("#" + id).value,
      aFrom = val("a-from"),
      aTo = val("a-to"),
      bFrom = val("b-from"),
      bTo = val("b-to");
    if (![aFrom, aTo, bFrom, bTo].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
      el.innerHTML =
        '<div class="error-text">Для сравнения укажите корректные даты.</div>';
      return;
    }
    if ([aFrom,aTo,bFrom,bTo].some((day) => day < "2000-01-01") || Date.parse(aTo) - Date.parse(aFrom) > 365 * 86400000 || Date.parse(bTo) - Date.parse(bFrom) > 365 * 86400000) { el.innerHTML = '<div class="error-text">Укажите период не более года, начиная с 2000 года.</div>'; return; }
    const da = D.rangeDays(aFrom, aTo),
      dd = D.rangeDays(bFrom, bTo);
    if (!da.length || !dd.length || da.length > 366 || dd.length > 366 || aTo > TODAY || bTo > TODAY) {
      el.innerHTML =
        '<div class="error-text">Укажите корректные периоды до текущей даты.</div>';
      return;
    }
    const a = aggregateScope(aFrom, aTo),
      b = aggregateScope(bFrom, bTo),
      full = a.coverage === 100 && b.coverage === 100,
      same = da.length === dd.length;
    const selected = window.ARZUScope.selected(view, dept);
    const metrics = [
      ...(selected.includes("sales") ? [["Продано", "units", "ед."], ["Выручка", "revenue", "₸"]] : []),
      ...(selected.includes("finance") ? [["Поступления", "receipts", "₸"], ["Выплаты", "payments", "₸"]] : []),
      ...(selected.includes("production") ? [["Выпуск", "output", "ед."]] : []),
      ...(selected.length === 1 && selected[0] === "warehouse" ? [["Поступление сырья", "received", "кг"], ["Выдача сырья", "issued", "кг"], ["Остаток на конец периода", "stock", "кг"]] : []),
    ];
    const hasValue = (data, key) => ["received", "issued", "stock"].includes(key) ? Number.isFinite(data[key]) : data.series.some(r => r[key] !== null);
    el.innerHTML = `<div class="compare-box"><div><small>Период A · ${da.length} дн.</small><strong>${a.approvedCount}/${a.expectedCount} отчётов</strong></div><div><small>Период B · ${dd.length} дн.</small><strong>${b.approvedCount}/${b.expectedCount} отчётов</strong></div></div>${!full || !same ? '<div class="info-box amber">Процент изменения не показан: ' + (!full ? "данные неполные." : "периоды разной длины.") + "</div>" : ""}<div class="table-container"><table><thead><tr><th>Показатель</th><th>Период A</th><th>Период B</th><th>Изменение</th></tr></thead><tbody>${metrics
      .map(
        ([n, k, un]) =>
          `<tr><td>${n}</td><td>${hasValue(a, k) ? num(a[k]) : "—"} ${un}</td><td>${hasValue(b, k) ? num(b[k]) : "—"} ${un}</td><td>${full && same && a[k] > 0 ? (b[k] >= a[k] ? "+" : "") + num(((b[k] - a[k]) / a[k]) * 100, 1) + " %" : "—"}</td></tr>`,
      )
      .join("")}</tbody></table></div>`;
  }
  function showCoverage() {
    const days = D.rangeDays(from, to),
      ds = window.ARZUScope.selected(view, dept),
      missing = [];
    days.forEach((day) =>
      ds.forEach((d) => {
        const r = readReports().find((x) => x.date === day && x.dept === d);
        if (!r || r.status !== "approved") missing.push({ day, d, r });
      }),
    );
    modal(
      "Полнота данных",
      `<p>Пропущенные и непроверенные отчёты за ${date(from)} — ${date(to)}. Пропуски не заменяются нулями.</p>${missing.map(({ day, d, r }) => `<div class="stat-row"><span>${DEPTS[d]} · ${date(day)}</span>${r ? `<button class="btn text small" data-action="report" data-id="${r.id}">${reportBadge(r)}</button>` : '<span class="badge draft">Не сдан</span>'}</div>`).join("") || empty("Все отчёты подтверждены", "Покрытие выбранного периода — 100%.")}`,
      btn("Закрыть", "close"),
    );
  }
  function userModal(id) {
    const x = db.users.find((x) => x.id === id);
    modal(
      x ? "Изменить сотрудника" : "Добавить сотрудника",
      `<form id="user-form" data-id="${x?.id || ""}" data-base-revision="${db.revision}"><label class="field"><span>Имя и фамилия</span><input name="name" value="${E(x?.name || "")}" placeholder="Имя Фамилия" required maxlength="160"></label><label class="field"><span>Электронная почта</span><input type="email" name="email" value="${E(x?.email || "")}" placeholder="name@company.kz" required></label><div class="field-grid"><label class="field"><span>Роль</span><select name="role">${Object.entries(
        ROLES,
      )
        .map(
          ([v, n]) =>
            `<option value="${v}" ${(x?.role || "staff") === v ? "selected" : ""}>${n}</option>`,
        )
        .join(
          "",
        )}</select></label><label class="field"><span>Участок сотрудника</span><select name="dept">${Object.entries(
        DEPTS,
      )
        .map(
          ([v, n]) =>
            `<option value="${v}" ${x?.dept === v ? "selected" : ""}>${n}</option>`,
        )
        .join(
          "",
        )}</select></label><label class="field full"><span>Статус</span><select name="status">${["active", "invited", "disabled"].map((s) => `<option value="${s}" ${(x?.status || "invited") === s ? "selected" : ""}>${STATUS[s]}</option>`).join("")}</select></label></div><div class="local-note">${I("info")} Учётная запись сохраняется на сервере. После создания настройте логин и пароль кнопкой «Доступ». Письмо не отправляется.</div><div id="user-error" role="alert"></div><div class="modal-actions">${btn("Отмена", "close")}<button class="btn primary" type="submit">Сохранить</button></div></form>`,
    );
  }
  function about() {
    modal("О платформе ARZU", `<p>Общая база ежедневных отчётов компании «Та-мак». Доступ и права проверяются сервером. Сессия хранится в защищённой cookie; отчёты не зависят от браузера сотрудника.</p><div class="info-box"><strong>${connectionText()}</strong><br>Данные автоматически проверяются каждые 4 секунды. При отсутствии связи изменения не считаются сохранёнными.</div><p>В сводку входят только принятые руководителем отчёты. Начальный остаток денег не задан: остаток не рассчитывается, пока финансовая методика не согласована. Интеграции с 1С и автоимпорт Excel не подключены.</p>`, btn("Понятно", "close", "check", "primary"));
  }
  function help() {
    modal(
      "Работа с платформой",
      `<ol class="timeline"><li><strong>Сотрудник заполняет день</strong><small>Войдите по логину своего участка. Заполните поля, добавьте файлы и сохраните черновик.</small></li><li><strong>Отправка на проверку</strong><small>Все обязательные поля должны быть заполнены. Дублирование даты и участка блокируется.</small></li><li><strong>Руководитель проверяет</strong><small>В реестре откройте отчёт и примите его либо верните с причиной.</small></li><li><strong>Показатели обновляются</strong><small>Сводка использует только подтверждённые данные. Карточки и дни графика раскрывают источники.</small></li><li><strong>Исправления видны в истории</strong><small>Вернувшийся отчёт редактирует его автор с указанием причины. Подтверждённый отчёт заблокирован.</small></li></ol><div class="local-note">${I("logout")} Для другого аккаунта выйдите через значок внизу меню и введите его логин и пароль.</div>`,
      btn("Понятно", "close", "check", "primary"),
    );
  }
  const csvCell = (value) => {
    let text = String(value ?? "");
    if (/^\s*[=+@-]|^[\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const csvBlob = lines => new Blob(
    ["\ufeff" + lines.map(row => row.map(csvCell).join(";")).join("\r\n")], {type: "text/csv;charset=utf-8"});
  function exportLedger() {
    const rows = O.ledgerRows(currentReports(), ledgerDirection, ledgerQuery);
    if (!rows.length) { toast("Нет операций для выгрузки по выбранным фильтрам."); return; }
    const lines = [["Дата", "Вид операции", "Сумма, ₸", "Назначение", "Плательщик / получатель", "Отчёт"],
      ...rows.map(row => [row.report.date, O.directionLabel(row.direction), row.amount, row.purpose, row.party, row.report.id])];
    download(csvBlob(lines), `ARZU-${previewActive() ? "ДЕМО-" : ""}денежные-операции-${from}-${to}.csv`);
    toast(`Выгружено операций: ${rows.length}`);
  }
  function exportCSV() {
    let rows = reportRows();
    if (view === "production")
      rows = rows.filter((r) => r.dept === "production");
    if (view === "warehouse") rows = rows.filter((r) => r.dept === "warehouse");
    if (view === "finance")
      rows = rows.filter((r) => ["sales", "finance"].includes(r.dept));
    let lines = [
      [
        "Дата",
        "Участок",
        "Ответственный",
        "Статус",
        "Показатель",
        "Значение",
        "Ед.",
        "Комментарий",
        "Тип строки",
        "Номенклатура",
        "Артикул",
        "Назначение",
        "Плательщик / получатель",
        "Штук в единице ввода",
        "Масса одной штуки, г",
        "Количество в базовых единицах",
        "Расчётный вес, кг",
      ],
    ];
    rows.forEach((r) => {
      const common = [r.date, DEPTS[r.dept], r.author, STATUS[r.status]];
      FIELDS[r.dept].forEach(([k, n, un]) => lines.push([...common, n, r.values[k], un, r.comment, "Итог", "", "", "", "", "", "", "", ""]));
      r.details?.products?.forEach(row => {
        const pack = window.ARZUProductMath.rowPackage(row), converted = window.ARZUProductMath.rowValue(row);
        lines.push([...common, "Количество ввода продукции", row.quantity, pack.inputUnit, r.comment, "Детализация",
          row.name, row.code, "", "", pack.piecesPerUnit, pack.gramsPerPiece, converted.baseUnits,
          converted.massMg === null ? "" : converted.massMg / 1e6]);
      });
      r.details?.cash?.forEach(row => lines.push([...common, O.directionLabel(row.direction), row.amount, "₸", r.comment, "Детализация", "", "", row.purpose, row.party, "", "", "", ""]));
    });
    download(
      csvBlob(lines),
      `ARZU-${previewActive() ? "ДЕМО-" : ""}отчёты-${from}-${to}.csv`,
    );
    toast(`Экспортировано ${rows.length} отчётов с текущими фильтрами`);
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function putFile(file) { return remote.putFile(file); }
  async function getFile(id) { return remote.getFile(id); }
  function payload() {
    const form = document.getElementById("daily-form");
    if (!form) return null;
    const data = new FormData(form),
      noOps = data.get("noOperations") === "on",
      values = {};
    FIELDS[u().dept].forEach(([k]) => {
      const input = form.elements.namedItem(k);
      values[k] = noOps && k !== "stock" ? 0 : input.value === "" ? null : Number(input.value);
    });
    return {
      ...(form.dataset.reportId ? {id: form.dataset.reportId} : {}),
      baseVersion: Number(form.dataset.baseVersion),
      date: data.get("date"),
      dept: u().dept,
      values,
      comment: data.get("comment"),
      reason: data.get("reason") || "",
      files: [...formFiles],
      noOperations: noOps,
      details: O?.collect(form, noOps),
    };
  }
  function formError(error, formId) {
    return `<div class="error-text">${E(error.message)}</div>${error.status === 409 ? btn("Загрузить актуальную версию", "reload-current-form", "refresh", "", `data-form="${E(formId)}"`) : ""}`;
  }
  function saveDraft(explicit = false) {
    const originForm = document.getElementById("daily-form");
    const task = draftQueue.then(() => {
      if (!originForm?.isConnected || document.getElementById("daily-form") !== originForm) return false;
      return performDraftSave(explicit, originForm);
    });
    draftQueue = task.catch(() => false);
    return task;
  }
  async function performDraftSave(explicit, originForm) {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (conflictPaused && !explicit) return false;
    if (explicit) { conflictPaused = false; remote.clearConflict(); }
    const p = payload(), savedVersion = inputVersion;
    if (!p || document.getElementById("daily-form").dataset.locked === "true")
      return;
    const existing = db.reports.find(
      (r) => r.date === p.date && r.dept === p.dept,
    );
    if (existing && ["approved", "submitted"].includes(existing.status)) {
      const error = new Error("Статус отчёта изменился на другом устройстве. Загрузите актуальную версию."); error.status = 409;
      document.getElementById("form-error").innerHTML = formError(error, "daily-form"); conflictPaused = true; return false;
    }
    if (existing?.status === "returned" && !p.reason && !explicit) {
      const label = document.getElementById("save-state");
      if (label) label.textContent = "Укажите причину исправления";
      return false;
    }
    try {
      const savedReport = await S.saveDraft(p, u());
      if (originForm.isConnected) {
        originForm.dataset.baseVersion = String(savedReport.version);
        originForm.dataset.reportId = savedReport.id;
      }
      db = S.get();
      formDirty = inputVersion !== savedVersion;
      const label = document.getElementById("save-state");
      if (label) label.innerHTML = I(formDirty ? "save" : "check") + (formDirty ? "Есть новые изменения…" : "Черновик сохранён на сервере");
      if (explicit) toast(formDirty ? "Предыдущие изменения сохранены. Сохраняем новый ввод…" : "Черновик сохранён на сервере");
      const errorBox = document.getElementById("form-error"); if (errorBox) errorBox.innerHTML = "";
      return true;
    } catch (err) {
      const el = document.getElementById("form-error");
      if (el) el.innerHTML = formError(err, "daily-form");
      return false;
    }
  }
  function scheduleDraft() {
    formDirty = true;
    inputVersion += 1;
    const label = document.getElementById("save-state");
    if (label) label.innerHTML = I("save") + (conflictPaused ? "Конфликт данных · загрузите актуальную версию" : "Сохраняем...");
    if (conflictPaused) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { void saveDraft(); }, 650);
  }
  function bindPage() {
    bindPhotos();
    const byId = (id) => document.getElementById(id);
    byId("period-filter")?.addEventListener("change", (e) => {
      let v = e.target.value;
      if (v === "custom") {
        modal(
          "Выбрать период",
          `<div class="field-grid"><label class="field"><span>С даты</span><input type="date" id="custom-from" value="${from}" max="${TODAY}"></label><label class="field"><span>По дату</span><input type="date" id="custom-to" value="${to}" max="${TODAY}"></label></div><div id="period-error"></div>`,
          btn("Применить", "set-period", "check", "primary"),
        );
        return;
      }
      from = v === "today" ? TODAY : v === "week" ? shiftedDay(-6) : v === "yesterday" ? shiftedDay(-1) : monthStart();
      to = v === "yesterday" ? from : TODAY;
      render();
    });
    byId("dept-filter")?.addEventListener("change", (e) => {
      const nextDept = window.ARZUScope.normalize(view, e.target.value);
      if (nextDept === dept) return;
      dept = nextDept;
      seriesOn = window.ARZUScope.defaultSeries(dept);
      document.querySelector(".tooltip")?.remove();
      const commit = () => render({keepDepartmentMotion: true});
      if (departmentMotion && !guide?.active) void departmentMotion.change(commit);
      else commit();
    });
    byId("status-filter")?.addEventListener("change", (e) => {
      statusFilter = e.target.value;
      render();
    });
    byId("report-search")?.addEventListener("input", (e) => {
      search = e.target.value;
      const rows = reportRows();
      byId("report-results").innerHTML = reportTable(rows);
      byId("report-count").textContent = "Найдено: " + rows.length;
    });
    byId("team-search")?.addEventListener("input", (e) => {
      const q = e.target.value.toLowerCase();
      byId("team-results").innerHTML = teamRows(
        db.users.filter((x) =>
          (x.name + " " + x.email + " " + ROLES[x.role])
            .toLowerCase()
            .includes(q),
        ),
      );
    });
    const updateCatalog = () => {
      const result = byId("catalog-results");
      if (result) result.innerHTML = O.catalogTable(db.catalog || [], catalogKind, catalogQuery, catalogStatus, u().role !== "staff");
    };
    byId("catalog-kind")?.addEventListener("change", (e) => { catalogKind = e.target.value; updateCatalog(); });
    byId("catalog-status")?.addEventListener("change", (e) => { catalogStatus = e.target.value; updateCatalog(); });
    byId("catalog-query")?.addEventListener("input", (e) => { catalogQuery = e.target.value; updateCatalog(); });
    const updateLedger = () => {
      const result = byId("ledger-results");
      if (result) result.innerHTML = O.ledgerTable(currentReports(), ledgerDirection, ledgerQuery);
    };
    byId("ledger-direction")?.addEventListener("change", (e) => { ledgerDirection = e.target.value; updateLedger(); });
    byId("ledger-query")?.addEventListener("input", (e) => { ledgerQuery = e.target.value; updateLedger(); });
    const form = byId("daily-form");
    if (form) O?.updateEditor(form, u().dept, db.catalog);
    form?.addEventListener("input", (e) => {
      if (e.target.id === "work-date") return;
      if (e.target.name === "noOperations") {
        FIELDS[u().dept].forEach(([k]) => {
          const input = form.elements.namedItem(k);
          if (k === "stock") { input.disabled = false; return; }
          input.disabled = e.target.checked;
          if (e.target.checked) {
            input.dataset.before = input.value;
            input.value = 0;
          } else input.value = input.dataset.before || "";
        });
      }
      O?.updateEditor(form, u().dept, db.catalog);
      scheduleDraft();
    });
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearTimeout(draftTimer);
      if (submitBusy) return;
      if (uploadBusy) {
        toast("Дождитесь загрузки файлов.");
        return;
      }
      submitBusy = true; conflictPaused = false; remote.clearConflict();
      const submitButton = form.querySelector('[type="submit"]'); if (submitButton) submitButton.disabled = true;
      try {
        await draftQueue;
        form.inert = true;
        const r = await S.submitReport(payload(), u());
        formDirty = false;
        db = S.get();
        toast("Отчёт отправлен руководителю на проверку");
        render();
        showReport(r.id);
      } catch (err) {
        const errorBox = byId("form-error");
        if (errorBox) errorBox.innerHTML = formError(err, "daily-form");
        toast(err.message);
        const firstEmpty = [...form.querySelectorAll("input[required]")].find(
          (input) => !input.disabled && !input.value,
        );
        firstEmpty?.focus();
      } finally { submitBusy = false; if (form.isConnected) form.inert = false; if (submitButton?.isConnected) submitButton.disabled = false; }
    });
    byId("work-date")?.addEventListener("change", async (e) => {
      const chosen = e.target.value || TODAY;
      if (uploadBusy) {
        e.target.value = daily.date || TODAY;
        toast("Дождитесь сохранения вложений.");
        return;
      }
      if (formDirty) {
        const previous = daily.date || TODAY;
        e.target.value = previous;
        if (!await saveDraft(true)) return;
        e.target.value = chosen;
      }
      daily.date = chosen;
      render();
    });
    const handleAttachment = async (e) => {
      if (uploadBusy) {
        toast("Дождитесь завершения загрузки.");
        e.target.value = "";
        return;
      }
      uploadBusy = true;
      const originForm = byId("daily-form"),
        originDate = originForm.elements.date.value,
        originUserId = userId;
      let draftSaved = false;
      const submitButton = byId("daily-form")?.querySelector('[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      const saveLabel = byId("save-state");
      if (saveLabel) saveLabel.textContent = "Сохраняем вложения…";
      let count = 0;
      try {
        for (const f of e.target.files) {
          if (f.size > 10 * 1024 * 1024)
            throw new Error(`${f.name}: максимальный размер — 10 МБ.`);
          if (formFiles.length >= 20)
            throw new Error("Не более 20 файлов в отчёте.");
          if (
            !/\.(xlsx?|csv|pdf|png|jpe?g|webp|heic|heif)$/i.test(f.name) &&
            !f.type.startsWith("image/")
          )
            throw new Error("Этот формат файла не поддерживается.");
          const storedFile = await putFile(f);
          if (
            !originForm.isConnected ||
            originUserId !== userId ||
            originForm.elements.date.value !== originDate
          )
            throw new Error(
              "Форма изменилась. Прикрепите файл к нужному дню повторно.",
            );
          formFiles.push(storedFile);
          formDirty = true;
          count++;
        }
        byId("file-list").innerHTML = filesHTML(formFiles, true);
        bindPhotos(byId("file-list"));
        draftSaved = await saveDraft() === true;
        if (count)
          toast(
            draftSaved
              ? `Файлы и черновик сохранены: ${count}`
              : "Файл выбран. Заполните причину исправления и сохраните отчёт.",
          );
      } catch (err) {
        toast(err.message);
        if (originForm.isConnected) {
          const list = byId("file-list");
          if (list) list.innerHTML = filesHTML(formFiles, true);
          if (count) draftSaved = await saveDraft() === true;
        }
      } finally {
        uploadBusy = false;
        if (submitButton) submitButton.disabled = false;
        if (saveLabel)
          saveLabel.textContent = draftSaved
            ? "Вложения и черновик сохранены"
            : formDirty
              ? "Нужно сохранить изменения"
              : "Автосохранение черновика";
        e.target.value = "";
      }
    };
    byId("attachments")?.addEventListener("change", handleAttachment);
    byId("camera-attachment")?.addEventListener("change", handleAttachment);
    const settingsForm = byId("settings-form");
    if (settingsForm) settingsForm.dataset.initialValues = JSON.stringify([...new FormData(settingsForm)]);
    settingsForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget, button = form.querySelector('[type="submit"]');
      if (button.disabled) return;
      button.disabled = true; remote.clearConflict();
      const f = new FormData(form);
      try {
        await S.updateSettings(Object.fromEntries([...f].map(([k,v]) => [k,String(v).trim() === "" ? null : Number(v)])), u(), {baseRevision: Number(form.dataset.baseRevision)});
        refresh(); toast(u().role === "director" ? "План выпуска сохранён" : "Настройки сохранены");
      } catch (error) {
        const box = byId("settings-error"); if (box) box.innerHTML = formError(error, "settings-form"); else toast(error.message);
      } finally { if (button.isConnected) button.disabled = false; }
    });
    document.querySelectorAll(".chart-day").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        if (e.pointerType === "touch") return;
        const r = agg().series.find((r) => r.date === el.dataset.date);
        if (!r) return;
        let tip = document.querySelector(".tooltip");
        if (tip) { clearTimeout(tip.hideTimer); tip.classList.remove("tooltip-leaving"); }
        if (!tip) {
          tip = document.createElement("div");
          tip.className = "tooltip";
          document.body.appendChild(tip);
        }
        tip.style.left = Math.min(e.clientX + 13, innerWidth - 200) + "px";
        tip.style.top = Math.max(10, e.clientY - 117) + "px";
        const contentKey = JSON.stringify([r.date, financeSeriesKeys().map((key) => [key, r[key]])]);
        if (tip.dataset.contentKey !== contentKey) {
          tip.dataset.contentKey = contentKey;
          tip.dataset.date = r.date;
          tip.innerHTML = `<strong>${date(r.date)}</strong>${[
          ["revenue", "Выручка"],
          ["receipts", "Поступления"],
          ["payments", "Выплаты"],
        ].filter(([key]) => financeSeriesKeys().includes(key))
          .map(
            ([k, n]) =>
              `<div><span>${n}</span><span>${r[k] === null ? "нет данных" : money(r[k])}</span></div>`,
          )
          .join("")}<small>Нажмите, чтобы открыть записи</small>`;
        }
      });
      el.addEventListener("pointerleave", () => {
        const tip = document.querySelector(".tooltip");
        if (!tip) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { tip.remove(); return; }
        tip.classList.add("tooltip-leaving");
        clearTimeout(tip.hideTimer);
        tip.hideTimer = setTimeout(() => { if (tip.classList.contains("tooltip-leaving")) tip.remove(); }, 220);
      });
    });
  }
  async function action(el, e) {
    const a = el.dataset.action;
    if (!a || guide?.active) return;
    e?.preventDefault();
    if (dialogIsClosing()) return;
    // Settle before opening dialogs or navigating, so a late repaint cannot steal their focus.
    departmentMotion?.finish();
    if (a !== "nav") sectionMotion?.finish();
    const intent = ++navigationIntent, actor = userId;
    if (a === "close") {
      dismissModal();
      return;
    }
    if (a === "toggle-theme") {
      T.toggle();
      return;
    }
    if (a === "login-help") {
      loginHelp();
      return;
    }
    if (a === "toggle-password") {
      const input = document.getElementById(el.dataset.target),
        show = input.type === "password";
      input.type = show ? "text" : "password";
      el.setAttribute("aria-label", show ? "Скрыть пароль" : "Показать пароль");
      el.setAttribute("aria-pressed", String(show));
      return;
    }
    if (!u()) return;
    if (
      [
        "nav",
        "logout",
        "all-reports",
        "new-report",
        "edit-report",
        "global-search",
        "report",
        "pending-report",
        "pending-reports",
        "catalog-inline",
      ].includes(a)
    ) {
      if (uploadBusy) {
        toast("Дождитесь сохранения вложений.");
        return;
      }
      if (formDirty && !await saveDraft(true)) return;
      if (formDirty) { toast("Дождитесь сохранения нового ввода."); return; }
    }
    switch (a) {
      case "catalog-edit":
        catalogModal(el.dataset.id);
        break;
      case "catalog-inline": {
        const form = document.getElementById("daily-form");
        if (!form || form.dataset.locked === "true" || form.querySelector("[data-operations-kind]")?.disabled) break;
        await draftQueue;
        if (actor !== userId || !form.isConnected || !u()) break;
        const rowId = el.closest("[data-operation]")?.dataset.operation || null;
        catalogModal(undefined, {form, rowId, userId});
        break;
      }
      case "add-operation": {
        const form = document.getElementById("daily-form");
        const root = form?.querySelector("[data-operations-kind]");
        const list = root?.querySelector(".operation-list");
        if (!list || root.disabled || form.dataset.locked === "true") break;
        if (list.children.length >= 100) { toast("Можно добавить до 100 строк в один отчёт."); break; }
        list.insertAdjacentHTML("beforeend", O.editorRow(root.dataset.operationsKind,
          {id: crypto.randomUUID(), direction: el.dataset.direction || "receipt"}, db.catalog));
        O.updateEditor(form, u().dept, db.catalog);
        list.lastElementChild.querySelector(root.dataset.operationsKind === "cash" ? 'input[data-op="amount"]' : "select")?.focus();
        break;
      }
      case "remove-operation": {
        const form = document.getElementById("daily-form");
        const root = form?.querySelector("[data-operations-kind]");
        if (!root || root.disabled || form.dataset.locked === "true") break;
        const row = el.closest("[data-operation]");
        const next = row?.nextElementSibling || row?.previousElementSibling;
        row?.remove();
        O.updateEditor(form, u().dept, db.catalog);
        (next?.querySelector("input,select") || root.querySelector('[data-action="add-operation"]'))?.focus();
        scheduleDraft();
        break;
      }
      case "refresh-package": {
        const form = document.getElementById("daily-form"), row = el.closest("[data-operation]");
        if (!form || !row || form.dataset.locked === "true" || form.querySelector("[data-operations-kind]")?.disabled) break;
        const itemId = row.querySelector('[data-op="itemId"]').value, item = db.catalog.find(item => item.id === itemId);
        if (!item) { toast("Активная позиция не найдена. Обновите справочник."); break; }
        row.dataset.operation = crypto.randomUUID();
        row.dataset.package = JSON.stringify(window.ARZUProductMath.packaging(item.package));
        O.updateEditor(form, u().dept, db.catalog); scheduleDraft();
        toast("Актуальная фасовка применена. Проверьте количество и итоговый вес.");
        break;
      }
      case "start-tour":
        await guide?.start(u(), {manual: true});
        break;
      case "block-help":
        showBlockHelp(el.dataset.help);
        break;
      case "toggle-menu":
        document.querySelector(".sidebar").classList.toggle("open");
        document.querySelector(".mobile-backdrop").classList.toggle("open");
        syncSidebar();
        break;
      case "nav": {
        if (draftTimer) await saveDraft();
        if (intent !== navigationIntent || actor !== userId || !u()) break;
        const target = el.dataset.view;
        document.querySelector(".sidebar")?.classList.remove("open");
        document.querySelector(".mobile-backdrop")?.classList.remove("open");
        syncSidebar();
        if (window.matchMedia("(max-width: 700px)").matches) document.querySelector(".mobile-menu")?.focus({preventScroll: true});
        if (view === target && !sectionMotion?.active) break;
        document.querySelector(".tooltip")?.remove();
        const commit = () => {
          if (intent !== navigationIntent || actor !== userId || !u()) return false;
          view = target;
          normalizeDepartment();
          if (view === "reports" && u().role === "director") setReportScope(readReports());
          search = "";
          statusFilter = "all";
          render({keepSectionMotion: true});
        };
        if (sectionMotion) void sectionMotion.change(commit);
        else commit();
        break;
      }
      case "logout":
        if (draftTimer) await saveDraft();
        if (!await run(() => A.signOut())) { if (A.getSession()) break; }
        userId = null;
        loginError = "";
        ledgerQuery = catalogQuery = "";
        ledgerDirection = catalogStatus = "all";
        closeModal();
        render();
        break;
      case "reload-current-form": {
        const form = document.getElementById(el.dataset.form);
        if (!form || remote.pending || uploadBusy) { toast("Дождитесь завершения сохранения."); break; }
        if (!window.confirm("Загрузить актуальную версию? Текущий несохранённый ввод этой формы будет заменён данными с сервера. Скопируйте нужные значения перед продолжением.")) break;
        try {
          await remote.sync(); db = S.get();
          conflictPaused = false; remote.clearConflict(); formDirty = false; clearTimeout(draftTimer); draftTimer = null;
          if (form.id === "credential-form") credentialModal(form.dataset.id);
          else if (form.id === "catalog-form") catalogModal(form.dataset.id || undefined, form.originContext);
          else if (form.id === "user-form") userModal(form.dataset.id || undefined);
          else if (form.id === "return-form") showReport(form.dataset.id);
          else if (form.id === "report-review") showReport(form.dataset.reportId);
          else { closeModal(); render(); }
          toast("Актуальная версия загружена. Проверьте данные перед изменением.");
        } catch (error) { toast(error.message); }
        break;
      }
      case "credentials":
        credentialModal(el.dataset.id);
        break;
      case "about":
        about();
        break;
      case "toggle-preview":
        if (u().role !== "director") break;
        previewEnabled = !previewEnabled;
        window.ARZUPreview?.write(previewEnabled);
        closeModal(true);
        from = monthStart(); to = TODAY;
        render();
        toast(previewActive() ? "Включены демонстрационные данные" : "Показаны реальные отчёты компании");
        break;
      case "help":
        help();
        break;
      case "all-reports":
        if (el.dataset.allDates === "true") setReportScope(readReports());
        view = "reports";
        search = "";
        statusFilter = "all";
        render();
        break;
      case "pending-reports":
        openPendingReports();
        break;
      case "pending-report": {
        const report = pendingReports().find((row) => row.id === el.dataset.id);
        if (!report) { toast("Этот отчёт уже обработан. Очередь обновлена."); render(); break; }
        openPendingReports();
        showReport(report.id);
        break;
      }
      case "returned-reports":
        view = "reports";
        search = "";
        statusFilter = "returned";
        render();
        break;
      case "new-report":
        view = "daily";
        daily.date = TODAY;
        render();
        break;
      case "edit-report":
        closeModal();
        daily.date = el.dataset.date;
        view = "daily";
        render();
        break;
      case "report":
        document.querySelector(".tooltip")?.remove();
        showReport(el.dataset.id);
        break;
      case "chart-day":
        dayDetails(el.dataset.date);
        break;
      case "metric":
        metricDetails(el.dataset.key);
        break;
      case "coverage":
        showCoverage();
        break;
      case "toggle-series":
        seriesOn[el.dataset.key] = !seriesOn[el.dataset.key];
        render({animateChart: true});
        break;
      case "chart-type":
        chartType = el.dataset.type;
        render({animateChart: true});
        break;
      case "sort":
        sort = sort === "desc" ? "asc" : "desc";
        render();
        break;
      case "compare":
        compare();
        break;
      case "compare-calc":
        calculateCompare();
        break;
      case "set-period": {
        const f = overlay.querySelector("#custom-from").value,
          t = overlay.querySelector("#custom-to").value;
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(f) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(t) ||
          f < "2000-01-01" || Date.parse(t) - Date.parse(f) > 365 * 86400000 ||
          !D.rangeDays(f, t).length ||
          t > TODAY
        ) {
          overlay.querySelector("#period-error").innerHTML =
            '<div class="error-text">Выберите корректный период до текущей даты (не более года).</div>';
          break;
        }
        from = f;
        to = t;
        closeModal();
        render();
        break;
      }
      case "export":
        exportCSV();
        break;
      case "export-ledger":
        if (u().role === "director" && view === "finance" && dept !== "sales") exportLedger();
        break;
      case "save-draft":
        await saveDraft(true);
        break;
      case "remove-file":
        formDirty = true;
        formFiles = formFiles.filter((f) => f.id !== el.dataset.id);
        document.getElementById("file-list").innerHTML = filesHTML(
          formFiles,
          true,
        );
        await saveDraft();
        break;
      case "download-file":
        try {
          const file = await getFile(el.dataset.id);
          if (!file) throw new Error("Файл не найден на сервере.");
          download(file, el.dataset.name || "Документ");
        } catch (err) {
          toast(err.message);
        }
        break;
      case "view-photo":
        showPhoto(el.dataset.id, el.dataset.name);
        break;
      case "approve": {
        if (el.disabled) break; el.disabled = true; remote.clearConflict();
        const id = el.dataset.id;
        try {
          await S.approve(id, u(), {baseRevision: Number(el.dataset.baseRevision)});
          db = S.get(); render(); showReport(id);
          toast("Отчёт принят. Показатели обновлены.");
        } catch (error) {
          const box = document.getElementById("review-error");
          if (box) box.innerHTML = formError(error, "report-review"); else toast(error.message);
        } finally { if (el.isConnected) el.disabled = false; }
        break;
      }
      case "return": {
        const id = el.dataset.id;
        modal(
          "Вернуть отчёт на уточнение",
          `<p>Ответственный увидит замечание и сможет исправить отчёт.</p><form id="return-form" data-id="${id}" data-base-revision="${el.dataset.baseRevision}"><label class="field"><span>Причина возврата *</span><textarea name="reason" required maxlength="2000" placeholder="Укажите, что нужно проверить или исправить"></textarea></label><div id="return-error" role="alert"></div><div class="modal-actions">${btn("Отмена", "report", "", "", `data-id="${id}"`)}<button class="btn primary" type="submit">Вернуть на уточнение</button></div></form>`,
        );
        break;
      }
      case "add-user":
        userModal();
        break;
      case "edit-user":
        userModal(el.dataset.id);
        break;
      case "notifications": {
        if (u().role === "director") { openPendingReports(); break; }
        if (u().role === "admin") {
          modal(
            "Системные уведомления",
            `<div class="info-box">Учётные записи и отчёты хранятся на сервере. Приглашения по почте не отправляются; интеграции с внешними сервисами не подключены.</div><p>Последнее событие: ${E(db.events.at(0)?.action || "нет событий")}</p>`,
            btn("Журнал действий", "notification-journal", "clock", "primary"),
          );
          break;
        }
        let rows = db.reports.filter(
          (r) =>
            ["submitted", "returned"].includes(r.status) &&
            (u().role === "director" || r.dept === u().dept),
        );
        modal(
          "Центр уведомлений",
          rows
            .map(
              (r) =>
                `<button class="stat-row" style="width:100%;background:transparent;text-align:left;gap:10px" data-action="report" data-id="${r.id}"><span>${DEPTS[r.dept]} · ${date(r.date)}<small style="display:block;font-size:9px;margin-top:4px">${E(r.author)}</small></span>${reportBadge(r)}</button>`,
            )
            .join("") ||
            empty("Новых уведомлений нет", "Все отчёты обработаны."),
          btn("Закрыть", "close"),
        );
        break;
      }
      case "notification-journal":
        closeModal();
        view = "journal";
        render();
        break;
      case "global-search":
        if (u().role === "admin") {
          view = "team";
          render();
          document.getElementById("team-search")?.focus();
        } else {
          view = "reports";
          search = "";
          statusFilter = "all";
          render();
          document.getElementById("report-search")?.focus();
        }
        break;

    }
  }
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el) void action(el, e);
    else if (e.target.classList.contains("overlay")) dismissModal();
  });
  document.addEventListener("keydown", (e) => {
    if (guide?.active) return;
    if (dialogIsClosing()) { e.preventDefault(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (u()) action({ dataset: { action: "global-search" } });
    }
    if (e.key === "Escape") {
      dismissModal();
      document.querySelector(".sidebar")?.classList.remove("open");
      document.querySelector(".mobile-backdrop")?.classList.remove("open");
      syncSidebar();
    }
    if (
      (e.key === "Enter" || e.key === " ") &&
      (e.target.classList.contains("chart-day") ||
        e.target.classList.contains("production-day"))
    ) {
      e.preventDefault();
      action(e.target, e);
    }
    if (e.key === "Tab" && overlay.firstChild) {
      const focusable = [
          ...overlay.querySelectorAll("button,input,select,textarea,a[href]"),
        ].filter((x) => !x.disabled),
        first = focusable[0],
        last = focusable.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
  });
  overlay.addEventListener("submit", async (e) => {
    if (dialogIsClosing()) { e.preventDefault(); return; }
    if (e.target.id === "return-form") {
      e.preventDefault();
      const form = e.target, button = form.querySelector('[type="submit"]');
      if (button.disabled) return; button.disabled = true; remote.clearConflict();
      try {
        await S.returnReport(
          e.target.dataset.id,
          new FormData(e.target).get("reason"),
          u(),
          {baseRevision: Number(e.target.dataset.baseRevision)},
        );
        const id = e.target.dataset.id;
        db = S.get();
        render();
        showReport(id);
        toast("Отчёт возвращён автору с замечанием");
      } catch (err) {
        const errorBox = overlay.querySelector("#return-error");
        if (errorBox) errorBox.innerHTML = formError(err, "return-form"); else toast(err.message);
      } finally { if (button.isConnected) button.disabled = false; }
    }
    if (e.target.id === "user-form") {
      e.preventDefault();
      const button = e.target.querySelector('[type="submit"]');
      if (button.disabled) return; button.disabled = true; remote.clearConflict();
      const data = Object.fromEntries(new FormData(e.target));
      if (e.target.dataset.id) data.id = e.target.dataset.id;
      try {
        const created = await S.upsertUser(data, u(), {baseRevision: Number(e.target.dataset.baseRevision)});
        db = S.get();
        closeModal();
        render();
        toast("Сотрудник сохранён в общей базе");
        if (!data.id && u()?.role === "admin") credentialModal(created.id);
      } catch (err) {
        const errorBox = overlay.querySelector("#user-error");
        if (errorBox) errorBox.innerHTML = formError(err, "user-form"); else toast(err.message);
      } finally { if (button.isConnected) button.disabled = false; }
    }
    if (e.target.id === "catalog-form") {
      e.preventDefault();
      const form = e.target, button = form.querySelector('[type="submit"]');
      if (button.disabled) return; button.disabled = true; remote.clearConflict();
      try {
        const data = O.readCatalogForm(form);
        if (form.dataset.id) data.id = form.dataset.id;
        const item = await S.upsertCatalog(data, u(), {baseRevision: Number(form.dataset.baseRevision)});
        if (!form.isConnected || !u()) return;
        const context = form.originContext;
        catalogKind = data.kind; catalogQuery = ""; catalogStatus = "all";
        db = S.get(); closeModal();
        if (context?.userId === userId && context.form.isConnected &&
          document.getElementById("daily-form") === context.form && context.form.dataset.locked !== "true") {
          const origin = context.form, list = origin.querySelector(".operation-list");
          let row = [...list.querySelectorAll("[data-operation]")].find(row => row.dataset.operation === context.rowId);
          O.refreshCatalogOptions(origin, db.catalog);
          if (!row) {
            list.insertAdjacentHTML("beforeend", O.editorRow("products", {id:crypto.randomUUID(), itemId:item.id}, db.catalog));
            row = list.lastElementChild;
          } else {
            row.dataset.operation = crypto.randomUUID();
            row.querySelector('[data-op="itemId"]').value = item.id;
          }
          O.updateEditor(origin, u().dept, db.catalog);
          scheduleDraft();
          row.querySelector('[data-op="quantity"]')?.focus();
          toast("Продукция добавлена в строку. Введите количество.");
        } else { render(); toast("Позиция сохранена в справочнике"); }
      } catch (err) {
        const error = form.querySelector("#catalog-error");
        if (error) error.innerHTML = formError(err, "catalog-form");
      } finally { if (button.isConnected) button.disabled = false; }
    }
  });
  window.addEventListener("pagehide", () => {
    if (formDirty) void saveDraft();
  });
  function connectionText() {
    return remote.status === "online" ? "Синхронизация включена · проверка каждые 4 с" : "Нет связи с сервером · изменения не сохранены";
  }
  window.addEventListener("arzu:remote", (event) => {
    const detail = event.detail;
    document.querySelectorAll(".connection-banner").forEach((node) => { node.hidden = remote.status === "online"; });
    document.querySelectorAll(".connection-status").forEach((node) => { node.textContent = connectionText(); node.classList.toggle("offline", remote.status !== "online"); });
    if (detail.type === "conflict") { conflictPaused = true; return; }
    if (detail.type === "session-expired") {
      guide?.stop({restore: false, remember: false});
      userId = null; db = S.get(); loginError = "Сессия завершена. Войдите снова."; ledgerQuery = catalogQuery = ""; ledgerDirection = catalogStatus = "all"; closeModal(true); render(); return;
    }
    if (detail.type !== "state") return;
    const oldToday = TODAY; TODAY = remote.today;
    if (from === oldToday && to === oldToday) from = TODAY;
    if (to === oldToday) to = TODAY;
    db = S.get();
    syncPendingIndicators();
    if (detail.changed) pendingRefresh = true;
    if (!pendingRefresh || !userId || guide?.active || departmentMotion?.active || sectionMotion?.active || remote.pending || formDirty || uploadBusy || submitBusy || overlay.firstChild || document.activeElement?.matches("input,textarea") || view === "settings") return;
    // Keep the worker's form stable while automatic synchronization updates the in-memory cache.
    if (u()?.role === "staff" && view === "daily") {
      const current = db.reports.find((r) => r.date === (daily.date || TODAY) && r.dept === u().dept);
      const form = document.getElementById("daily-form");
      if ((current && form?.dataset.locked === "true" && current.status !== form.dataset.reportStatus) ||
        (form && form.dataset.locked !== "true" && (form.querySelector("[data-operations-kind]")?.dataset.operationsKind || "") !== (O?.formKind(u().dept, current, db.catalog, false) || ""))) render();
      return;
    }
    render();
  });
  window.addEventListener("beforeunload", (event) => { if (formDirty || uploadBusy || remote.pending) { event.preventDefault(); event.returnValue = ""; } });
  if (window.ARZUTour?.create && window.ARZUTourSteps?.forUser) guide = window.ARZUTour.create({
    stepsFor: (user) => window.ARZUTourSteps.forUser(user),
    beforeStart({manual, user}) {
      if (!u() || u().id !== user.id) return false;
      const settingsForm = document.getElementById("settings-form");
      const settingsDirty = settingsForm && settingsForm.dataset.initialValues !== JSON.stringify([...new FormData(settingsForm)]);
      if (formDirty || draftTimer || uploadBusy || submitBusy || remote.pending || overlay.firstChild || settingsDirty) {
        if (manual) toast("Сначала сохраните изменения и закройте открытое окно, затем повторите обучение.");
        return false;
      }
      return true;
    },
    capture: () => ({userId, view, from, to, dept, search, statusFilter, sort, seriesOn: {...seriesOn}, dailyDate: daily.date, scrollY: window.scrollY || 0}),
    prepare(step) {
      if (!u()) throw new Error("Сессия завершена");
      view = step.view;
      dept = "all";
      normalizeDepartment();
      seriesOn = window.ARZUScope.defaultSeries(dept);
      search = ""; statusFilter = "all";
      render();
    },
    restore(snapshot) {
      if (!u() || snapshot.userId !== userId) return;
      ({view, from, to, dept, search, statusFilter, sort} = snapshot);
      seriesOn = {...snapshot.seriesOn};
      daily.date = snapshot.dailyDate;
      render();
      window.scrollTo(0, snapshot.scrollY);
    },
    fallbackFocus: () => document.querySelector('[data-tour="training"]'),
  });
  if (u()) view = u().role === "director" ? "overview" : u().role === "admin" ? "team" : "daily";
  render();
})();
