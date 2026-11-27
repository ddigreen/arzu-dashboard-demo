(function () {
  "use strict";
  // Server data stays in memory. Business records and sessions are never stored in localStorage.
  const empty = () => ({schemaVersion: 1, users: [], reports: [], events: [], catalog: [], settings: {dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null}, invoices: [], revision: 0});
  const clone = (value) => JSON.parse(JSON.stringify(value));
  let state = empty(), session = null, queue = Promise.resolve(), pending = 0, polling = false;
  let status = "connecting", csrfToken = null, conflictBlocked = false, generation = 0;
  const remote = {status, pending: 0, today: new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date())};
  function emit(type, detail = {}) {
    window.dispatchEvent(new CustomEvent("arzu:remote", {detail: {type, ...detail}}));
  }
  function connection(next) { if (status === next) return; status = remote.status = next; emit("status", {status: next}); }
  function metadata(data) {
    if (data?.today) remote.today = data.today;
    if (data?.csrfToken) csrfToken = data.csrfToken;
  }
  function cache(data) {
    if (!data || !Array.isArray(data.users) || !Array.isArray(data.reports) || !Array.isArray(data.events)) throw new Error("Сервер вернул некорректные данные. Обновите страницу.");
    if (typeof data.revision !== "number") throw new Error("Сервер не вернул версию данных.");
    if (data.revision < state.revision) return;
    metadata(data);
    const changed = state.revision !== data.revision;
    state = {...empty(), ...clone(data), invoices: []};
    emit("state", {changed});
  }
  async function request(path, options = {}) {
    let response;
    try {
      const headers = {...(options.body instanceof FormData ? {} : {"Content-Type": "application/json"}), ...(csrfToken ? {"X-CSRF-Token": csrfToken} : {}), ...options.headers};
      response = await fetch(path, {credentials: "same-origin", cache: "no-store", ...options, headers});
    } catch (_) {
      connection("offline");
      throw new Error("Нет связи с сервером. Изменения не сохранены. Проверьте интернет и повторите действие.");
    }
    if (response.status === 401 && path !== "/api/auth/login") {
      generation += 1; session = null; state = empty(); connection("online"); emit("session-expired");
      const error = new Error("Сессия завершена. Войдите снова."); error.status = 401; throw error;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const error = new Error(body.error || body.message || "Сервер не смог выполнить действие. Повторите попытку.");
      error.status = response.status;
      if (response.status >= 500) connection("offline");
      throw error;
    }
    connection("online");
    if (options.blob) return response.blob();
    const data = await response.json(); metadata(data); return data;
  }
  async function sync() {
    if (!session || pending || polling) return false;
    polling = true; const started = generation;
    try { const data = await request("/api/state"); if (generation === started && session) cache(data); return true; }
    finally { polling = false; }
  }
  function mutation(path, data, options = {}) {
    pending += 1; remote.pending = pending;
    const task = queue.then(async () => {
      try {
        if (conflictBlocked) { const conflict = new Error("Автосохранение приостановлено после конфликта. Загрузите актуальную версию формы перед сохранением."); conflict.status = 409; throw conflict; }
        const result = await request(path, {method: "POST", body: JSON.stringify({...data, revision: options.baseRevision ?? state.revision})});
        cache(result.state);
        return result.result;
      } catch (error) {
        if (error.status === 409) {
          conflictBlocked = true;
          try { cache(await request("/api/state")); } catch (_) { /* Preserve the original conflict. */ }
          error.message = "Данные изменились на другом устройстве. Ваш ввод оставлен на экране. Загрузите актуальную версию формы, чтобы продолжить.";
          emit("conflict");
        }
        throw error;
      } finally { pending -= 1; remote.pending = pending; }
    });
    queue = task.catch(() => {});
    return task;
  }
  window.ARZUStore = {
    load: () => clone(state), get: () => clone(state),
    saveDraft: (payload) => mutation("/api/reports/draft", {payload}),
    submitReport: (payload) => mutation("/api/reports/submit", {payload}),
    approve: (reportId, actor, options) => mutation("/api/reports/approve", {reportId}, options),
    returnReport: (reportId, reason, actor, options) => mutation("/api/reports/return", {reportId, reason}, options),
    upsertUser: (data, actor, options) => mutation("/api/users", {data}, options),
    updateSettings: (data, actor, options) => mutation("/api/settings", {data}, options),
    upsertCatalog: (data, actor, options) => mutation("/api/catalog", {data}, options),
  };
  window.ARZUAuth = {
    getSession: () => session?.id || null,
    getLogin: (id) => state.users.find((user) => user.id === id)?.login || "",
    signIn: async (login, password) => {
      const data = await request("/api/auth/login", {method: "POST", body: JSON.stringify({login, password})});
      generation += 1; state = empty(); session = data.user; conflictBlocked = false; cache(data.state); return session.id;
    },
    signOut: async () => {
      await queue;
      await request("/api/auth/logout", {method: "POST", body: "{}"});
      generation += 1; session = null; state = empty(); emit("signed-out");
    },
    upsertCredential: (userId, login, password, actor, users, options) => mutation("/api/users/credentials", {userId, login, password}, options),
  };
  remote.sync = sync;
  remote.clearConflict = () => { conflictBlocked = false; };
  remote.putFile = async (file) => {
    const body = new FormData(); body.append("file", file);
    return request("/api/files", {method: "POST", body});
  };
  remote.getFile = (id) => request("/api/files/" + encodeURIComponent(id), {blob: true});
  remote.ready = (async () => {
    const result = await request("/api/auth/session"); session = result.user;
    if (session) cache(await request("/api/state"));
  })();
  window.ARZURemote = remote;
  setInterval(() => { if (session && !document.hidden) void sync().catch(() => {}); }, 4000);
  window.addEventListener("offline", () => connection("offline"));
  window.addEventListener("online", () => { if (session) void sync().catch(() => {}); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && session) void sync().catch(() => {}); });
})();
